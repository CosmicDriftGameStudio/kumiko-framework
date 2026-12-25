// Phone-width shell header: the primary page action is an icon-only button, everything else
// (secondary page actions, app headerActions) sits in ONE overflow panel. Desktop stays inline.

import { describe, expect, mock, test } from "bun:test";
import type { ProjectionDetailScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import { type ReactNode, useEffect } from "react";
import { RenderList, usePrimitives } from "../../index.ts";
import { PageHeaderSlotProvider } from "../layout/page-header-slot.tsx";
import { ShellHeader } from "../layout/shell-header.tsx";
import { press, taskList } from "./_kumiko-screen-helpers.tsx";
import {
  fireEvent,
  inShell,
  mountScreen,
  renderWithSidebar,
  restoreViewportWidthAfterEach,
  screen,
  setViewportWidth,
  taskEntity,
  within,
} from "./test-utils.tsx";

const PHONE = 500;
const DESKTOP = 1024;

const panel = () => screen.getByTestId("shell-header-overflow");
const trigger = () => screen.getByTestId("shell-header-overflow-trigger");
const noTrigger = () => screen.queryByTestId("shell-header-overflow-trigger") === null;

/** An icon-only button still says its name to screen readers and on hover. */
const iconButton = (testId: string) => {
  const button = screen.getByTestId(testId);
  return {
    text: button.textContent,
    label: button.getAttribute("aria-label"),
    title: button.getAttribute("title"),
  };
};
const iconOnly = (label: string) => ({ text: "", label, title: label });

function ShellWith({ actions, children }: { actions?: ReactNode; children?: ReactNode }) {
  return (
    <PageHeaderSlotProvider>
      <ShellHeader schema={{ features: [] }} headerActions={actions} />
      {children}
    </PageHeaderSlotProvider>
  );
}

function AppAssistant({ onShortcut }: { readonly onShortcut: () => void }): ReactNode {
  useEffect(() => {
    window.addEventListener("keydown", onShortcut);
    return () => window.removeEventListener("keydown", onShortcut);
  }, [onShortcut]);
  return (
    <button type="button" onClick={onShortcut}>
      Assistent
    </button>
  );
}

describe("compact shell header with a list", () => {
  restoreViewportWidthAfterEach();

  function mountList(width: number) {
    setViewportWidth(width);
    const onCreate = mock();
    const onApp = mock();
    renderWithSidebar(
      <ShellWith actions={<AppAssistant onShortcut={onApp} />}>
        <RenderList
          screen={taskList()}
          entity={taskEntity}
          rows={[{ id: "1", title: "Foo" }]}
          featureName="tasks"
          onCreate={onCreate}
          translate={(key) => `T(${key})`}
        />
      </ShellWith>,
    );
    return { onCreate, onApp };
  }

  test("create is a named, titled icon button that fires; app actions wait in the panel", async () => {
    const { onCreate, onApp } = mountList(PHONE);
    const label = screen.getByTestId("render-list-create").getAttribute("aria-label") ?? "";
    expect(label).toStartWith("T(");
    expect(iconButton("render-list-create")).toEqual(iconOnly(label));
    await press("render-list-create");
    expect(onCreate).toHaveBeenCalledTimes(1);

    expect(panel().hidden).toBe(true);
    // Stays mounted while closed so app-registered effects (shortcuts) keep running.
    within(panel()).getByText("Assistent");
    expect(screen.queryByRole("button", { name: "Assistent" })).toBeNull();
    fireEvent.keyDown(window, { key: "k" });
    expect(onApp).toHaveBeenCalledTimes(1);

    expect(trigger().getAttribute("aria-label")).toBe("Page actions");
    expect(trigger().getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(trigger());
    expect(trigger().getAttribute("aria-expanded")).toBe("true");
    expect(trigger().getAttribute("aria-controls")).toBe(panel().id);
    fireEvent.click(screen.getByRole("button", { name: "Assistent" }));
    expect(onApp).toHaveBeenCalledTimes(2);
    expect(panel().hidden).toBe(true);
  });

  test("Escape closes the panel and refocuses the trigger; an outside press closes it too", () => {
    mountList(PHONE);
    fireEvent.click(trigger());
    expect(panel().hidden).toBe(false);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(panel().hidden).toBe(true);
    expect(document.activeElement).toBe(trigger());

    fireEvent.click(trigger());
    expect(panel().hidden).toBe(false);
    fireEvent.pointerDown(document.body);
    expect(panel().hidden).toBe(true);
  });

  test("desktop keeps the text button and inline app actions, no overflow trigger", () => {
    mountList(DESKTOP);
    const create = screen.getByTestId("render-list-create");
    expect(create.textContent).toContain("T(");
    expect(create.getAttribute("aria-label")).toBeNull();
    expect(noTrigger()).toBe(true);
    screen.getByRole("button", { name: "Assistent" });
  });
});

type Action = NonNullable<ProjectionDetailScreenDefinition["actions"]>[number];
type WriteAction = Extract<Action, { handler: string }>;

const toEdit = (id: string, extra: Pick<Action, "icon" | "placement"> = {}): Action => ({
  kind: "navigate",
  id,
  label: `actions.${id}`,
  screen: "rent-edit",
  ...extra,
});
const write = (id: string, extra: Partial<WriteAction>): WriteAction => ({
  kind: "writeHandler",
  id,
  label: `actions.${id}`,
  handler: `app:write:${id}`,
  ...extra,
});
const actions = [
  toEdit("edit", { icon: "pencil" }),
  toEdit("duplicate", { icon: "copy" }),
  write("archive", { icon: "trash", style: "danger" }),
];

const titleBlockId = "kumiko-screen-projection-detail-title-block";

async function openDetail(
  width: number,
  extra: Partial<ProjectionDetailScreenDefinition> = {},
  data: object = { userId: "user-42" },
) {
  setViewportWidth(width);
  const detail: ProjectionDetailScreenDefinition = {
    id: "session-detail",
    type: "projectionDetail",
    query: "sessions:query:user-session:detail",
    idParam: "id",
    header: { title: "userId" },
    layout: { sections: [{ title: "Session", fields: ["userId"] }] },
    fieldLabels: { userId: "sessions.detail.field.userId" },
    actions,
    ...extra,
  };
  mountScreen(detail, { ...inShell, entityId: "sess-1", data, appFeatures: [] });
  await screen.findByTestId(titleBlockId);
}

/** Page actions drawn as buttons of their own, by id. */
const ownButtons = () =>
  screen
    .queryAllByTestId(/^render-edit-action-/)
    .map((button) => button.getAttribute("data-testid")?.replace("render-edit-action-", ""));

describe("compact shell header with a projection detail on a phone", () => {
  restoreViewportWidthAfterEach();

  const panelItems = () => {
    fireEvent.click(trigger());
    return within(panel())
      .getAllByTestId(/^shell-header-overflow-item-/)
      .map((item) => item.getAttribute("data-testid")?.replace("shell-header-overflow-item-", ""));
  };

  test("primary stays an icon button, others move into the panel, danger confirms", async () => {
    await openDetail(PHONE);
    expect(ownButtons()).toStrictEqual(["edit"]);
    expect(iconButton("render-edit-action-edit")).toEqual(iconOnly("actions.edit"));
    expect(screen.queryByTestId("kumiko-screen-projection-detail-actions-overflow")).toBeNull();
    expect(panelItems()).toStrictEqual(["duplicate", "archive"]);

    fireEvent.click(screen.getByTestId("shell-header-overflow-item-archive"));
    await screen.findByRole("dialog");
    expect(panel().hidden).toBe(true);
  });

  test.each<[string, Partial<WriteAction>]>([
    ["danger", { style: "danger" }],
    ["confirm-gated", { confirm: "actions.terminateConfirm" }],
  ])("a %s primary is no icon button: in the panel, confirms", async (_name, gate) => {
    await openDetail(PHONE, { actions: [write("edit", { icon: "x", ...gate })] });
    expect(ownButtons()).toStrictEqual([]);
    expect(panelItems()).toStrictEqual(["edit"]);
    fireEvent.click(screen.getByTestId("shell-header-overflow-item-edit"));
    expect(await screen.findAllByRole("dialog")).toHaveLength(1);
  });

  // The primary one stands at the bottom with its label, a danger one stays an icon in the bar.
  test.each<[string, Partial<WriteAction>, string]>([
    [
      "confirm-gated",
      { icon: "check", style: "primary", confirm: "actions.sure" },
      "actions.chosen",
    ],
    ["danger", { icon: "trash", style: "danger" }, ""],
  ])("a %s primaryAction is one named button that confirms", async (_name, gate, text) => {
    const chosen = write("chosen", gate);
    await openDetail(PHONE, { primaryAction: "chosen", actions: [...actions, chosen] });
    expect(ownButtons()).toStrictEqual(["chosen"]);
    expect(iconButton("render-edit-action-chosen").text).toBe(text);
    expect(panelItems()).toStrictEqual(["edit", "duplicate", "archive"]);
    fireEvent.click(screen.getByRole("button", { name: "actions.chosen" }));
    expect(await screen.findAllByRole("dialog")).toHaveLength(1);
  });
});

describe("shell header with a projection detail on desktop", () => {
  restoreViewportWidthAfterEach();

  const menuActions = [toEdit("edit"), toEdit("duplicate", { placement: "menu" })];
  const menuItem = "kumiko-screen-projection-detail-actions-overflow-item-";

  test.each<[string, Partial<ProjectionDetailScreenDefinition>, string[], string[]]>([
    ["primary as button, rest in the menu", {}, ["edit"], ["duplicate", "archive"]],
    ["the primaryAction", { primaryAction: "duplicate" }, ["duplicate"], ["edit", "archive"]],
    ["inlineActions", { inlineActions: ["duplicate"] }, ["duplicate", "edit"], ["archive"]],
    ["placement menu though two fit", { actions: menuActions }, ["edit"], ["duplicate"]],
  ])("%s", async (_name, extra, buttons, items) => {
    await openDetail(DESKTOP, extra);
    expect(ownButtons().sort()).toEqual(buttons);
    const texts = buttons.map((id) => screen.getByTestId(`render-edit-action-${id}`).textContent);
    expect(texts).toEqual(buttons.map((id) => `actions.${id}`));
    expect(noTrigger()).toBe(true);

    await press("kumiko-screen-projection-detail-actions-overflow");
    const shown = screen.getAllByTestId(new RegExp(`^${menuItem}`));
    expect(shown.map((item) => item.getAttribute("data-testid"))).toEqual(
      items.map((id) => `${menuItem}${id}`),
    );
  });

  test("a destructive action is its own button when listed inline", async () => {
    await openDetail(DESKTOP, { inlineActions: ["duplicate", "archive"] });
    expect(ownButtons().sort()).toStrictEqual(["archive", "duplicate", "edit"]);
  });
});

describe("status badge of a projection detail", () => {
  restoreViewportWidthAfterEach();

  const badge = "Aktiv, Änderungen nicht veröffentlicht";
  const openWithBadge = (width: number) =>
    openDetail(
      width,
      { header: { title: "userId", status: "statusLabel" } },
      { userId: "user-42", statusLabel: badge },
    );

  test.each([
    ["phone", PHONE],
    ["desktop", DESKTOP],
  ])("on a %s it sits in the body title block, not the shell header", async (_name, width) => {
    await openWithBadge(width);
    within(screen.getByTestId(titleBlockId)).getByText(badge);
    expect(document.querySelector("header")?.textContent).not.toContain(badge);
  });

  test("on desktop the title block has the only h1", async () => {
    await openWithBadge(DESKTOP);
    const headings = screen.getAllByRole("heading", { level: 1 });
    expect(headings).toHaveLength(1);
    expect(headings[0]?.closest("header")).toBeNull();
  });
});

function Screen({ item }: { readonly item: string }): ReactNode {
  const { PageHeader } = usePrimitives();
  // Fresh array identity on every render, like a screen building items inline.
  return <PageHeader overflowItems={[{ id: item, label: "Item", onSelect: () => {} }]} />;
}

describe("PageHeader overflowItems", () => {
  restoreViewportWidthAfterEach();

  test("a new items array on each render settles; unmounting the screen removes the items", () => {
    setViewportWidth(PHONE);
    const inHeader = (item?: string) => (
      <ShellWith>{item !== undefined && <Screen item={item} />}</ShellWith>
    );
    const { rerender } = renderWithSidebar(inHeader("item-0"));
    for (const item of ["item-1", "item-2", "item-3", "item-4", "item-5"]) {
      rerender(inHeader(item));
      expect(screen.queryByTestId(`shell-header-overflow-item-${item}`)).not.toBeNull();
    }
    rerender(inHeader());
    expect(noTrigger()).toBe(true);
  });
});
