// Phone header overflow: a right-aligned menu (not a full-width panel) with labelled rows,
// arrow-key navigation and the primary list toolbar action promoted into the header.

import { beforeEach, describe, expect, mock, test } from "bun:test";
import type { ComponentProps, ReactNode } from "react";
import { HeaderActionsBar } from "../../app/header-actions-bar.tsx";
import type { ActionMenuItemSpec } from "../../index.ts";
import { RenderList, TokensProvider, usePrimitives } from "../../index.ts";
import { HeaderActionGroup } from "../layout/header-action-group.tsx";
import { HeaderActionPinned } from "../layout/header-action-pinned.tsx";
import { HeaderScreenTypeContext } from "../layout/header-overflow-menu.ts";
import { PageHeaderSlotProvider } from "../layout/page-header-slot.tsx";
import { ShellHeader } from "../layout/shell-header.tsx";
import { ThemeToggle } from "../layout/theme-toggle.tsx";
import { byId } from "./_table-stage.tsx";
import {
  click,
  fireEvent,
  precedes,
  renderWithSidebar,
  restoreViewportWidthAfterEach,
  screen,
  setViewportWidth,
  taskEntity,
  within,
} from "./test-utils.tsx";

const PHONE = 500;
const DESKTOP = 1024;

restoreViewportWidthAfterEach();
beforeEach(() => setViewportWidth(PHONE));

function renderInHeader(content: ReactNode, headerActions?: ReactNode) {
  return renderWithSidebar(
    <PageHeaderSlotProvider>
      <ShellHeader schema={{ features: [] }} headerActions={headerActions} />
      {content}
    </PageHeaderSlotProvider>,
  );
}

const panel = () => byId("shell-header-overflow");
const trigger = () => byId("shell-header-overflow-trigger");
const openMenu = () => fireEvent.click(trigger());

function HeaderItems({ items }: { readonly items: readonly ActionMenuItemSpec[] }): ReactNode {
  const { PageHeader } = usePrimitives();
  return PageHeader !== undefined ? <PageHeader overflowItems={items} /> : null;
}

/** The header of a record: its first action is a button, the others stand in a menu. */
function RecordActions(): ReactNode {
  const { Button, Dialog, ActionOverflowMenu } = usePrimitives();
  return (
    <HeaderActionsBar
      collapseAfterPrimary
      Button={Button}
      Dialog={Dialog}
      ActionOverflowMenu={ActionOverflowMenu}
      onError={() => {}}
      actions={[
        { id: "approve", label: "Approve", style: "primary", onPress: () => {} },
        { id: "remove", label: "Delete", style: "danger", onPress: () => {} },
      ]}
    />
  );
}

test("a destructive record action is an item of the overflow menu, not a head button", async () => {
  renderWithSidebar(<RecordActions />);
  screen.getByRole("button", { name: "Approve" });
  expect(screen.queryByRole("button", { name: "Delete" })).toBeNull();
  await click(byId("kumiko-screen-projection-detail-actions-overflow"));
  expect((await screen.findByText("Delete")).textContent).toBe("Delete");
});

