import { describe, expect, mock, test } from "bun:test";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { DataTable } from "./_primitives-helpers.tsx";
import { fireEvent, render, screen, waitFor, within } from "./test-utils.tsx";

type TableProps = ComponentProps<typeof DataTable>;
type RowAction = NonNullable<TableProps["rowActions"]>[number];

const cols = [{ field: "name", label: "Name", type: "string", sortable: false }] as const;
const rows = [
  { id: "r1", values: { id: "r1", name: "Alpha" } },
  { id: "r2", values: { id: "r2", name: "Beta" } },
];

const action = (id: string, label: string, extra: Partial<RowAction> = {}): RowAction => ({
  id,
  label,
  onTrigger: mock(),
  ...extra,
});

const edit = (extra: Partial<RowAction> = {}) => action("edit", "Edit", extra);
const open = (extra: Partial<RowAction> = {}) =>
  action("open", "Open", { rowClick: true, ...extra });
const cancelSub = action("cancel-sub", "Mark Subscription as Cancelled", {
  style: "danger",
  confirmLabel: "Cancel Subscription",
  confirm: "This is permanent.",
});
const removeByName = action("remove", "Remove", {
  style: "danger",
  confirm: (row) => `Remove ${String(row.values["name"])}?`,
});
const threeActions = [action("a", "A"), action("b", "B"), action("c", "C")];
const archiveDuplicate = [action("a", "Archive"), action("b", "Duplicate")];

const renderTable = (rowActions?: readonly RowAction[], props: Partial<TableProps> = {}) =>
  render(<DataTable columns={cols} rows={rows} testId="dt" rowActions={rowActions} {...props} />);

const byTestId = (testId: string) => screen.getByTestId(testId);
const queryTestId = (testId: string) => screen.queryByTestId(testId);
const button = (testId: string) => byTestId(testId) as HTMLButtonElement;
const firstCell = () => within(byTestId("cell-r1-name"));

/** Which of the expected `row-r1-*` elements are in the DOM. */
const inRow = (expected: Record<string, boolean>) =>
  Object.fromEntries(
    Object.keys(expected).map((part) => [part, queryTestId(`row-r1-${part}`) !== null]),
  );

async function openMenu(user = userEvent.setup()) {
  await user.click(byTestId("row-r1-actions-menu"));
  return user;
}

function expectConfirmLabel(): void {
  const dialog = byTestId("row-r1-action-cancel-sub-dialog");
  // The confirm button carries confirmLabel, not the full label.
  const confirmButton = dialog.querySelector('[data-testid$="confirm"]');
  expect(confirmButton?.textContent).toContain("Cancel Subscription");
  expect(confirmButton?.textContent).not.toContain("Mark Subscription");
}

