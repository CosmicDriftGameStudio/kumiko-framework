import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import { act, fireEvent } from "@testing-library/react";
import type { DataTableProps } from "../../primitives.tsx";
import { screen } from "../../web/__tests__/test-utils.tsx";
import { LEASE_ROWS } from "../test-setup/lease-fixture.ts";
import { leaseTable, type TableProps } from "./_list-stage.tsx";
import { longPress, onPlatform, renderNative, StandInSwipeRow } from "./native-test-utils.tsx";

const { Alert } = await import("react-native");
const { NativeToastHost } = await import("../toast.tsx");

type RowAction = NonNullable<DataTableProps["rowActions"]>[number];

afterEach(() => mock.restore());

const action = (id: string, patch: Partial<RowAction> = {}): RowAction => ({
  id,
  label: id,
  style: "danger",
  onTrigger: () => {},
  ...patch,
});

function renderList(rowActions: readonly RowAction[], props: TableProps = {}): void {
  renderNative(
    <NativeToastHost schedule={() => () => {}}>
      {leaseTable({ rows: LEASE_ROWS.slice(0, 2), rowActions, ...props })}
    </NativeToastHost>,
    { controls: { SwipeRow: StandInSwipeRow } },
  );
}
const swipes = () => screen.queryAllByTestId(/^swipe-/).map((node) => node.dataset["testid"]);

/** Long-presses the first row, taps the others and returns what the delete question says. */
async function askToDelete(...alsoSelected: string[]) {
  const alert = spyOn(Alert, "alert").mockImplementation(() => {});
  longPress("row-l1-open");
  for (const testId of alsoSelected) fireEvent.click(screen.getByTestId(testId));
  fireEvent.click(screen.getByTestId("selection-delete"));
  const [title, message, buttons] = alert.mock.calls[0] ?? [];
  const confirm = () =>
    act(async () => buttons?.find((button) => button.style === "destructive")?.onPress?.());
  return { title, message, confirm };
}

describe("on Android", () => {
  onPlatform("android");

  test("a dangerous action that is no delete has no swipe and no delete button", () => {
    const onTrigger = mock(() => {});
    renderList([action("revoke", { confirm: "Alle Sitzungen enden sofort", onTrigger })]);
    expect(swipes()).toStrictEqual([]);
    longPress("row-l1-open");
    expect(screen.getByTestId("selection-count").textContent).toBe("1 selected");
    expect(screen.queryByTestId("selection-delete")).toBeNull();
    expect(onTrigger).not.toHaveBeenCalled();
  });

  test("a delete with an author confirm is not swiped, the selection asks that text", async () => {
    const deleted: string[] = [];
    const confirm = "Löscht auch alle Rechnungen dieses Kunden";
    renderList([action("delete", { confirm, onTrigger: (row) => void deleted.push(row.id) })]);
    expect(swipes()).toStrictEqual([]);
    const question = await askToDelete();
    expect(question.message).toBe(confirm);
    await question.confirm();
    expect(deleted).toEqual(["l1"]);
  });

  test("the real delete action is still swiped", () => {
    renderList([action("revoke"), action("delete")]);
    expect(swipes()).toStrictEqual(["swipe-delete", "swipe-delete"]);
  });

  test("a delete with its own form only opens the form, by swipe and from the selection", () => {
    const opened: string[] = [];
    const alert = spyOn(Alert, "alert").mockImplementation(() => {});
    renderList([
      action("delete", { confirmRequired: false, onTrigger: (row) => void opened.push(row.id) }),
    ]);
    const [firstSwipe] = screen.getAllByTestId("swipe-delete");
    if (firstSwipe === undefined) throw new Error("no swipe");
    fireEvent.click(firstSwipe);
    expect(opened).toEqual(["l1"]);
    expect(screen.queryByText(/undo/i)).toBeNull();
    longPress("row-l1-open");
    fireEvent.click(screen.getByTestId("row-l2-open"));
    expect(screen.queryByTestId("selection-delete")).toBeNull();
    fireEvent.click(screen.getByTestId("row-l2-open"));
    fireEvent.click(screen.getByTestId("selection-delete"));
    expect(opened).toEqual(["l1", "l1"]);
    expect(alert).not.toHaveBeenCalled();
  });

  const nameless = LEASE_ROWS.map((row) => ({ ...row, values: { ...row.values, tenant: "" } }));
  const single = "This entry will be permanently deleted.";
  const several = "The selection will be permanently deleted.";
  test.each<[string, TableProps, also: string[], title: string, message: string]>([
    ["one entry by name", {}, [], "Delete “Anna Becker”?", single],
    ["one entry without a name by count", { rows: nameless }, [], "Delete 1 entry?", single],
    ["several entries by count", {}, ["row-l2-open"], "Delete 2 entries?", several],
  ])("the delete question asks for %s", async (_name, props, also, title, message) => {
    renderList([action("delete")], props);
    expect(await askToDelete(...also)).toMatchObject({ title, message });
  });
});
