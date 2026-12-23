import { afterEach, describe, expect, mock, test } from "bun:test";
import { act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps, ContextType, ReactElement } from "react";
import type { DataTableProps } from "../../primitives.tsx";
import { cleanup, render, screen, within } from "../../web/__tests__/test-utils.tsx";

await import("../test-setup/react-native-web-alias.ts");
const { NativeDataTable } = await import("../data-table.tsx");
const { NativeButton } = await import("../button.tsx");
const { NativeDialog } = await import("../dialog.tsx");
const { NativeBanner } = await import("../banner.tsx");
const { NativeInput } = await import("../input.tsx");
const { ToolbarActionView } = await import("../../components/render-list-toolbar-action.tsx");
const { RowDetailView } = await import("../row-detail.tsx");
const { RowDetailContext } = await import("../row-detail-store.ts");
const { ScreenHeaderContext } = await import("../screen-header.ts");
const { ScreenTitleContext } = await import("../screen-title-context.ts");
const { LEASE_COLUMNS, LEASE_ROWS } = await import("../test-setup/lease-fixture.ts");

afterEach(cleanup);

type RowDetail = Parameters<NonNullable<ContextType<typeof RowDetailContext>>>[0];
type TableProps = Partial<DataTableProps>;

function table(props: TableProps = {}): ReactElement {
  return <NativeDataTable columns={LEASE_COLUMNS} rows={LEASE_ROWS} {...props} />;
}

const tap = (testId: string) => userEvent.setup().click(screen.getByTestId(testId));
const noMoreMenu = () => expect(screen.queryByRole("button", { name: "More actions" })).toBeNull();
const actionIds = (detail: RowDetail) => detail.actions.map((action) => action.id);

/** A list inside a navigation that can push a detail page; `opened` reads that page. */
function renderPushable(props: TableProps) {
  const openDetail = mock((_detail: RowDetail) => {});
  render(<RowDetailContext value={openDetail}>{table(props)}</RowDetailContext>);
  const opened = (): RowDetail => {
    const detail = openDetail.mock.calls[0]?.[0];
    if (detail === undefined) throw new Error("no detail was opened");
    return detail;
  };
  return { openDetail, opened };
}

const detailPage = (detail: RowDetail, onActionDone: () => void = () => {}) => (
  <RowDetailView detail={detail} onActionDone={onActionDone} />
);

