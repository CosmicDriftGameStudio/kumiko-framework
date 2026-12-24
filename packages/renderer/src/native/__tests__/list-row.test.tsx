// What a tap on a row opens, and what the opened detail page and the row's own button offer.
import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import { act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ContextType } from "react";
import { screen, within } from "../../web/__tests__/test-utils.tsx";
import type { ScreenHeaderControl } from "../screen-header.ts";
import { LEASE_ROWS } from "../test-setup/lease-fixture.ts";
import { leaseTable, type TableProps, tap } from "./_list-stage.tsx";
import { recordedHeader, renderNative } from "./native-test-utils.tsx";

const { Alert } = await import("react-native");
const { RowDetailView } = await import("../row-detail.tsx");
const { RowDetailContext } = await import("../row-detail-store.ts");

type RowDetail = Parameters<NonNullable<ContextType<typeof RowDetailContext>>>[0];

const print = { id: "print", label: "Print", onTrigger: () => {} };
const edit = { id: "edit", label: "Bearbeiten", onTrigger: () => {} };

/** A list inside a navigation that can push the detail page of a row. */
function renderPushable(props: TableProps) {
  const openDetail = mock((_detail: RowDetail) => {});
  const view = renderNative(
    <RowDetailContext value={openDetail}>{leaseTable(props)}</RowDetailContext>,
  );
  return { ...view, openDetail };
}

/** Taps the row and leaves the list; the row must open one detail page and carry no menu. */
async function detailOf(rowId: string, props: TableProps): Promise<RowDetail> {
  const { openDetail, unmount } = renderPushable(props);
  expect(screen.queryByRole("button", { name: "More actions" })).toBeNull();
  await tap(`row-${rowId}-open`);
  unmount();
  expect(openDetail).toHaveBeenCalledTimes(1);
  const detail = openDetail.mock.calls[0]?.[0];
  if (detail === undefined) throw new Error("no detail was opened");
  return detail;
}

async function openDetailPage(rowId: string, props: TableProps, header?: ScreenHeaderControl) {
  const detail = await detailOf(rowId, props);
  const onActionDone = mock(() => {});
  renderNative(<RowDetailView detail={detail} onActionDone={onActionDone} />, header && { header });
  return { detail, onActionDone };
}

const entry = (field: string) => within(screen.getByTestId(`row-detail-entry-${field}`));

describe("the detail page a row with actions opens", () => {
  afterEach(() => mock.restore());

  test("shows the columns and runs an action with the row", async () => {
    const onTrigger = mock(() => {});
    const { detail, onActionDone } = await openDetailPage("l3", {
      rowActions: [{ ...print, onTrigger }],
    });
    screen.getByTestId("row-detail");
    expect(detail.title).toBe("Familie Yilmaz");
    // The title is the page's large title, not a line of its own.
    expect(screen.queryByTestId("row-detail-entry-tenant")).toBeNull();
    entry("property").getByText("Gartenweg 4, Haus");
    entry("status").getByText("Gekündigt");
    await act(() => tap("row-detail-action-print"));
    expect(onTrigger).toHaveBeenCalledWith(LEASE_ROWS[2]);
    expect(onActionDone).toHaveBeenCalledTimes(1);
  });

  test("leaves out a column whose value it cannot draw", async () => {
    const values = { name: "Vorlage", usedBy: [{ feature: "a" }], locales: ["de", "en"] };
    await openDetailPage("t1", {
      columns: Object.keys(values).map(
        (field) => ({ field, label: field, type: "text", sortable: false }) as const,
      ),
      rows: [{ id: "t1", values }],
      rowActions: [print],
    });
    expect(screen.queryByTestId("row-detail-entry-usedBy")).toBeNull();
    entry("locales").getByText("de, en");
  });

  test("a danger action asks before it runs", async () => {
    const alert = spyOn(Alert, "alert").mockImplementation(() => {});
    const onTrigger = mock(() => {});
    await openDetailPage("l1", {
      rowActions: [{ id: "delete", label: "Delete", style: "danger", onTrigger }],
    });
    await tap("row-detail-action-delete");
    expect(alert).toHaveBeenCalledTimes(1);
    expect(onTrigger).not.toHaveBeenCalled();
  });

  test("with a navigation bar the edit action is the bar's text button and not a row", async () => {
    const onEdit = mock(() => {});
    const onPrint = mock(() => {});
    const header = recordedHeader();
    const rowActions = [
      { ...edit, onTrigger: onEdit },
      { ...print, onTrigger: onPrint },
    ];
    await openDetailPage("l3", { rowActions }, header);
    expect(screen.queryByTestId("row-detail-action-edit")).toBeNull();
    screen.getByTestId("row-detail-action-print");
    const button = header.specs.at(-1)?.buttons?.[0];
    expect(button).toMatchObject({ key: "edit", label: "Edit" });
    await act(async () => button?.onPress());
    expect(onEdit).toHaveBeenCalledWith(LEASE_ROWS[2]);
    expect(onPrint).not.toHaveBeenCalled();
  });
});

describe("a row with actions and its own opener", () => {
  test("a tap opens the detail page, which offers the opener as its first action", async () => {
    const onRowClick = mock(() => {});
    const { actions, row } = await detailOf("l2", { onRowClick, rowActions: [print] });
    expect(onRowClick).not.toHaveBeenCalled();
    expect(actions.map((action) => action.id)).toEqual(["open", "print"]);
    actions[0]?.onTrigger(row);
    expect(onRowClick).toHaveBeenCalledWith(LEASE_ROWS[1]);
  });

  test.each<[string, TableProps["rowActions"], string[]]>([
    ["an edit action leads to the same screen", [edit], ["edit"]],
    [
      "a row-click action is the opener itself",
      [{ id: "view", label: "Ansehen", rowClick: true, onTrigger: () => {} }, print],
      ["view", "print"],
    ],
  ])("the opener is not offered twice when %s", async (_name, rowActions, offered) => {
    const { actions } = await detailOf("l1", { onRowClick: () => {}, rowActions });
    expect(actions.map((action) => action.id)).toEqual(offered);
  });
});

describe('a row action with display: "button"', () => {
  const rows = LEASE_ROWS.slice(0, 1);
  const checkIn = {
    id: "check-in",
    label: "Check in",
    style: "primary",
    display: "button",
    onTrigger: () => {},
  } as const;

  test("stands on the row, runs with one tap and opens nothing", async () => {
    let finish = (): void => {};
    const onTrigger = mock(() => new Promise<void>((resolve) => (finish = resolve)));
    const { openDetail } = renderPushable({ rows, rowActions: [{ ...checkIn, onTrigger }] });
    const tapCheckIn = () => userEvent.setup().click(screen.getByText("Check in"));
    await tapCheckIn();
    await tapCheckIn();
    expect(onTrigger).toHaveBeenCalledTimes(1);

    await act(async () => finish());
    await tapCheckIn();
    expect(onTrigger).toHaveBeenCalledTimes(2);
    expect(openDetail).not.toHaveBeenCalled();
  });

  test("shows the first one the row offers; other actions stay off the row", () => {
    const hidden = { ...checkIn, isVisible: () => false };
    const undo = { ...checkIn, id: "undo", label: "Undo" };
    renderPushable({ rows, rowActions: [print, hidden, undo] });
    screen.getByText("Undo");
    expect(screen.queryByText("Check in")).toBeNull();
    expect(screen.queryByText("Print")).toBeNull();
  });
});
