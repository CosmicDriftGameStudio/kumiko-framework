// Phone-width shell header: the primary page action is an icon-only button,
// everything else (secondary page actions, app headerActions) sits in ONE
// overflow panel. Desktop keeps the inline layout.

import { describe, expect, mock, test } from "bun:test";
import type {
  EntityDefinition,
  EntityListScreenDefinition,
  ProjectionDetailScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { type ReactNode, useEffect, useState } from "react";
import type { ActionMenuItemSpec, FeatureSchema } from "../../index.ts";
import { DispatcherProvider, KumikoScreen, RenderList, usePrimitives } from "../../index.ts";
import { PageHeaderSlotProvider } from "../layout/page-header-slot.tsx";
import { ShellHeader } from "../layout/shell-header.tsx";
import {
  act,
  createMockDispatcher,
  fireEvent,
  renderWithSidebar,
  restoreViewportWidthAfterEach,
  screen,
  setViewportWidth,
  waitFor,
  within,
} from "./test-utils.tsx";

const PHONE = 500;
const DESKTOP = 1024;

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

function AppAssistant({ onShortcut }: { readonly onShortcut: () => void }): ReactNode {
  useEffect(() => {
    const listener = (): void => onShortcut();
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, [onShortcut]);
  return (
    <button type="button" onClick={onShortcut}>
      Assistent
    </button>
  );
}

function renderListInShell(onCreate = () => {}, onApp = () => {}): void {
  renderWithSidebar(
    <PageHeaderSlotProvider>
      <ShellHeader schema={emptySchema} headerActions={<AppAssistant onShortcut={onApp} />} />
      <RenderList
        screen={listScreen}
        entity={taskEntity}
        rows={[{ id: "1", title: "Foo" }]}
        featureName="tasks"
        onCreate={onCreate}
        translate={(key) => `T(${key})`}
      />
    </PageHeaderSlotProvider>,
  );
}

const byTestId = (testId: string) => screen.getByTestId(testId);
const queryTestId = (testId: string) => screen.queryByTestId(testId);
const awaitTestId = (testId: string) => waitFor(() => byTestId(testId));
const click = (testId: string) => fireEvent.click(byTestId(testId));

describe("compact shell header with a list", () => {
  restoreViewportWidthAfterEach();

  test("create is a named, titled icon button that fires; app actions wait in the panel", () => {
    setViewportWidth(PHONE);
    const onCreate = mock(() => {});
    const onApp = mock(() => {});
    renderListInShell(onCreate, onApp);

    const create = byTestId("render-list-create");
    const label = create.getAttribute("aria-label");
    expect(label).toBeTruthy();
    expect(create.getAttribute("title")).toBe(label);
    expect(create.textContent).toBe("");
    fireEvent.click(screen.getByRole("button", { name: label ?? "" }));
    expect(onCreate).toHaveBeenCalledTimes(1);

    const panel = byTestId("shell-header-overflow");
    expect(panel.hidden).toBe(true);
    // Stays mounted while closed so app-registered effects (shortcuts) keep running.
    within(panel).getByText("Assistent");
    expect(screen.queryByRole("button", { name: "Assistent" })).toBeNull();

    const trigger = byTestId("shell-header-overflow-trigger");
    expect(trigger.getAttribute("aria-label")).toBe("Page actions");
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(trigger);
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    expect(trigger.getAttribute("aria-controls")).toBe(panel.id);
    fireEvent.click(screen.getByRole("button", { name: "Assistent" }));
    expect(onApp).toHaveBeenCalledTimes(1);
    expect(panel.hidden).toBe(true);
  });

  test("Escape closes the panel and refocuses the trigger; an outside press closes it too", () => {
    setViewportWidth(PHONE);
    renderListInShell();
    const panel = byTestId("shell-header-overflow");
    const trigger = byTestId("shell-header-overflow-trigger");

    fireEvent.click(trigger);
    expect(panel.hidden).toBe(false);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(panel.hidden).toBe(true);
    expect(document.activeElement).toBe(trigger);

    fireEvent.click(trigger);
    expect(panel.hidden).toBe(false);
    fireEvent.pointerDown(document.body);
    expect(panel.hidden).toBe(true);
  });

  test("desktop keeps the text button and inline app actions, no overflow trigger", () => {
    setViewportWidth(DESKTOP);
    renderListInShell();
    const create = byTestId("render-list-create");
    expect(create.textContent).toContain("T(");
    expect(create.getAttribute("aria-label")).toBeNull();
    expect(queryTestId("shell-header-overflow-trigger")).toBeNull();
    screen.getByRole("button", { name: "Assistent" });
  });
});

describe("compact shell header with a projection detail", () => {
  restoreViewportWidthAfterEach();

  type Action = NonNullable<ProjectionDetailScreenDefinition["actions"]>[number];
  type WriteAction = Extract<Action, { handler: string }>;
  type Icon = NonNullable<WriteAction["icon"]>;

  const toRentEdit = (id: string, extra: { icon?: Icon; placement?: "menu" } = {}): Action => ({
    kind: "navigate",
    id,
    label: `actions.${id}`,
    screen: "rent-edit",
    ...extra,
  });
  const writeAction = (
    id: string,
    icon: Icon,
    extra: { style?: "danger" | "primary"; confirm?: string; label?: string } = {},
  ): WriteAction => ({
    kind: "writeHandler",
    id,
    label: `actions.${id}`,
    handler: `app:write:${id}`,
    icon,
    ...extra,
  });
  const actions = [
    toRentEdit("edit", { icon: "pencil" }),
    toRentEdit("duplicate", { icon: "copy" }),
    writeAction("archive", "trash", { style: "danger" }),
  ];
  const detailScreen: ProjectionDetailScreenDefinition = {
    id: "session-detail",
    type: "projectionDetail",
    query: "sessions:query:user-session:detail",
    idParam: "id",
    header: { title: "userId" },
    layout: { sections: [{ title: "Session", fields: ["userId"] }] },
    fieldLabels: { userId: "sessions.detail.field.userId" },
    actions,
  };

  function renderDetail(
    overrides: Partial<ProjectionDetailScreenDefinition> = {},
    data: Record<string, unknown> = { userId: "user-42" },
  ): void {
    const schema: FeatureSchema = {
      featureName: "sessions",
      entities: {},
      screens: [{ ...detailScreen, ...overrides }],
    };
    const dispatcher = createMockDispatcher({ query: async () => ({ isSuccess: true, data }) });
    renderWithSidebar(
      <DispatcherProvider dispatcher={dispatcher}>
        <PageHeaderSlotProvider>
          <ShellHeader schema={{ features: [schema] }} />
          <KumikoScreen schema={schema} qn="sessions:screen:session-detail" entityId="sess-1" />
        </PageHeaderSlotProvider>
      </DispatcherProvider>,
    );
  }

  const awaitDialog = () => waitFor(() => screen.getByRole("dialog"));

  const openDesktopMenu = () =>
    fireEvent.pointerDown(byTestId("kumiko-screen-projection-detail-actions-overflow"), {
      button: 0,
      ctrlKey: false,
      pointerType: "mouse",
    });

  test("primary stays an icon button, others move into the panel, danger confirms", async () => {
    setViewportWidth(PHONE);
    renderDetail();
    await awaitTestId("render-edit-action-edit");

    const primary = byTestId("render-edit-action-edit");
    expect(primary.getAttribute("aria-label")).toBe("actions.edit");
    expect(primary.getAttribute("title")).toBe("actions.edit");
    expect(primary.textContent).toBe("");
    expect(queryTestId("render-edit-action-duplicate")).toBeNull();
    expect(queryTestId("kumiko-screen-projection-detail-actions-overflow")).toBeNull();

    click("shell-header-overflow-trigger");
    const panel = byTestId("shell-header-overflow");
    within(panel).getByTestId("shell-header-overflow-item-duplicate");

    fireEvent.click(within(panel).getByTestId("shell-header-overflow-item-archive"));
    await awaitDialog();
    expect(panel.hidden).toBe(true);
  });

  test.each([
    ["danger", { style: "danger" as const }],
    ["confirm-gated", { confirm: "actions.terminateConfirm" }],
  ])("a %s primary is no icon button: in the panel, confirms", async (_name, gate) => {
    setViewportWidth(PHONE);
    const terminate = writeAction("edit", "x", { label: "actions.terminate", ...gate });
    renderDetail({ actions: [{ ...terminate, handler: "app:write:terminate" }] });
    await awaitTestId("shell-header-overflow-trigger");

    expect(queryTestId("render-edit-action-edit")).toBeNull();
    click("shell-header-overflow-trigger");
    click("shell-header-overflow-item-edit");
    await awaitDialog();
  });

  test("a confirm-gated primaryAction is a named icon button, edit moves to menu", async () => {
    setViewportWidth(PHONE);
    const confirm = "actions.activateConfirm";
    const activate = writeAction("activate", "check", { style: "primary", confirm });
    renderDetail({ primaryAction: "activate", actions: [...actions, activate] });
    await awaitTestId("render-edit-action-activate");

    const iconButton = screen.getByRole("button", { name: "actions.activate" });
    expect(iconButton).toBe(byTestId("render-edit-action-activate"));
    expect(iconButton.textContent).toBe("");
    expect(iconButton.getAttribute("title")).toBe("actions.activate");
    expect(queryTestId("render-edit-action-edit")).toBeNull();
    click("shell-header-overflow-trigger");
    byTestId("shell-header-overflow-item-edit");
    fireEvent.click(iconButton);
    await awaitDialog();
  });

  test("a danger primaryAction with an icon is a named icon button that confirms", async () => {
    setViewportWidth(PHONE);
    const remove = writeAction("remove", "trash", { style: "danger" });
    renderDetail({ primaryAction: "remove", actions: [...actions, remove] });
    await awaitTestId("render-edit-action-remove");

    const iconButton = screen.getByRole("button", { name: "actions.remove" });
    expect(iconButton).toBe(byTestId("render-edit-action-remove"));
    expect(iconButton.textContent).toBe("");
    expect(iconButton.getAttribute("aria-label")).toBe("actions.remove");
    expect(iconButton.getAttribute("title")).toBe("actions.remove");
    fireEvent.click(iconButton);
    await awaitDialog();
  });

  test("desktop shows the primaryAction as text button and moves edit into the menu", async () => {
    setViewportWidth(DESKTOP);
    renderDetail({ primaryAction: "duplicate" });
    await awaitTestId("render-edit-action-duplicate");
    expect(queryTestId("render-edit-action-edit")).toBeNull();
  });

  describe("status badge", () => {
    const badge = "Aktiv, Änderungen nicht veröffentlicht";

    async function renderStatusDetail(width: number) {
      setViewportWidth(width);
      const header = { title: "userId", status: "statusLabel" };
      renderDetail({ header }, { userId: "user-42", statusLabel: badge });
      const titleBlock = await awaitTestId("kumiko-screen-projection-detail-title-block");
      const shellHeader = within(document.querySelector("header") as HTMLElement);
      return { titleBlock, shellHeader };
    }

    test("on a phone the badge sits in the body title block, not the shell header", async () => {
      const { titleBlock, shellHeader } = await renderStatusDetail(PHONE);
      within(titleBlock).getByText(badge);
      expect(shellHeader.queryByText(badge)).toBeNull();
    });

    test("on desktop the title block carries the chip and the only h1", async () => {
      const { titleBlock, shellHeader } = await renderStatusDetail(DESKTOP);
      within(titleBlock).getByText(badge);
      expect(shellHeader.queryByText(badge)).toBeNull();
      expect(shellHeader.queryByRole("heading", { level: 1 })).toBeNull();
      expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    });
  });

  test("desktop keeps the primary as a text button and the existing overflow menu", async () => {
    setViewportWidth(DESKTOP);
    renderDetail();
    await awaitTestId("render-edit-action-edit");
    expect(byTestId("render-edit-action-edit").textContent).toBe("actions.edit");
    byTestId("kumiko-screen-projection-detail-actions-overflow");
    expect(queryTestId("shell-header-overflow-trigger")).toBeNull();
  });

  test("desktop keeps inlineActions as text buttons, the rest goes into the menu", async () => {
    setViewportWidth(DESKTOP);
    renderDetail({ inlineActions: ["duplicate"] });
    await awaitTestId("render-edit-action-edit");

    expect(byTestId("render-edit-action-duplicate").textContent).toBe("actions.duplicate");
    openDesktopMenu();
    byTestId("kumiko-screen-projection-detail-actions-overflow-item-archive");
    expect(
      queryTestId("kumiko-screen-projection-detail-actions-overflow-item-duplicate"),
    ).toBeNull();
  });

  test("desktop puts a placement menu action into the menu although two buttons fit", async () => {
    setViewportWidth(DESKTOP);
    renderDetail({
      actions: [toRentEdit("edit"), toRentEdit("duplicate", { placement: "menu" })],
    });
    await awaitTestId("render-edit-action-edit");

    expect(queryTestId("render-edit-action-duplicate")).toBeNull();
    openDesktopMenu();
    byTestId("kumiko-screen-projection-detail-actions-overflow-item-duplicate");
  });

  test("desktop draws a destructive action as its own button when listed inline", async () => {
    setViewportWidth(DESKTOP);
    renderDetail({ inlineActions: ["duplicate", "archive"] });
    await awaitTestId("render-edit-action-edit");

    byTestId("render-edit-action-duplicate");
    byTestId("render-edit-action-archive");
  });
});

function Screen({ renders }: { readonly renders: number }): ReactNode {
  const { PageHeader } = usePrimitives();
  // Fresh array identity on every render, like a screen building items inline.
  const items: readonly ActionMenuItemSpec[] = [
    { id: `item-${renders}`, label: "Item", onSelect: () => {} },
  ];
  return PageHeader !== undefined ? <PageHeader overflowItems={items} /> : null;
}

function Harness(): ReactNode {
  const [renders, setRenders] = useState(0);
  return (
    <>
      <button type="button" data-testid="rerender" onClick={() => setRenders((n) => n + 1)} />
      <Screen renders={renders} />
    </>
  );
}

const inShell = (content?: ReactNode) => (
  <PageHeaderSlotProvider>
    <ShellHeader schema={emptySchema} />
    {content}
  </PageHeaderSlotProvider>
);

describe("PageHeader overflowItems", () => {
  restoreViewportWidthAfterEach();

  test("re-rendering with a new items array each time settles without an update loop", () => {
    setViewportWidth(PHONE);
    renderWithSidebar(inShell(<Harness />));
    for (let i = 0; i < 5; i++) {
      act(() => {
        click("rerender");
      });
    }
    byTestId("shell-header-overflow-item-item-5");
  });

  test("items disappear from the panel when the screen unmounts", () => {
    setViewportWidth(PHONE);
    const { rerender } = renderWithSidebar(inShell(<Screen renders={0} />));
    byTestId("shell-header-overflow-item-item-0");
    rerender(inShell());
    expect(queryTestId("shell-header-overflow-trigger")).toBeNull();
  });
});
