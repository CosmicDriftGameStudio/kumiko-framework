// Phone header overflow: a right-aligned menu (not a full-width panel) with
// labelled rows, arrow-key navigation and the primary list toolbar action
// promoted into the header.

import { afterEach, describe, expect, mock, test } from "bun:test";
import type {
  EntityDefinition,
  EntityListScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import type { ReactNode } from "react";
import type { ActionMenuItemSpec } from "../../index.ts";
import { RenderList, TokensProvider, usePrimitives } from "../../index.ts";
import { HeaderActionGroup } from "../layout/header-action-group.tsx";
import { PageHeaderSlotProvider } from "../layout/page-header-slot.tsx";
import { ShellHeader } from "../layout/shell-header.tsx";
import { ThemeToggle } from "../layout/theme-toggle.tsx";
import { fireEvent, renderWithSidebar, screen, setViewportWidth, within } from "./test-utils.tsx";

const PHONE = 500;
const DESKTOP = 1024;
const originalWidth = window.innerWidth;

afterEach(() => setViewportWidth(originalWidth));

type ToolbarActionButton = NonNullable<Parameters<typeof RenderList>[0]["toolbarActions"]>[number];

const emptySchema = { features: [] };

const taskEntity = {
  fields: { title: { type: "text", sortable: true } },
} as unknown as EntityDefinition;

const listScreen: EntityListScreenDefinition = {
  id: "tasks:screen:task-list",
  type: "entityList",
  entity: "task",
  columns: ["title"],
};

function tokensApi(mode: "light" | "dark", toggleMode: () => void) {
  return { tokens: {} as never, mode, setMode: () => {}, toggleMode };
}

function HeaderItems({ items }: { readonly items: readonly ActionMenuItemSpec[] }): ReactNode {
  const { PageHeader } = usePrimitives();
  return PageHeader !== undefined ? <PageHeader overflowItems={items} /> : null;
}

function renderHeader(toggleMode: () => void, mode: "light" | "dark" = "light") {
  const items: ActionMenuItemSpec[] = [
    { id: "duplicate", label: "Duplicate", onSelect: () => {} },
    { id: "archive", label: "Archive", onSelect: () => {} },
  ];
  renderWithSidebar(
    <TokensProvider value={tokensApi(mode, toggleMode)}>
      <PageHeaderSlotProvider>
        <ShellHeader
          schema={emptySchema}
          headerActions={
            <HeaderActionGroup>
              <ThemeToggle testId="theme" />
            </HeaderActionGroup>
          }
        />
        <HeaderItems items={items} />
      </PageHeaderSlotProvider>
    </TokensProvider>,
  );
}

describe("header overflow menu", () => {
  test("an item testId overrides the default data-testid and the item is clickable", () => {
    setViewportWidth(PHONE);
    const onSelect = mock(() => {});
    renderWithSidebar(
      <PageHeaderSlotProvider>
        <ShellHeader schema={emptySchema} />
        <HeaderItems
          items={[
            { id: "export", label: "Export", testId: "my-export", onSelect },
            { id: "plain", label: "Plain", onSelect: () => {} },
          ]}
        />
      </PageHeaderSlotProvider>,
    );
    fireEvent.click(screen.getByTestId("shell-header-overflow-trigger"));
    expect(screen.queryByTestId("shell-header-overflow-item-export")).toBeNull();
    screen.getByTestId("shell-header-overflow-item-plain");
    fireEvent.click(screen.getByTestId("my-export"));
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  test("a disabled item lists its reason under the label", () => {
    setViewportWidth(PHONE);
    renderWithSidebar(
      <PageHeaderSlotProvider>
        <ShellHeader schema={emptySchema} />
        <HeaderItems
          items={[
            {
              id: "export",
              label: "Export",
              disabled: true,
              disabledReason: "Needs the larger plan",
              onSelect: () => {},
            },
            { id: "plain", label: "Plain", onSelect: () => {} },
          ]}
        />
      </PageHeaderSlotProvider>,
    );
    const row = screen.getByTestId("shell-header-overflow-item-export");
    expect(row.textContent).toContain("Needs the larger plan");
    expect((row as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByTestId("shell-header-overflow-item-plain").textContent).toBe("Plain");
  });

  test("only the label of a disabled item with a reason dims, the reason stays readable", () => {
    setViewportWidth(PHONE);
    renderWithSidebar(
      <PageHeaderSlotProvider>
        <ShellHeader schema={emptySchema} />
        <HeaderItems
          items={[
            {
              id: "export",
              label: "Export",
              disabled: true,
              disabledReason: "Needs the larger plan",
              onSelect: () => {},
            },
          ]}
        />
      </PageHeaderSlotProvider>,
    );
    const row = screen.getByTestId("shell-header-overflow-item-export");
    expect(row.className).toContain("disabled:opacity-100");
    expect(row.hasAttribute("title")).toBe(false);
    expect(screen.getByText("Export").className).toContain("opacity-50");
    expect(screen.getByText("Needs the larger plan").closest(".opacity-50")).toBeNull();
  });

  test("an enabled item with a stray reason stays a plain, undimmed entry", () => {
    setViewportWidth(PHONE);
    renderWithSidebar(
      <PageHeaderSlotProvider>
        <ShellHeader schema={emptySchema} />
        <HeaderItems
          items={[
            { id: "export", label: "Export", disabledReason: "Needs the plan", onSelect: () => {} },
          ]}
        />
      </PageHeaderSlotProvider>,
    );
    const row = screen.getByTestId("shell-header-overflow-item-export");
    expect(row.textContent).toBe("Export");
    expect(row.className).not.toContain("disabled:opacity-100");
  });

  test("is a right-aligned menu with menuitem rows, not a full-width panel", () => {
    setViewportWidth(PHONE);
    renderHeader(() => {});
    const panel = screen.getByTestId("shell-header-overflow");
    const trigger = screen.getByTestId("shell-header-overflow-trigger");
    expect(panel.getAttribute("role")).toBe("menu");
    expect(panel.getAttribute("aria-label")).toBe("Page actions");
    expect(trigger.getAttribute("aria-haspopup")).toBe("menu");
    expect(panel.className).toContain("right-2");
    expect(panel.className).not.toContain("inset-x");
    const rows = within(panel).getAllByRole("menuitem", { hidden: true });
    expect(rows.map((row) => row.textContent)).toEqual(["Duplicate", "Archive", "☾Dark theme"]);
  });

  test("the theme toggle is a labelled row that switches the mode and closes the menu", () => {
    setViewportWidth(PHONE);
    const toggleMode = mock(() => {});
    renderHeader(toggleMode);
    const panel = screen.getByTestId("shell-header-overflow");
    fireEvent.click(screen.getByTestId("shell-header-overflow-trigger"));
    fireEvent.click(within(panel).getByText("Dark theme"));
    expect(toggleMode).toHaveBeenCalledTimes(1);
    expect(panel.hidden).toBe(true);
  });

  test("in dark mode the row offers the light theme", () => {
    setViewportWidth(PHONE);
    renderHeader(() => {}, "dark");
    within(screen.getByTestId("shell-header-overflow")).getByText("Light theme");
  });

  test("opening focuses the first row, arrows cycle, Home/End jump, Escape returns focus", () => {
    setViewportWidth(PHONE);
    renderHeader(() => {});
    const panel = screen.getByTestId("shell-header-overflow");
    const trigger = screen.getByTestId("shell-header-overflow-trigger");
    fireEvent.click(trigger);
    const [first, second, third] = within(panel).getAllByRole("menuitem") as [
      HTMLElement,
      HTMLElement,
      HTMLElement,
    ];
    expect(document.activeElement).toBe(first);
    fireEvent.keyDown(first, { key: "ArrowDown" });
    expect(document.activeElement).toBe(second);
    fireEvent.keyDown(second, { key: "End" });
    expect(document.activeElement).toBe(third);
    fireEvent.keyDown(third, { key: "ArrowDown" });
    expect(document.activeElement).toBe(first);
    fireEvent.keyDown(first, { key: "ArrowUp" });
    expect(document.activeElement).toBe(third);
    fireEvent.keyDown(third, { key: "Home" });
    expect(document.activeElement).toBe(first);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(panel.hidden).toBe(true);
    expect(document.activeElement).toBe(trigger);
  });

  test("Tab on a menu row closes the menu and returns focus to the trigger", () => {
    setViewportWidth(PHONE);
    renderHeader(() => {});
    const panel = screen.getByTestId("shell-header-overflow");
    const trigger = screen.getByTestId("shell-header-overflow-trigger");
    fireEvent.click(trigger);
    fireEvent.keyDown(within(panel).getAllByRole("menuitem")[0] as HTMLElement, { key: "Tab" });
    expect(panel.hidden).toBe(true);
    expect(document.activeElement).toBe(trigger);
  });

  test("HeaderActionGroup stacks in the overflow menu and stays a horizontal row in the header", () => {
    const actions = (
      <HeaderActionGroup>
        <button type="button" data-testid="group-button">
          Go
        </button>
      </HeaderActionGroup>
    );
    setViewportWidth(PHONE);
    const phone = renderWithSidebar(
      <PageHeaderSlotProvider>
        <ShellHeader schema={emptySchema} headerActions={actions} />
      </PageHeaderSlotProvider>,
    );
    const stacked = within(screen.getByTestId("shell-header-overflow")).getByTestId(
      "group-button",
    ).parentElement;
    expect(stacked?.className).toContain("flex-col");
    expect(stacked?.className).not.toContain("items-center");
    phone.unmount();

    setViewportWidth(DESKTOP);
    renderWithSidebar(
      <PageHeaderSlotProvider>
        <ShellHeader schema={emptySchema} headerActions={actions} />
      </PageHeaderSlotProvider>,
    );
    const row = screen.getByTestId("group-button").parentElement;
    expect(row?.className).toContain("items-center");
    expect(row?.className).not.toContain("flex-col");
  });

  test("a raw app wrapper in the overflow menu is no longer restyled", () => {
    setViewportWidth(PHONE);
    renderWithSidebar(
      <PageHeaderSlotProvider>
        <ShellHeader
          schema={emptySchema}
          headerActions={
            <div data-testid="raw-wrapper" className="flex items-center gap-2">
              <button type="button">Go</button>
            </div>
          }
        />
      </PageHeaderSlotProvider>,
    );
    const wrapper = screen.getByTestId("raw-wrapper");
    expect(wrapper.className).toBe("flex items-center gap-2");
    expect(wrapper.parentElement?.className).not.toContain("[&>div]");
  });

  test("keys on opaque header actions are not hijacked by the menu", () => {
    setViewportWidth(PHONE);
    renderWithSidebar(
      <PageHeaderSlotProvider>
        <ShellHeader
          schema={emptySchema}
          headerActions={
            <div>
              <button type="button" data-testid="plain-button">
                Plain
              </button>
              <input data-testid="search-input" />
            </div>
          }
        />
      </PageHeaderSlotProvider>,
    );
    const panel = screen.getByTestId("shell-header-overflow");
    fireEvent.click(screen.getByTestId("shell-header-overflow-trigger"));
    const input = screen.getByTestId("search-input");
    for (const key of ["ArrowDown", "ArrowUp", "Home", "End", "Tab"]) {
      const notCancelled = fireEvent.keyDown(input, { key });
      expect(notCancelled).toBe(true);
    }
    expect(panel.hidden).toBe(false);
    const button = screen.getByTestId("plain-button");
    expect(fireEvent.keyDown(button, { key: "Tab" })).toBe(true);
    expect(panel.hidden).toBe(false);
  });
});

describe("primary toolbar action in the header", () => {
  function action(overrides: Partial<ToolbarActionButton> = {}): ToolbarActionButton {
    return {
      id: "new",
      label: "New credit",
      style: "primary",
      confirmRequired: false,
      onTrigger: () => {},
      ...overrides,
    };
  }

  function renderList(options: {
    readonly toolbarActions: readonly ToolbarActionButton[];
    readonly onCreate?: () => void;
  }): void {
    renderWithSidebar(
      <PageHeaderSlotProvider>
        <ShellHeader schema={emptySchema} />
        <RenderList
          screen={listScreen}
          entity={taskEntity}
          rows={[{ id: "1", title: "Foo" }]}
          featureName="tasks"
          toolbarActions={options.toolbarActions}
          {...(options.onCreate !== undefined && { onCreate: options.onCreate })}
          translate={(key) => `T(${key})`}
        />
      </PageHeaderSlotProvider>,
    );
  }

  const inHeader = (): HTMLElement | null =>
    document.querySelector<HTMLElement>(
      '[data-kumiko-layout="page-header-actions"] [data-testid="render-list-toolbar-action-new"]',
    );

  test("on phones it becomes an icon button in the header and fires onTrigger", () => {
    setViewportWidth(PHONE);
    const onTrigger = mock(() => {});
    renderList({ toolbarActions: [action({ onTrigger })] });
    const button = inHeader();
    expect(button).not.toBeNull();
    expect(button?.getAttribute("aria-label")).toBe("New credit");
    expect(button?.textContent).toBe("");
    expect(screen.getAllByTestId("render-list-toolbar-action-new")).toHaveLength(1);
    fireEvent.click(button as HTMLElement);
    expect(onTrigger).toHaveBeenCalledTimes(1);
  });

  test("on desktop it becomes a labelled button in the header, like a create button", () => {
    setViewportWidth(DESKTOP);
    renderList({ toolbarActions: [action()] });
    expect(inHeader()?.textContent).toContain("New credit");
    expect(screen.getAllByTestId("render-list-toolbar-action-new")).toHaveLength(1);
    expect(inHeader()?.querySelector("svg")).toBeNull();
  });

  test("on desktop it shows only the icon the action declares", () => {
    setViewportWidth(DESKTOP);
    renderList({ toolbarActions: [action({ icon: "archive" })] });
    expect(inHeader()?.querySelector(".lucide-archive")).not.toBeNull();
    expect(inHeader()?.querySelector(".lucide-plus")).toBeNull();
  });

  test("with onCreate the promoted actions sit left of the create button in the header", () => {
    setViewportWidth(DESKTOP);
    renderList({
      toolbarActions: [action(), action({ id: "upload", label: "Upload" })],
      onCreate: () => {},
    });
    const header = document.querySelector('[data-kumiko-layout="page-header-actions"]');
    const ids = Array.from(header?.querySelectorAll("[data-testid]") ?? []).map((el) =>
      el.getAttribute("data-testid"),
    );
    expect(ids).toEqual([
      "render-list-toolbar-action-new",
      "render-list-toolbar-action-upload",
      "render-list-create",
    ]);
    expect(screen.getAllByTestId("render-list-toolbar-action-new")).toHaveLength(1);
    expect(screen.getAllByTestId("render-list-toolbar-action-upload")).toHaveLength(1);
  });

  test("on phones next to the create button the action moves into the overflow menu", () => {
    setViewportWidth(PHONE);
    const onTrigger = mock(() => {});
    renderList({ toolbarActions: [action({ onTrigger })], onCreate: () => {} });
    expect(inHeader()).toBeNull();
    expect(screen.getByTestId("render-list-create").closest("[data-kumiko-layout]")).not.toBeNull();
    fireEvent.click(screen.getByTestId("shell-header-overflow-trigger"));
    const item = screen.getByTestId("render-list-toolbar-action-new");
    expect(item.textContent).toContain("New credit");
    expect(screen.getAllByTestId("render-list-toolbar-action-new")).toHaveLength(1);
    fireEvent.click(item);
    expect(onTrigger).toHaveBeenCalledTimes(1);
  });

  test("on phones two icon-less actions without create go into the overflow menu, not two identical plus buttons", () => {
    setViewportWidth(PHONE);
    renderList({ toolbarActions: [action(), action({ id: "upload", label: "Upload" })] });
    expect(inHeader()).toBeNull();
    expect(document.querySelector(".lucide-plus")).toBeNull();
    fireEvent.click(screen.getByTestId("shell-header-overflow-trigger"));
    screen.getByTestId("render-list-toolbar-action-new");
    screen.getByTestId("render-list-toolbar-action-upload");
  });

  test("a failing overflow-menu action surfaces its error", async () => {
    setViewportWidth(PHONE);
    renderList({
      toolbarActions: [
        action({
          onTrigger: async () => {
            throw new Error("menu boom");
          },
        }),
      ],
      onCreate: () => {},
    });
    fireEvent.click(screen.getByTestId("shell-header-overflow-trigger"));
    fireEvent.click(screen.getByTestId("render-list-toolbar-action-new"));
    await screen.findByText("menu boom");
  });

  test("a pending overflow-menu action blocks a second select and then surfaces its error", async () => {
    setViewportWidth(PHONE);
    let rejectPending: (e: Error) => void = () => {};
    const onTrigger = mock(
      () =>
        new Promise<void>((_, reject) => {
          rejectPending = reject;
        }),
    );
    renderList({ toolbarActions: [action({ onTrigger })], onCreate: () => {} });
    fireEvent.click(screen.getByTestId("shell-header-overflow-trigger"));
    fireEvent.click(screen.getByTestId("render-list-toolbar-action-new"));
    fireEvent.click(screen.getByTestId("render-list-toolbar-action-new"));
    expect(onTrigger).toHaveBeenCalledTimes(1);
    rejectPending(new Error("late boom"));
    await screen.findByText("late boom");
  });

  test("a failing promoted action surfaces its error instead of an unhandled rejection", async () => {
    setViewportWidth(PHONE);
    renderList({
      toolbarActions: [
        action({
          onTrigger: async () => {
            throw new Error("boom");
          },
        }),
      ],
    });
    fireEvent.click(inHeader() as HTMLElement);
    await screen.findByText("boom");
  });

  test("an action without an icon is still promoted, with the plus icon", () => {
    setViewportWidth(PHONE);
    renderList({ toolbarActions: [action()] });
    expect(inHeader()).not.toBeNull();
  });

  test("actions needing a confirm dialog stay in the toolbar", () => {
    setViewportWidth(PHONE);
    renderList({ toolbarActions: [action({ confirm: "Sure?" })] });
    expect(inHeader()).toBeNull();
  });
});