describe("header overflow menu items", () => {
  const renderItems = (...items: ActionMenuItemSpec[]) =>
    renderInHeader(<HeaderItems items={items} />);
  const item = (id: string, label: string, extra: Partial<ActionMenuItemSpec> = {}) => ({
    id,
    label,
    onSelect: () => {},
    ...extra,
  });
  const row = (id: string) => byId(`shell-header-overflow-item-${id}`);
  const reason = "Needs the larger plan";

  test("an item testId overrides the default data-testid and the item is clickable", () => {
    const onSelect = mock();
    renderItems(
      item("export", "Export", { testId: "my-export", onSelect }),
      item("plain", "Plain"),
    );
    openMenu();
    expect(screen.queryByTestId("shell-header-overflow-item-export")).toBeNull();
    expect(row("plain").textContent).toBe("Plain");
    fireEvent.click(byId("my-export"));
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  test("a disabled item lists its reason under the label; only the label dims", () => {
    renderItems(item("export", "Export", { disabled: true, disabledReason: reason }));
    expect(row("export").textContent).toContain(reason);
    expect(row("export").hasAttribute("disabled")).toBe(true);
    expect(row("export").className).toContain("disabled:opacity-100");
    expect(row("export").hasAttribute("title")).toBe(false);
    expect(screen.getByText("Export").className).toContain("opacity-50");
    expect(screen.getByText(reason).closest(".opacity-50")).toBeNull();
  });

  test("an enabled item with a stray reason stays a plain, undimmed entry", () => {
    renderItems(item("export", "Export", { disabledReason: reason }));
    expect(row("export").textContent).toBe("Export");
    expect(row("export").className).not.toContain("disabled:opacity-100");
  });

  function renderWithTheme(toggleMode = () => {}, mode: "light" | "dark" = "light") {
    const theme = (
      <HeaderActionGroup>
        <ThemeToggle testId="theme" />
      </HeaderActionGroup>
    );
    const items = [item("duplicate", "Duplicate"), item("archive", "Archive")];
    renderWithSidebar(
      <TokensProvider value={{ tokens: {} as never, mode, setMode: () => {}, toggleMode }}>
        <PageHeaderSlotProvider>
          <ShellHeader schema={{ features: [] }} headerActions={theme} />
          <HeaderItems items={items} />
        </PageHeaderSlotProvider>
      </TokensProvider>,
    );
  }
  const rows = () => within(panel()).getAllByRole("menuitem", { hidden: true });

  test("is a right-aligned menu with menuitem rows, not a full-width panel", () => {
    renderWithTheme();
    expect(panel().getAttribute("role")).toBe("menu");
    expect(panel().getAttribute("aria-label")).toBe("Page actions");
    expect(trigger().getAttribute("aria-haspopup")).toBe("menu");
    expect(panel().className).toContain("right-2");
    expect(panel().className).not.toContain("inset-x");
    expect(rows().map((entry) => entry.textContent)).toEqual([
      "Duplicate",
      "Archive",
      "☾Dark theme",
    ]);
  });

  test.each([
    ["light", "Dark theme"],
    ["dark", "Light theme"],
  ] as const)("in %s mode a labelled row '%s' switches and closes", (mode, label) => {
    const toggleMode = mock();
    renderWithTheme(toggleMode, mode);
    openMenu();
    fireEvent.click(within(panel()).getByText(label));
    expect(toggleMode).toHaveBeenCalledTimes(1);
    expect(panel().hidden).toBe(true);
  });

  const press = (key: string) => fireEvent.keyDown(document.activeElement ?? document, { key });
  const focusedRow = () =>
    rows()
      .map((entry) => entry === document.activeElement)
      .indexOf(true);

  test("opening focuses the first row, arrows cycle, Home/End jump", () => {
    renderWithTheme();
    openMenu();
    expect(focusedRow()).toBe(0);
    const visited = ["ArrowDown", "End", "ArrowDown", "ArrowUp", "Home"].map((key) => {
      press(key);
      return focusedRow();
    });
    expect(visited).toEqual([1, 2, 0, 2, 0]);
  });

  test.each(["Escape", "Tab"])("%s closes the menu and returns focus to the trigger", (key) => {
    renderWithTheme();
    openMenu();
    press(key);
    expect(panel().hidden).toBe(true);
    expect(document.activeElement === trigger()).toBe(true);
  });
});

describe("app header actions in the overflow menu", () => {
  test.each([
    ["stacks in the phone menu", PHONE, true, "flex-col", "items-center"],
    ["is a horizontal row in the desktop header", DESKTOP, false, "items-center", "flex-col"],
  ])("HeaderActionGroup %s", (_name, width, inMenu, layout, otherLayout) => {
    setViewportWidth(width);
    renderInHeader(
      null,
      <HeaderActionGroup>
        <span data-testid="grouped" />
      </HeaderActionGroup>,
    );
    const group = byId("grouped").parentElement;
    expect(group?.className).toContain(layout);
    expect(group?.className).not.toContain(otherLayout);
    expect(screen.queryByTestId("shell-header-overflow")?.contains(group) ?? false).toBe(inMenu);
  });

  test("a raw app wrapper keeps its own classes", () => {
    renderInHeader(null, <div data-testid="raw" className="flex items-center gap-2" />);
    expect(byId("raw").className).toBe("flex items-center gap-2");
    expect(byId("raw").parentElement?.className).not.toContain("[&>div]");
  });

  test("keys on opaque header actions are not hijacked by the menu", () => {
    renderInHeader(
      null,
      <div>
        <button type="button" data-testid="button" />
        <input data-testid="input" />
      </div>,
    );
    openMenu();
    /** fireEvent returns false when a handler prevented the default. */
    const reaches = (testId: string, key: string) => fireEvent.keyDown(byId(testId), { key });
    const keys = ["ArrowDown", "ArrowUp", "Home", "End", "Tab"];
    expect(keys.filter((key) => reaches("input", key))).toEqual(keys);
    expect(reaches("button", "Tab")).toBe(true);
    expect(panel().hidden).toBe(false);
  });
});

describe("HeaderActionPinned", () => {
  const ai = (
    <button type="button" data-testid="ai-trigger">
      AI
    </button>
  );

  test("on a phone the pinned app action stands left of the overflow button", () => {
    renderInHeader(
      null,
      <>
        <HeaderActionPinned>{ai}</HeaderActionPinned>
        <button type="button">Other</button>
      </>,
    );
    expect(precedes(byId("ai-trigger"), trigger())).toBe(true);
  });

  test.each([
    ["phone list screen drops", PHONE, "entityList", 0],
    ["phone record screen keeps", PHONE, "projectionDetail", 1],
    ["desktop list screen keeps", DESKTOP, "entityList", 1],
  ] as const)("hideOnListScreens: a %s it", (_name, width, screenType, shown) => {
    setViewportWidth(width);
    renderInHeader(
      <HeaderScreenTypeContext.Provider value={screenType}>
        <HeaderActionPinned hideOnListScreens>{ai}</HeaderActionPinned>
      </HeaderScreenTypeContext.Provider>,
    );
    expect(screen.queryAllByTestId("ai-trigger")).toHaveLength(shown);
  });
});

describe("primary toolbar action in the header", () => {
  type ListProps = ComponentProps<typeof RenderList>;
  type Action = NonNullable<ListProps["toolbarActions"]>[number];

  const action = (extra: Partial<Action> = {}): Action => ({
    id: "new",
    label: "New credit",
    style: "primary",
    confirmRequired: false,
    onTrigger: () => {},
    ...extra,
  });
  const upload = action({ id: "upload", label: "Upload" });
  const withCreate = { onCreate: () => {} };

  const renderList = (toolbarActions: readonly Action[], props: Partial<ListProps> = {}) =>
    renderInHeader(
      <RenderList
        screen={{
          id: "tasks:screen:task-list",
          type: "entityList",
          entity: "task",
          columns: ["title"],
        }}
        entity={taskEntity}
        rows={[{ id: "1", title: "Foo" }]}
        featureName="tasks"
        toolbarActions={toolbarActions}
        translate={(key) => `T(${key})`}
        {...props}
      />,
    );

  const NEW = "render-list-toolbar-action-new";
  const UPLOAD = "render-list-toolbar-action-upload";
  const headerIds = () =>
    [...document.querySelectorAll('[data-kumiko-layout="page-header-actions"] [data-testid]')].map(
      (element) => element.getAttribute("data-testid"),
    );

  test("on phones it becomes an icon button in the header and fires onTrigger", () => {
    const onTrigger = mock();
    renderList([action({ onTrigger })]);
    expect(headerIds()).toContain(NEW);
    // byId throws on a second one, so the action left the toolbar.
    expect(byId(NEW).getAttribute("aria-label")).toBe("New credit");
    expect(byId(NEW).textContent).toBe("");
    expect(byId(NEW).querySelector(".lucide-plus")).not.toBeNull();
    fireEvent.click(byId(NEW));
    expect(onTrigger).toHaveBeenCalledTimes(1);
  });

  test("on desktop it is labelled and shows only an icon the action declares", () => {
    setViewportWidth(DESKTOP);
    renderList([action(), { ...upload, icon: "archive" }]);
    expect(headerIds()).toEqual([NEW, UPLOAD]);
    expect(byId(NEW).textContent).toContain("New credit");
    expect(byId(NEW).querySelector("svg")).toBeNull();
    expect(byId(UPLOAD).querySelector(".lucide-archive")).not.toBeNull();
    expect(byId(UPLOAD).querySelector(".lucide-plus")).toBeNull();
  });

  test("on desktop the promoted actions sit left of the create button", () => {
    setViewportWidth(DESKTOP);
    renderList([action(), upload], withCreate);
    expect(headerIds()).toEqual([NEW, UPLOAD, "render-list-create"]);
    expect(screen.getAllByTestId(/^render-list-toolbar-action-/)).toHaveLength(2);
  });

  test("on phones next to the create button it moves into the overflow menu", () => {
    const onTrigger = mock();
    renderList([action({ onTrigger })], withCreate);
    expect(headerIds()).not.toContain(NEW);
    expect(headerIds()).toContain("render-list-create");
    openMenu();
    expect(panel().contains(byId(NEW))).toBe(true);
    expect(byId(NEW).textContent).toContain("New credit");
    fireEvent.click(byId(NEW));
    expect(onTrigger).toHaveBeenCalledTimes(1);
  });

  test("on phones two icon-less actions go into the menu, not two identical plus buttons", () => {
    renderList([action(), upload]);
    expect(document.querySelector(".lucide-plus")).toBeNull();
    openMenu();
    expect([NEW, UPLOAD].map((id) => panel().contains(byId(id)))).toEqual([true, true]);
  });

  test("an action needing a confirm dialog stays in the toolbar", () => {
    renderList([action({ confirm: "Sure?" })]);
    expect(headerIds()).not.toContain(NEW);
    expect(byId(NEW).textContent).toContain("New credit");
  });

  test.each([
    ["overflow-menu", withCreate],
    ["promoted", {}],
  ])("a failing %s action surfaces its error, no unhandled rejection", async (_name, props) => {
    const onTrigger = async () => {
      throw new Error("boom");
    };
    renderList([action({ onTrigger })], props);
    fireEvent.click(byId(NEW));
    expect((await screen.findByText("boom")).textContent).toBe("boom");
  });

  test("a pending menu action blocks a second select, then surfaces its error", async () => {
    const pending = Promise.withResolvers<void>();
    const onTrigger = mock(() => pending.promise);
    renderList([action({ onTrigger })], withCreate);
    openMenu();
    fireEvent.click(byId(NEW));
    fireEvent.click(byId(NEW));
    expect(onTrigger).toHaveBeenCalledTimes(1);
    pending.reject(new Error("late boom"));
    expect((await screen.findByText("late boom")).textContent).toBe("late boom");
  });
});