describe("a row with actions and no opener", () => {
  test("tapping it opens the detail page with columns and actions, and has no menu", async () => {
    const onTrigger = mock(() => {});
    const { openDetail, opened } = renderPushable({
      rowActions: [{ id: "print", label: "Drucken", onTrigger }],
    });
    noMoreMenu();
    await tap("row-l3-open");
    expect(openDetail).toHaveBeenCalledTimes(1);

    const onActionDone = mock(() => {});
    render(detailPage(opened(), onActionDone));
    screen.getByTestId("row-detail");
    expect(opened().title).toBe("Familie Yilmaz");
    // The title is the page's large title, not a line of its own.
    expect(screen.queryByTestId("row-detail-entry-tenant")).toBeNull();
    within(screen.getByTestId("row-detail-entry-property")).getByText("Gartenweg 4, Haus");
    within(screen.getByTestId("row-detail-entry-status")).getByText("Gekündigt");
    await act(async () => {
      await tap("row-detail-action-print");
    });
    expect(onTrigger).toHaveBeenCalledWith(LEASE_ROWS[2]);
    expect(onActionDone).toHaveBeenCalledTimes(1);
  });

  test("the detail page leaves out a column whose value it cannot draw", async () => {
    const column = (field: string, label: string) =>
      ({ field, label, type: "text", sortable: false }) as const;
    const values = { name: "Vorlage", usedBy: [{ feature: "a" }], locales: ["de", "en"] };
    const { opened } = renderPushable({
      columns: [
        column("name", "Name"),
        column("usedBy", "Verwendet von"),
        column("locales", "Sprachen"),
      ],
      rows: [{ id: "t1", values }],
      rowActions: [{ id: "print", label: "Drucken", onTrigger: () => {} }],
    });
    await tap("row-t1-open");

    render(detailPage(opened()));
    expect(screen.queryByTestId("row-detail-entry-usedBy")).toBeNull();
    within(screen.getByTestId("row-detail-entry-locales")).getByText("de, en");
  });

  test("a danger action in the detail page asks first and sits in its own group", async () => {
    const onTrigger = mock(() => {});
    const { opened } = renderPushable({
      rowActions: [{ id: "delete", label: "Löschen", style: "danger", onTrigger }],
    });
    await tap("row-l1-open");
    cleanup();
    render(detailPage(opened()));
    await tap("row-detail-action-delete");
    expect(onTrigger).not.toHaveBeenCalled();
  });

  test("with a navigation bar the edit action is the bar's text button and not a row", async () => {
    const onEdit = mock(() => {});
    const onPrint = mock(() => {});
    const { opened } = renderPushable({
      rowActions: [
        { id: "edit", label: "Bearbeiten", onTrigger: onEdit },
        { id: "print", label: "Drucken", onTrigger: onPrint },
      ],
    });
    await tap("row-l3-open");
    cleanup();
    const specs: { buttons?: readonly { key: string; label: string; onPress: () => void }[] }[] =
      [];
    render(
      <ScreenHeaderContext
        value={{ setSpec: (spec) => void specs.push(spec), enableLargeTitle: () => {} }}
      >
        {detailPage(opened())}
      </ScreenHeaderContext>,
    );
    expect(screen.queryByTestId("row-detail-action-edit")).toBeNull();
    screen.getByTestId("row-detail-action-print");
    const button = specs.at(-1)?.buttons?.[0];
    expect(button).toMatchObject({ key: "edit", label: "Edit" });
    await act(async () => button?.onPress());
    expect(onEdit).toHaveBeenCalledWith(LEASE_ROWS[2]);
    expect(onPrint).not.toHaveBeenCalled();
  });

  test("without a navigation to push into, the row keeps its menu", () => {
    render(table({ rowActions: [{ id: "print", label: "Drucken", onTrigger: mock(() => {}) }] }));
    screen.getAllByRole("button", { name: "More actions" });
  });
});

describe("a row with its own opener", () => {
  const print = { id: "print", label: "Drucken", onTrigger: mock(() => {}) };

  test("with actions it opens the detail page, has no menu, and offers the opener as its first action", async () => {
    const onRowClick = mock(() => {});
    const { opened } = renderPushable({ onRowClick, rowActions: [print] });
    noMoreMenu();
    await tap("row-l2-open");
    expect(onRowClick).not.toHaveBeenCalled();
    const detail = opened();
    expect(actionIds(detail)).toEqual(["open", "print"]);
    detail.actions[0]?.onTrigger(detail.row);
    expect(onRowClick).toHaveBeenCalledWith(LEASE_ROWS[1]);
  });

  test("the synthetic opener is dropped when an edit action leads to the same screen", async () => {
    const { opened } = renderPushable({
      onRowClick: () => {},
      rowActions: [{ id: "edit", label: "Bearbeiten", onTrigger: () => {} }],
    });
    await tap("row-l2-open");
    expect(actionIds(opened())).toEqual(["edit"]);
  });

  test("a row-click action is the opener itself and is not offered twice", async () => {
    const open = { id: "view", label: "Ansehen", rowClick: true, onTrigger: mock(() => {}) };
    const { opened } = renderPushable({ onRowClick: () => {}, rowActions: [open, print] });
    await tap("row-l1-open");
    expect(actionIds(opened())).toEqual(["view", "print"]);
  });

  test("without actions, tapping calls the opener", async () => {
    const onRowClick = mock(() => {});
    render(table({ onRowClick }));
    await tap("row-l2-open");
    expect(onRowClick).toHaveBeenCalledWith(LEASE_ROWS[1]);
  });
});