describe("DataTable", () => {
  // RowActions: pins the inline-vs-kebab decision, the confirm dialog
  // on style=danger, per-row visibility filter and onTrigger wiring.
  describe("RowActions", () => {
    test("without rowActions: no actions column in the header", () => {
      renderTable();
      expect(queryTestId("column-actions")).toBeNull();
      expect(queryTestId("cell-r1-actions")).toBeNull();
    });

    test("with rowActions: actions column is rendered", () => {
      renderTable([edit()]);
      expect(queryTestId("column-actions")).not.toBeNull();
      expect(queryTestId("cell-r1-actions")).not.toBeNull();
    });

    // The primary action is "edit", else the first visible one. Radix portal content of the
    // kebab is only in the DOM after its trigger is clicked.
    test.each<[string, RowAction[], Partial<TableProps>, Record<string, boolean>]>([
      [
        "2 actions without onRowClick: primary inline, the other in the kebab",
        [edit(), action("delete", "Delete", { style: "danger" })],
        {},
        { "action-edit": true, "action-delete": false, "actions-menu": true },
      ],
      [
        "single action without onRowClick: link button, no kebab",
        [edit()],
        {},
        { "action-edit": true, "actions-menu": false },
      ],
      [
        "inline mode + onRowClick: the rowClick action remains a button",
        [open()],
        { onRowClick: mock(), rowActionMode: "inline" },
        { "action-open": true },
      ],
      [
        "rowClick action without onRowClick remains visible (link button)",
        [open()],
        {},
        { "action-open": true },
      ],
      [
        ">2 actions: primary action inline, remainder in the kebab",
        threeActions,
        {},
        { "action-a": true, "actions-menu": true, "action-b": false, "action-c": false },
      ],
      [
        "inline mode: always inline buttons, no kebab even with >2",
        threeActions,
        { rowActionMode: "inline" },
        { "actions-menu": false, "action-a": true, "action-b": true, "action-c": true },
      ],
    ])("%s", (_name, rowActions, props, expected) => {
      renderTable(rowActions, props);
      expect(inRow(expected)).toEqual(expected);
    });

    test("with onRowClick: first cell takes focus and Enter, actions only in kebab", async () => {
      const user = userEvent.setup();
      const onRowClick = mock();
      const onTrigger = mock();
      renderTable([edit({ onTrigger })], { onRowClick });
      expect(queryTestId("row-r1-action-edit")).toBeNull();
      const firstCellButton = firstCell().getByRole("button");
      firstCellButton.focus();
      expect(document.activeElement).toBe(firstCellButton);
      fireEvent.keyDown(firstCellButton, { key: "Enter" });
      expect(onRowClick).toHaveBeenCalledTimes(1);
      await openMenu(user);
      await user.click(await screen.findByTestId("row-r1-action-edit"));
      expect(onTrigger).toHaveBeenCalledTimes(1);
    });

    test("only a rowClick action + onRowClick: no kebab, no column, row click fires", async () => {
      const user = userEvent.setup();
      const onRowClick = mock();
      renderTable([open()], { onRowClick });
      expect(queryTestId("row-r1-actions-menu")).toBeNull();
      expect(queryTestId("column-actions")).toBeNull();
      expect(queryTestId("cell-r1-actions")).toBeNull();
      await user.click(byTestId("row-r1"));
      expect(onRowClick).toHaveBeenCalledTimes(1);
    });

    test("rowClick + other action + onRowClick: kebab holds only the other one", async () => {
      renderTable([open(), action("archive", "Archive")], { onRowClick: mock() });
      await openMenu();
      await screen.findByTestId("row-r1-action-archive");
      expect(queryTestId("row-r1-action-open")).toBeNull();
    });

    // With editable cells there is no keyboard link in the first cell.
    test("rowClick action + onRowClick + onCellChange: it remains in the kebab", async () => {
      const props = { onRowClick: mock(), onCellChange: mock() };
      renderTable([open(), action("archive", "Archive")], props);
      await openMenu();
      await screen.findByTestId("row-r1-action-open");
    });

    test("empty first cell: an sr-only link with the action label opens the row", async () => {
      const user = userEvent.setup();
      const onRowClick = mock();
      renderTable([open()], { onRowClick, rows: [{ id: "r1", values: { id: "r1", name: "" } }] });
      await user.click(firstCell().getByRole("button", { name: "Open" }));
      expect(onRowClick).toHaveBeenCalledTimes(1);
    });

    test("rowClick action hidden by isVisible: row click is inert, no pointer", async () => {
      const user = userEvent.setup();
      const onRowClick = mock();
      renderTable([open({ isVisible: (row) => row.id === "r1" })], { onRowClick });
      expect(byTestId("row-r1").className).toContain("cursor-pointer");
      expect(byTestId("row-r2").className).not.toContain("cursor-pointer");
      await user.click(byTestId("row-r2"));
      expect(onRowClick).not.toHaveBeenCalled();
      await user.click(byTestId("row-r1"));
      expect(onRowClick).toHaveBeenCalledTimes(1);
      expect(onRowClick.mock.calls[0]?.[0]).toMatchObject({ id: "r1" });
    });

    test("4 actions incl. edit: edit stays a text button, the rest only in the kebab", async () => {
      renderTable([
        action("duplicate", "Duplicate"),
        action("edit", "Bearbeiten"),
        action("archive", "Archive"),
        action("delete", "Delete", { style: "danger" }),
      ]);
      expect(byTestId("row-r1-action-edit").textContent).toBe("Bearbeiten");
      const rest = { "action-duplicate": false, "action-archive": false, "action-delete": false };
      expect(inRow(rest)).toEqual(rest);
      await openMenu();
      const opened = { "action-duplicate": true, "action-archive": true, "action-delete": true };
      expect(inRow(opened)).toEqual(opened);
    });

    test("inline mode: buttons left-aligned and w-full (aligned across rows)", () => {
      renderTable([edit()], { rowActionMode: "inline" });
      const group = byTestId("row-r1-action-edit").parentElement;
      expect(group?.className).toContain("justify-start");
      expect(group?.className).toContain("w-full");
    });

    test("kebab trigger click opens the dropdown with the non-primary rest", async () => {
      renderTable([...archiveDuplicate, action("c", "Export")]);
      expect(queryTestId("row-r1-action-a")).not.toBeNull();
      await openMenu();
      expect(queryTestId("row-r1-action-b")).not.toBeNull();
      expect(queryTestId("row-r1-action-c")).not.toBeNull();
    });

    test("kebab item without confirm: onTrigger fires directly", async () => {
      const onTrigger = mock();
      const duplicate = action("b", "Duplicate", { onTrigger });
      renderTable([action("a", "Archive"), duplicate, action("c", "Export")]);
      const user = await openMenu();
      await user.click(byTestId("row-r1-action-b"));
      await waitFor(() => expect(onTrigger).toHaveBeenCalledWith(rows[0]));
    });

    test("kebab danger item: the confirm dialog opens instead of a direct trigger", async () => {
      const onTrigger = mock();
      const remove = action("delete", "Delete", { style: "danger", onTrigger });
      renderTable([...archiveDuplicate, remove]);
      const user = await openMenu();
      await user.click(byTestId("row-r1-action-delete"));
      expect(onTrigger).not.toHaveBeenCalled();
      expect(queryTestId("row-r1-action-delete-dialog")).not.toBeNull();
    });

    // Regression (solon e2e/cost-category.spec.ts, fw): unconditional
    // preventDefault() in onSelect blocked Radix' auto-close, so the
    // dropdown stayed in the DOM after the confirm flow (role="menu" +
    // body.style.pointerEvents="none" overlay lock never released), even
    // though the write itself had already succeeded.
    test("after confirm + onTrigger the kebab dropdown is closed (no overlay lock)", async () => {
      const onTrigger = mock();
      const remove = action("delete", "Delete", { style: "danger", onTrigger });
      renderTable([...archiveDuplicate, remove]);
      const user = await openMenu();
      await user.click(byTestId("row-r1-action-delete"));
      await user.click(byTestId("row-r1-action-delete-dialog-confirm"));
      await waitFor(() => expect(onTrigger).toHaveBeenCalledWith(rows[0]));
      await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
      expect(document.body.style.pointerEvents).not.toBe("none");
    });

    test("inline dialog button shows confirmLabel instead of label", async () => {
      const user = userEvent.setup();
      renderTable([cancelSub]);
      await user.click(byTestId("row-r1-action-cancel-sub"));
      expectConfirmLabel();
    });

    test("kebab dialog button shows confirmLabel instead of label", async () => {
      renderTable([...archiveDuplicate, cancelSub]);
      const user = await openMenu();
      await user.click(byTestId("row-r1-action-cancel-sub"));
      expectConfirmLabel();
    });

    test("confirm as a function: the dialog text comes from the clicked row", async () => {
      const user = userEvent.setup();
      renderTable([removeByName]);
      await user.click(byTestId("row-r2-action-remove"));
      expect(byTestId("row-r2-action-remove-dialog").textContent).toContain("Remove Beta?");
    });

    test("kebab path: confirm as a function names the clicked row", async () => {
      renderTable([action("a", "Archive"), removeByName]);
      const user = await openMenu();
      await user.click(await screen.findByText("Remove"));
      expect(byTestId("row-r1-action-remove-dialog").textContent).toContain("Remove Alpha?");
    });

    test("click on an action without confirm calls onTrigger with the row", async () => {
      const user = userEvent.setup();
      const onTrigger = mock();
      renderTable([edit({ onTrigger })]);
      await user.click(byTestId("row-r1-action-edit"));
      expect(onTrigger).toHaveBeenCalledWith(rows[0]);
    });

    test("style=danger forces a confirmation dialog before onTrigger", () => {
      const onTrigger = mock();
      renderTable([action("delete", "Delete", { style: "danger", onTrigger })]);
      fireEvent.click(byTestId("row-r1-action-delete"));
      expect(onTrigger).not.toHaveBeenCalled();
      expect(queryTestId("row-r1-action-delete-dialog")).not.toBeNull();
    });

    test("isVisible=false: the action does not appear in the cell", () => {
      renderTable([action("archive", "Archive", { isVisible: (row) => row.id === "r1" })]);
      expect(queryTestId("row-r1-action-archive")).not.toBeNull();
      expect(queryTestId("row-r2-action-archive")).toBeNull();
    });

    // Otherwise an action click would also navigate to the row's screen.
    test("clicking the action cell does NOT propagate to onRowClick", async () => {
      const user = userEvent.setup();
      const onRowClick = mock();
      const onTrigger = mock();
      renderTable([edit({ onTrigger })], { onRowClick });
      await openMenu(user);
      await user.click(await screen.findByTestId("row-r1-action-edit"));
      expect(onTrigger).toHaveBeenCalledTimes(1);
      expect(onRowClick).not.toHaveBeenCalled();
    });

    // rowActionMode="inline" shows every action as a button; a group of more than two
    // icon-carrying actions collapses to icon-only so it is no wall of text buttons.
    describe("icon-only collapse (mode='inline', >2 actions, all carry an icon)", () => {
      const inline = { rowActionMode: "inline" as const };
      const editIcon = edit({ icon: "pencil" });
      const archiveIcon = action("archive", "Archive", { icon: "archive" });
      const deleteIcon = action("delete", "Delete", { icon: "trash" });

      test("renders icon-only buttons with an accessible name per action", () => {
        renderTable([editIcon, archiveIcon, deleteIcon], inline);
        const name = (id: string) => byTestId(`row-r1-action-${id}`).getAttribute("aria-label");
        expect([name("edit"), name("archive"), name("delete")]).toEqual([
          "Edit",
          "Archive",
          "Delete",
        ]);
        const editButton = byTestId("row-r1-action-edit");
        expect(editButton.textContent).toBe("");
        expect(editButton.querySelector("svg")).not.toBeNull();
        expect(editButton.getAttribute("title")).toBe("Edit");
      });

      test.each<[string, RowAction[], Record<string, string>]>([
        [
          "exactly two icon actions keep the text label (rule needs >2)",
          [editIcon, deleteIcon],
          { edit: "Edit", delete: "Delete" },
        ],
        [
          "a mixed group (one action without icon) keeps every label as text",
          [editIcon, archiveIcon, action("custom", "Custom")],
          { edit: "Edit", archive: "Archive", custom: "Custom" },
        ],
      ])("%s", (_name, rowActions, labels) => {
        renderTable(rowActions, inline);
        const texts = Object.keys(labels).map((id) => [
          id,
          byTestId(`row-r1-action-${id}`).textContent,
        ]);
        expect(Object.fromEntries(texts)).toEqual(labels);
      });
    });
  });
});

