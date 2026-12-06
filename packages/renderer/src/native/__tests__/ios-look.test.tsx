import { afterEach, describe, expect, mock, test } from "bun:test";
import userEvent from "@testing-library/user-event";
import type { ReactElement, ReactNode } from "react";
import type { NavNode } from "../../headless/index.ts";
import type { DataTableRowAction } from "../../primitives.tsx";
import { cleanup, render, screen } from "../../web/__tests__/test-utils.tsx";
import type { NativeSystemControls, SystemMenuAction } from "../system-controls.ts";

await import("../test-setup/react-native-web-alias.ts");
const { NativeDataTable } = await import("../data-table.tsx");
const { NativeField } = await import("../field.tsx");
const { NativeInput } = await import("../input.tsx");
const { HomeList } = await import("../native-home.tsx");
const { NavProvider } = await import("../../app/nav.tsx");
const { GapBoardContext } = await import("../shell-shared.ts");
const { createGapBoard } = await import("../gaps.ts");
const { pickSwipeActions } = await import("../row-swipe.tsx");
const { RowDetailContext } = await import("../row-detail-store.ts");
const { ScreenIconContext } = await import("../screen-icon-context.ts");
const { SystemControlsContext } = await import("../system-controls.ts");
const { showsSearchField } = await import("../combobox-input.tsx");

const { sheetLeftItemOptions } = await import("../sheet-header.tsx");
const { homeGroupsOf } = await import("../home-groups.ts");
const { toneFill } = await import("../tone-colors.ts");
const { COLORS, DARK_COLORS } = await import("../palette.ts");
const { LEASE_COLUMNS, LEASE_ROWS } = await import("../test-setup/lease-fixture.ts");

afterEach(cleanup);

const noop = (): void => {};
const action = (id: string, extra: Partial<DataTableRowAction> = {}): DataTableRowAction => ({
  id,
  label: id,
  onTrigger: noop,
  ...extra,
});

const holds: { onLongPress: boolean | undefined; actions: SystemMenuAction[] }[] = [];
function HoldMenu({
  actions,
  onLongPress,
  children,
}: {
  readonly actions: readonly SystemMenuAction[];
  readonly onLongPress?: boolean;
  readonly children: ReactNode;
}): ReactNode {
  holds.push({ onLongPress, actions: [...actions] });
  return children;
}

const symbolNames: string[] = [];
function RecordingSymbol({ name }: { readonly name: string }): ReactNode {
  symbolNames.push(name);
  return null;
}

function withControls(controls: NativeSystemControls, children: ReactNode): ReactElement {
  return <SystemControlsContext value={controls}>{children}</SystemControlsContext>;
}

describe("swipe actions", () => {
  test("two at most: the primary (else the first) and the destructive (else the next)", () => {
    const ids = (every: DataTableRowAction[]): string[] => pickSwipeActions(every).map((a) => a.id);
    expect(ids([action("a"), action("b"), action("c", { style: "danger" })])).toEqual(["a", "c"]);
    expect(ids([action("a"), action("b", { style: "primary" }), action("c")])).toEqual(["b", "a"]);
    expect(ids([action("a")])).toEqual(["a"]);
    expect(ids([action("a", { rowClick: true })])).toEqual([]);
  });
});

describe("holding a row", () => {
  test("hands every action, with its symbol, to a menu that opens on a long hold", () => {
    holds.length = 0;
    render(
      <RowDetailContext value={noop}>
        {withControls(
          { Menu: HoldMenu },
          <NativeDataTable
            columns={LEASE_COLUMNS}
            rows={LEASE_ROWS.slice(0, 1)}
            rowActions={[
              action("edit", { icon: "pencil" }),
              action("delete", { icon: "trash", style: "danger" }),
              action("print"),
            ]}
          />,
        )}
      </RowDetailContext>,
    );
    const hold = holds[0];
    expect(hold?.onLongPress).toBe(true);
    expect(hold?.actions.map((a) => [a.id, a.symbol, a.destructive])).toEqual([
      ["edit", "pencil", false],
      ["delete", "trash", true],
      ["print", undefined, false],
    ]);
  });
});

describe("row tile", () => {
  test("asks for the symbol of the menu entry and fills with the tone", () => {
    symbolNames.length = 0;
    render(
      <ScreenIconContext value="bell">
        {withControls(
          { Symbol: RecordingSymbol },
          <NativeDataTable columns={LEASE_COLUMNS} rows={LEASE_ROWS.slice(2, 3)} />,
        )}
      </ScreenIconContext>,
    );
    expect(symbolNames).toContain("bell");
    expect(toneFill(COLORS, "warn")).toBe("#F2B53A");
    expect(toneFill(DARK_COLORS, "bad")).toBe("#F97066");
    expect(toneFill(COLORS, "muted")).toBe("#6B7280");
    expect(toneFill(COLORS, "primary")).toBe(COLORS.primary);
  });

  test("keeps the dot without a symbol", () => {
    symbolNames.length = 0;
    render(<NativeDataTable columns={LEASE_COLUMNS} rows={LEASE_ROWS.slice(0, 1)} />);
    expect(symbolNames).toEqual([]);
  });
});

