// Row actions of a DataTable: which ones are buttons and which are in the kebab menu, the
// confirmation of dangerous ones, and how they share the row with onRowClick.
import { describe, expect, mock, test } from "bun:test";
import userEvent from "@testing-library/user-event";
import { absent, byId, mountTable, rowsOf, type TableProps } from "./_table-stage.tsx";
import { click, restoreViewportWidthAfterEach, screen, waitFor, within } from "./test-utils.tsx";

type RowAction = NonNullable<TableProps["rowActions"]>[number];

const action = (id: string, label: string, extra: Partial<RowAction> = {}): RowAction => ({
  id,
  label,
  onTrigger: mock(),
  ...extra,
});
const edit = action("edit", "Edit");
const open = action("open", "Open", { rowClick: true });
const archive = action("archive", "Archive");
const duplicate = action("duplicate", "Duplicate");
const remove = action("delete", "Delete", { style: "danger" });
const onRowClick = () => {};
const inline = { rowActionMode: "inline" } as const;
const firstRow = { id: "r1", values: { name: "Ada", city: "Wien" } };

const showActions = (rowActions: readonly RowAction[], props: Partial<TableProps> = {}) =>
  mountTable({ rowActions, ...props });

async function openMenus(rowId = "r1") {
  for (const kebab of screen.queryAllByTestId(`row-${rowId}-actions-menu`)) await click(kebab);
}
/** Clicks a row's action, wherever it is. */
async function choose(rowId: string, id: string) {
  await openMenus(rowId);
  await click(byId(`row-${rowId}-action-${id}`));
}
const idsOf = (elements: readonly HTMLElement[]) =>
  elements.map((element) => element.dataset["testid"]?.replace(/^row-r1-actions?-/, ""));

restoreViewportWidthAfterEach();

describe("DataTable row actions: button or kebab", () => {
  const openOnly = { onRowClick, rowActionMode: "menu" } as const;
  const editable = { onRowClick, onCellChange: () => {} };
  const openNotInMenu = { ...open, inMenu: false };

  // Outside the menu one action is a button: "edit", else the first.
  test.each<[string, RowAction[], Partial<TableProps>, buttons: string[], items: string[]]>([
    ["no actions, no column", [], {}, [], []],
    ["a single action is a button", [edit], {}, ["edit"], []],
    [
      "the first of several is a button",
      [archive, duplicate],
      {},
      ["archive", "menu"],
      ["duplicate"],
    ],
    [
      "edit is the button wherever it is declared",
      [duplicate, edit, archive, remove],
      {},
      ["edit", "menu"],
      ["duplicate", "archive", "delete"],
    ],
    [
      "inline mode has no kebab",
      [archive, duplicate, edit],
      inline,
      ["archive", "duplicate", "edit"],
      [],
    ],
    ["rowClick without onRowClick is a button", [open], {}, ["open"], []],
    ["rowClick in inline mode is a button", [open], { onRowClick, ...inline }, ["open"], []],
    ["with onRowClick actions are only in the kebab", [edit], { onRowClick }, ["menu"], ["edit"]],
    ["the row click replaces the rowClick action", [open], { onRowClick }, [], []],
    [
      "the kebab holds only the other action",
      [open, archive],
      { onRowClick },
      ["menu"],
      ["archive"],
    ],
    // Editable cells leave no keyboard link in the first cell, so the menu keeps the opener.
    [
      "editable cells keep rowClick in it",
      [open, archive],
      editable,
      ["menu"],
      ["open", "archive"],
    ],
    ["editable cells ignore inMenu=false", [openNotInMenu], editable, ["menu"], ["open"]],
    ["menu mode lists the rowClick action", [open], openOnly, ["menu"], ["open"]],
    ["menu mode without it when inMenu=false", [openNotInMenu], openOnly, [], []],
  ])("%s", async (_name, rowActions, props, buttons, items) => {
    showActions(rowActions, props);
    expect(idsOf(screen.queryAllByTestId(/^row-r1-action/))).toEqual(buttons);
    expect(absent("column-actions")).toBe(buttons.length === 0);
    expect(absent("cell-r1-actions")).toBe(buttons.length === 0);
    await openMenus();
    expect(idsOf(screen.queryAllByRole("menuitem"))).toEqual(items);
  });

  test("isVisible hides an action per row", () => {
    showActions([{ ...archive, isVisible: (row) => row.id === "r1" }]);
    expect(absent("row-r1-action-archive")).toBe(false);
    expect(absent("row-r2-action-archive")).toBe(true);
  });

  test("inline buttons are left-aligned over the full width, so rows line up", () => {
    showActions([edit], inline);
    const group = byId("row-r1-action-edit").parentElement;
    expect(group?.className).toContain("justify-start");
    expect(group?.className).toContain("w-full");
  });

  const pencil = { ...edit, icon: "pencil" } as const;
  const box = { ...archive, icon: "archive" } as const;
  const trash = { ...remove, icon: "trash" } as const;

  test("more than two inline actions that all have an icon show only the icon", () => {
    showActions([pencil, box, trash], inline);
    const buttons = screen.getAllByTestId(/^row-r1-action-/);
    expect(buttons.map((button) => button.getAttribute("aria-label"))).toEqual([
      "Edit",
      "Archive",
      "Delete",
    ]);
    expect(buttons.map((button) => button.getAttribute("title"))).toEqual([
      "Edit",
      "Archive",
      "Delete",
    ]);
    expect(buttons.map((button) => button.textContent)).toEqual(["", "", ""]);
    expect(buttons.map((button) => button.querySelectorAll("svg").length)).toEqual([1, 1, 1]);
  });

  test.each<[string, RowAction[], string[]]>([
    ["two actions", [pencil, trash], ["Edit", "Delete"]],
    ["a group with one icon missing", [pencil, box, duplicate], ["Edit", "Archive", "Duplicate"]],
  ])("%s keep their labels", (_name, rowActions, labels) => {
    showActions(rowActions, inline);
    const buttons = screen.getAllByTestId(/^row-r1-action-/);
    expect(buttons.map((button) => button.textContent)).toEqual(labels);
  });

  test("display=icon with style=secondary is outlined, in the size of the plain one", () => {
    const icon = { icon: "pencil", display: "icon" } as const;
    const outlined = action("outlined", "Outlined", { ...icon, style: "secondary" });
    showActions([action("plain", "Plain", icon), outlined]);
    const { className } = byId("row-r1-action-outlined");
    expect(className).toContain("border-border-strong");
    expect(className).toContain("w-8");
    expect(className).toContain("h-8");
    expect(byId("row-r1-action-plain").className).not.toContain("border-border-strong");
  });
});