describe("DataTable row action isDisabled and outlined icon", () => {
  test("isDisabled disables an inline action only on its rows; it does not trigger", async () => {
    const onTrigger = mock();
    renderTable([action("send", "Send", { onTrigger, isDisabled: (row) => row.id === "r1" })]);
    expect(button("row-r1-action-send").disabled).toBe(true);
    expect(button("row-r2-action-send").disabled).toBe(false);
    await userEvent.setup().click(button("row-r1-action-send"));
    expect(onTrigger).not.toHaveBeenCalled();
  });

  test("a kebab item is disabled where isDisabled holds", async () => {
    renderTable([edit(), action("send", "Send", { isDisabled: () => true })]);
    await openMenu();
    const item = await screen.findByTestId("row-r1-action-send");
    const disabled = item.getAttribute("aria-disabled") === "true" || item.hasAttribute("disabled");
    expect(disabled).toBe(true);
  });

  test("display icon with style secondary is an outlined icon button of the same size", () => {
    const icon: Partial<RowAction> = { icon: "pencil", display: "icon" };
    renderTable([
      action("plain", "Plain", icon),
      action("outlined", "Outlined", { ...icon, style: "secondary" }),
    ]);
    const outlined = byTestId("row-r1-action-outlined");
    expect(outlined.className).toContain("border-border-strong");
    expect(byTestId("row-r1-action-plain").className).not.toContain("border-border-strong");
    expect(outlined.className).toContain("w-8");
    expect(outlined.className).toContain("h-8");
  });
});

describe("DataTable inMenu: false on the rowClick action", () => {
  const oneRow = [{ id: "r1", values: { name: "A" } }];

  test("menu mode puts the rowClick opener in a kebab; inMenu false leaves none", () => {
    const menu = { rows: oneRow, rowActionMode: "menu" as const, onRowClick: () => {} };
    const { unmount } = renderTable([open()], menu);
    expect(queryTestId("row-r1-actions-menu")).not.toBeNull();
    unmount();
    renderTable([open({ inMenu: false })], menu);
    expect(queryTestId("row-r1-actions-menu")).toBeNull();
  });

  test("with onCellChange inMenu false is ignored: the kebab keeps the action", async () => {
    const props = { rows: oneRow, onRowClick: () => {}, onCellChange: mock() };
    renderTable([open({ inMenu: false })], props);
    await openMenu();
    await screen.findByTestId("row-r1-action-open");
  });
});