describe("menu row", () => {
  test("shows the up/down symbol when it opens a menu, the arrow when it opens a sheet", () => {
    const select = (
      <NativeField id="s" label="Status">
        <NativeInput kind="select" id="s" name="s" value="a" options={["a", "b"]} onChange={noop} />
      </NativeField>
    );
    symbolNames.length = 0;
    render(withControls({ Symbol: RecordingSymbol }, select));
    expect(symbolNames).toEqual(["chevron-right"]);
    cleanup();
    symbolNames.length = 0;
    render(withControls({ Symbol: RecordingSymbol, Menu: HoldMenu }, select));
    expect(symbolNames).toEqual(["chevron-up-down"]);
  });
});

const node = (
  qn: string,
  label: string,
  extra: Partial<NavNode> = {},
  children: NavNode[] = [],
): NavNode => ({ qualifiedName: qn, label, order: 0, children, ...extra });

const NAV: readonly NavNode[] = [
  node("f:nav:solo", "Übersicht", { screen: "f:screen:overview", icon: "home" }),
  node("f:nav:incidents", "Vorfälle", { icon: "bell" }, [
    node("f:nav:open", "Offene", { screen: "f:screen:open" }),
    node("f:nav:history", "Verlauf", { screen: "f:screen:history", icon: "list" }),
  ]),
];

describe("start page", () => {
  test("loose entries come first, then groups; the group's icon fills in", () => {
    const groups = homeGroupsOf(NAV, (label) => label, "");
    expect(groups.map((g) => [g.title, g.entries.map((e) => [e.label, e.icon])])).toEqual([
      [undefined, [["Übersicht", "home"]]],
      [
        "Vorfälle",
        [
          ["Offene", "bell"],
          ["Verlauf", "list"],
        ],
      ],
    ]);
  });

  test("the search filters by name and drops empty groups", () => {
    const groups = homeGroupsOf(NAV, (label) => label, "verl");
    expect(groups.map((g) => g.entries.map((e) => e.label))).toEqual([["Verlauf"]]);
  });

  test("shows the groups with an upper-case heading and sign-out as the last group", async () => {
    const navigate = mock((_target: unknown) => {});
    render(
      <GapBoardContext value={createGapBoard()}>
        <NavProvider
          value={{
            route: undefined,
            navigate,
            replace: noop,
            hrefFor: () => "",
            searchParams: {},
            setSearchParams: noop,
          }}
        >
          <HomeList nodes={NAV} workspaceChoice={undefined} onSignOut={noop} />
        </NavProvider>
      </GapBoardContext>,
    );
    screen.getByText("VORFÄLLE");
    const rows = screen.getAllByRole("button").map((row) => row.getAttribute("data-testid"));
    expect(rows.at(-1)).toBe("sign-out");
    await userEvent.setup().click(screen.getByTestId("nav-f:nav:open"));
    expect(navigate).toHaveBeenCalledWith({ screenId: "open" });
  });
});

describe("choice sheet", () => {
  test("the search field shows with many options, a running search or more pages", () => {
    const show = (optionCount: number, query = "", loadsMore = false): boolean =>
      showsSearchField({ optionCount, query, loadsMore });
    expect(show(3)).toBe(false);
    expect(show(8)).toBe(true);
    expect(show(2, "ab")).toBe(true);
    expect(show(2, "", true)).toBe(true);
  });

  test("the system's left button is an arrow for a sheet from another sheet, Cancel otherwise", () => {
    const onClose = mock(() => {});
    const base = { cancelLabel: "Abbrechen", backLabel: "Zurück", onClose };
    const [back] =
      sheetLeftItemOptions({ ...base, dismiss: "back" }).unstable_headerLeftItems?.({
        tintColor: undefined,
        canGoBack: false,
      }) ?? [];
    expect(back).toMatchObject({
      type: "button",
      label: "Zurück",
      icon: { type: "sfSymbol", name: "chevron.left" },
    });
    const [cancel] =
      sheetLeftItemOptions({ ...base, dismiss: "close" }).unstable_headerLeftItems?.({
        tintColor: undefined,
        canGoBack: false,
      }) ?? [];
    expect(cancel).toMatchObject({ type: "button", label: "Abbrechen" });
  });
});