describe("the time of a row", () => {
  const columns: DataTableProps["columns"] = [
    { field: "title", label: "Titel", type: "text", sortable: false },
    { field: "at", label: "Zeit", type: "timestamp", sortable: false, cardTime: true },
  ];

  test("today shows the clock time once, an older day a short date", () => {
    const nowMs = Date.now();
    const earlierToday = new Date(nowMs).toISOString();
    const clock = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" }).format(
      nowMs,
    );
    const oldMs = Date.parse("2020-01-05T10:00:00Z");
    const oldDay = new Intl.DateTimeFormat(undefined, { dateStyle: "short" }).format(oldMs);
    render(
      <NativeDataTable
        columns={columns}
        rows={[
          { id: "a", values: { id: "a", title: "Heute", at: earlierToday } },
          { id: "b", values: { id: "b", title: "Alt", at: "2020-01-05T10:00:00Z" } },
        ]}
      />,
    );
    expect(screen.getAllByText(clock)).toHaveLength(1);
    expect(screen.getAllByText(oldDay)).toHaveLength(1);
  });
});

describe("the pager", () => {
  test.each<[string, number, number, boolean]>([
    ["is not drawn when every entry fits on one page", 10, 2, false],
    ["is drawn when there is more than one page", 2, 5, true],
  ])("%s", (_name, limit, total, drawn) => {
    const pager = { page: 1, limit, total, onPageChange: () => {} };
    render(table({ rows: LEASE_ROWS.slice(0, 2), pager }));
    expect(screen.queryByTestId("pager-next") !== null).toBe(drawn);
  });
});

describe("a list that is the screen", () => {
  type Spec = Parameters<NonNullable<ContextType<typeof ScreenHeaderContext>>["setSpec"]>[0];
  type Action = ComponentProps<typeof ToolbarActionView>["action"];

  function renderInScreen(props: TableProps) {
    const specs: Spec[] = [];
    const enableLargeTitle = mock(() => {});
    render(
      <ScreenTitleContext value="Vorfälle">
        <ScreenHeaderContext value={{ setSpec: (spec) => void specs.push(spec), enableLargeTitle }}>
          {table({ toolbarTitle: "Vorfälle", ...props })}
        </ScreenHeaderContext>
      </ScreenTitleContext>,
    );
    return { specs, enableLargeTitle };
  }

  const toolbarAction = (action: Action) => (
    <ToolbarActionView
      action={action}
      Button={NativeButton}
      Dialog={NativeDialog}
      Banner={NativeBanner}
    />
  );
  const searchInput = (
    value: string,
    placeholder: string,
    onChange: (text: string) => void = () => {},
  ) => (
    <NativeInput
      kind="text"
      id="s"
      name="s"
      value={value}
      onChange={onChange}
      placeholder={placeholder}
    />
  );

  const createAction = {
    id: "create",
    label: "Vorfall öffnen",
    style: "primary" as const,
    onTrigger: mock(() => {}),
  };
  const toolbarEnd = toolbarAction(createAction);
  const invite = { ...createAction, id: "invite", label: "Neue Einladung" };

  test("the create action becomes a plus button in the header and is not drawn in the list", () => {
    const { specs, enableLargeTitle } = renderInScreen({ toolbarEnd });
    expect(enableLargeTitle).toHaveBeenCalled();
    expect(screen.queryByText("Vorfall öffnen")).toBeNull();
    const button = specs.at(-1)?.buttons?.[0];
    expect(button).toMatchObject({ label: "Vorfall öffnen", symbol: "plus" });
    button?.onPress();
    expect(createAction.onTrigger).toHaveBeenCalledTimes(1);
  });

  test("the search input hands its hint and handler to the header and leaves the list", () => {
    const onChange = mock((_text: string) => {});
    const { specs } = renderInScreen({ toolbarStart: searchInput("", "Suchen", onChange) });
    expect(screen.queryByRole("textbox")).toBeNull();
    const search = specs.at(-1)?.search;
    expect(search?.placeholder).toBe("Suchen");
    search?.onChangeText("api");
    expect(onChange).toHaveBeenCalledWith("api");
  });

  test("a primary toolbar action without a create intent goes to the more menu, not the plus button", () => {
    const { specs } = renderInScreen({ toolbarEnd: toolbarAction(invite) });
    const buttons = specs.at(-1)?.buttons ?? [];
    expect(buttons.some((button) => button.symbol === "plus")).toBeFalsy();
    expect(
      buttons.some((button) => button.menu?.some((entry) => entry.label === "Neue Einladung")),
    ).toBe(true);
  });

  test("a toolbar action declared with the create intent becomes the plus button", () => {
    const action = { ...invite, intent: "create" as const };
    const { specs } = renderInScreen({ toolbarEnd: toolbarAction(action) });
    expect(screen.queryByText("Neue Einladung")).toBeNull();
    expect(specs.at(-1)?.buttons?.[0]).toMatchObject({ label: "Neue Einladung", symbol: "plus" });
  });

  test("a search without hits says so with the search text, an empty list leaves the create action to the bar", () => {
    renderInScreen({ rows: [], toolbarStart: searchInput("zzz", "") });
    expect(screen.getByRole("heading").textContent).toBe("No results for “zzz”");
    cleanup();
    renderInScreen({ rows: [], toolbarEnd });
    expect(screen.queryByTestId("list-empty-create")).toBeNull();
    expect(screen.queryByText(createAction.label)).toBeNull();
  });

  test("an empty state that brings its own create button is not given a second one", () => {
    const emptyState = (
      <NativeButton testId="render-list-empty-create">Vorfall öffnen</NativeButton>
    );
    renderInScreen({ rows: [], toolbarEnd, emptyState });
    expect(screen.queryByTestId("list-empty-create")).toBeNull();
    expect(screen.getAllByText("Vorfall öffnen")).toHaveLength(1);
  });

  test("a trailing ellipsis is cut from the system search hint", () => {
    const { specs } = renderInScreen({ toolbarStart: searchInput("", "Suchen…") });
    expect(specs.at(-1)?.search?.placeholder).toBe("Suchen");
  });

  test("outside a navigation the search stays a normal input in the list", () => {
    render(table({ toolbarStart: searchInput("", "Suchen") }));
    screen.getByRole("textbox");
  });
});