describe.each<[string, others: RowAction[]]>([
  ["button", []],
  ["kebab item", [archive, duplicate]],
])("DataTable row action as %s", (_place, others) => {
  test("without confirm it triggers with its row", async () => {
    const onTrigger = mock();
    showActions([...others, action("copy", "Copy", { onTrigger })]);
    await openMenus();
    expect(byId("row-r1-action-copy").textContent).toBe("Copy");
    await click(byId("row-r1-action-copy"));
    await waitFor(() => expect(onTrigger.mock.calls).toEqual([[firstRow]]));
  });

  // A menu that stays open after the dialog locks the page: body keeps pointer-events: none.
  test("style=danger triggers only after its dialog, which leaves no menu open", async () => {
    const onTrigger = mock();
    showActions([...others, { ...remove, onTrigger }]);
    await choose("r1", "delete");
    expect(absent("row-r1-action-delete-dialog")).toBe(false);
    expect(onTrigger).not.toHaveBeenCalled();
    await click(byId("row-r1-action-delete-dialog-confirm"));
    await waitFor(() => expect(onTrigger.mock.calls).toEqual([[firstRow]]));
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(document.body.style.pointerEvents).not.toBe("none");
  });

  test("the dialog takes its text from the row and its button from confirmLabel", async () => {
    const cancel = action("cancel", "Mark Subscription as Cancelled", {
      style: "danger",
      confirmLabel: "Cancel Subscription",
      confirm: (row) => `Cancel ${String(row.values["name"])}?`,
    });
    showActions([...others, cancel]);
    await choose("r2", "cancel");
    expect(byId("row-r2-action-cancel-dialog").textContent).toContain("Cancel Bob?");
    expect(byId("row-r2-action-cancel-dialog-confirm").textContent).toBe("Cancel Subscription");
  });

  test("isDisabled disables it only on its rows", async () => {
    const onTrigger = mock();
    showActions([
      ...others,
      { ...edit, id: "send", onTrigger, isDisabled: (row) => row.id === "r1" },
    ]);
    await openMenus("r1");
    const send = byId("row-r1-action-send");
    expect(send.matches(":disabled, [aria-disabled=true]")).toBe(true);
    await userEvent.setup({ pointerEventsCheck: 0 }).click(send);
    expect(onTrigger).not.toHaveBeenCalled();
    await userEvent.keyboard("{Escape}");
    await choose("r2", "send");
    expect(onTrigger).toHaveBeenCalledTimes(1);
  });
});

describe("DataTable row actions beside onRowClick", () => {
  const firstCell = () => within(byId("cell-r1-name"));

  test("the first cell opens the row by keyboard; an action does not open it too", async () => {
    const calls = { onRowClick: mock(), onTrigger: mock() };
    showActions([{ ...edit, onTrigger: calls.onTrigger }], { onRowClick: calls.onRowClick });
    firstCell().getByRole("button").focus();
    await userEvent.keyboard("{Enter}");
    expect(calls.onRowClick).toHaveBeenCalledTimes(1);
    await choose("r1", "edit");
    expect(calls.onTrigger).toHaveBeenCalledTimes(1);
    expect(calls.onRowClick).toHaveBeenCalledTimes(1);
  });

  test("an empty first cell gets a link named after the rowClick action", async () => {
    const onOpen = mock();
    showActions([open], { onRowClick: onOpen, rows: rowsOf({ name: "" }) });
    await click(firstCell().getByRole("button", { name: "Open" }));
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  test("a row whose rowClick action is hidden does not react to clicks", async () => {
    const onOpen = mock();
    showActions([{ ...open, isVisible: (row) => row.id === "r1" }], { onRowClick: onOpen });
    expect(byId("row-r1").className).toContain("cursor-pointer");
    expect(byId("row-r2").className).not.toContain("cursor-pointer");
    await click(byId("row-r2"));
    expect(onOpen).not.toHaveBeenCalled();
    await click(byId("row-r1"));
    expect(onOpen.mock.calls.map(([row]) => row.id)).toEqual(["r1"]);
  });
});