describe("the title line", () => {
  const titleWhiteSpace = (multiline: boolean): string => {
    const columns = LEASE_COLUMNS.map((column) =>
      column.field === "tenant" && multiline ? { ...column, multiline: true as const } : column,
    );
    render(<NativeDataTable columns={columns} rows={LEASE_ROWS} />);
    return getComputedStyle(screen.getByText("Anna Becker")).whiteSpace;
  };

  test("a title stays on one line", () => {
    expect(titleWhiteSpace(false)).toBe("nowrap");
  });

  test("a multiline title column wraps", () => {
    expect(titleWhiteSpace(true)).not.toBe("nowrap");
  });
});

describe('a row action with display: "button"', () => {
  const checkIn = {
    id: "check-in",
    label: "Check in",
    style: "primary",
    display: "button",
  } as const;

  test("stands on the row, runs with one tap and opens nothing", async () => {
    const openDetail = mock((_detail: RowDetail) => {});
    let finish = (): void => {};
    const onTrigger = mock(() => new Promise<void>((resolve) => (finish = resolve)));
    render(
      <RowDetailContext value={openDetail}>
        <NativeDataTable
          columns={LEASE_COLUMNS}
          rows={LEASE_ROWS.slice(0, 1)}
          rowActions={[{ ...checkIn, onTrigger }]}
        />
      </RowDetailContext>,
    );
    const user = userEvent.setup();
    await user.click(screen.getByText("Check in"));
    await user.click(screen.getByText("Check in"));
    expect(onTrigger).toHaveBeenCalledTimes(1);
    expect(openDetail).not.toHaveBeenCalled();

    await act(async () => finish());
    await user.click(screen.getByText("Check in"));
    expect(onTrigger).toHaveBeenCalledTimes(2);
  });

  test("shows the first one the row offers; other actions stay off the row", () => {
    render(
      <RowDetailContext value={() => {}}>
        <NativeDataTable
          columns={LEASE_COLUMNS}
          rows={LEASE_ROWS.slice(0, 1)}
          rowActions={[
            { id: "print", label: "Drucken", onTrigger: () => {} },
            { ...checkIn, isVisible: () => false, onTrigger: () => {} },
            { ...checkIn, id: "undo", label: "Undo", onTrigger: () => {} },
          ]}
        />
      </RowDetailContext>,
    );
    screen.getByText("Undo");
    expect(screen.queryByText("Check in")).toBeNull();
    expect(screen.queryByText("Drucken")).toBeNull();
  });
});
