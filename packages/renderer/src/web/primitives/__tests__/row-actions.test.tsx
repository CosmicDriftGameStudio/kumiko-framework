import { describe, expect, mock, test } from "bun:test";
import type { DataTableRowAction } from "../../../primitives.tsx";
import { mountTable, rowsOf } from "../../__tests__/_table-stage.tsx";
import {
  click,
  fireEvent,
  render,
  restoreViewportWidthAfterEach,
  screen,
  waitFor,
} from "../../__tests__/test-utils.tsx";
import { RowActionsCell } from "../row-actions.tsx";

restoreViewportWidthAfterEach();

const REASON = "Still has open invoices";
const EDIT = { id: "edit", label: "Edit", onTrigger: () => {} };
const ARCHIVE = { id: "archive", label: "Archive", onTrigger: () => {} };
const DELETE = { id: "delete", label: "Delete", onTrigger: () => {} };
const BLOCKED_ARCHIVE = { ...ARCHIVE, isDisabled: () => true, disabledReason: REASON };

function mountActions(...rowActions: DataTableRowAction[]): void {
  mountTable({ rows: rowsOf({ name: "Ada", city: "Wien" }), rowActions });
}

async function openMenu(...actions: DataTableRowAction[]): Promise<void> {
  mountActions(...actions);
  await click(screen.getByTestId("row-r1-actions-menu"));
}

test.each(["adaptive", "inline"] as const)("%s mode keeps the actions on one line", (mode) => {
  const row = { id: "r1", values: {} };
  const { container } = render(
    <RowActionsCell row={row} actions={[EDIT, ARCHIVE, DELETE]} mode={mode} />,
  );
  const wrapper = container.firstElementChild;
  expect(wrapper?.className).toContain("flex-nowrap");
  expect(wrapper?.className).toContain("whitespace-nowrap");
  expect(wrapper?.className).not.toMatch(/(^|\s)flex-wrap(\s|$)/);
});

describe("disabledReason on a button", () => {
  test("a disabled action explains itself as tooltip and accessible description", () => {
    mountActions(BLOCKED_ARCHIVE);
    const button = screen.getByTestId("row-r1-action-archive");
    expect(button.hasAttribute("disabled")).toBe(true);
    expect(button.closest("[title]")?.getAttribute("title")).toBe(REASON);
    const describedBy = button.getAttribute("aria-describedby");
    expect(describedBy).not.toBeNull();
    expect(document.getElementById(describedBy ?? "")?.textContent).toBe(REASON);
  });

  test("an enabled action shows no reason", () => {
    mountActions({ ...BLOCKED_ARCHIVE, isDisabled: () => false });
    const button = screen.getByTestId("row-r1-action-archive");
    expect(button.hasAttribute("aria-describedby")).toBe(false);
    expect(button.closest("[title]")).toBeNull();
  });
});

describe("disabledReason in the menu", () => {
  test("a disabled entry keeps its reason out of the dimmed label", async () => {
    await openMenu(EDIT, BLOCKED_ARCHIVE);
    const item = await screen.findByTestId("row-r1-action-archive");
    expect(item.className).toContain("flex-col");
    expect(item.className).toContain("data-[disabled]:opacity-100");
    expect(item.hasAttribute("title")).toBe(false);
    expect(screen.getByText(REASON).closest(".opacity-50")).toBeNull();
    expect(screen.getByText("Archive").className).toContain("opacity-50");
  });

  test("an action icon renders in the label line with and without a reason", async () => {
    await openMenu(
      EDIT,
      { id: "duplicate", label: "Duplicate", icon: "copy", onTrigger: () => {} },
      { ...BLOCKED_ARCHIVE, icon: "archive" },
    );
    const plain = await screen.findByTestId("row-r1-action-duplicate");
    expect(plain.getAttribute("role")).toBe("menuitem");
    expect(plain.querySelector("svg")).not.toBeNull();
    const dimmedLabel = screen.getByText("Archive");
    expect(dimmedLabel.className).toContain("opacity-50");
    expect(dimmedLabel.querySelector("svg")).not.toBeNull();
  });

  test("a disabled entry without a reason keeps the plain markup", async () => {
    await openMenu(EDIT, { ...ARCHIVE, isDisabled: () => true });
    const item = await screen.findByTestId("row-r1-action-archive");
    expect(item.className).not.toContain("flex-col");
    expect(item.hasAttribute("title")).toBe(false);
    expect(item.textContent).toBe("Archive");
    expect(item.querySelector("span")).toBeNull();
  });
});

describe("typeToConfirm", () => {
  async function openDeleteConfirm(requiredText: string, onTrigger: () => void) {
    mountActions({
      ...DELETE,
      style: "danger",
      confirm: "Really delete?",
      typeToConfirm: () => requiredText,
      onTrigger,
    });
    fireEvent.click(screen.getByTestId("row-r1-action-delete"));
    return screen.findByTestId("row-r1-action-delete-dialog-confirm");
  }

  test("confirming stays locked until the exact text is typed", async () => {
    const onTrigger = mock(() => {});
    const confirm = await openDeleteConfirm("Alpha", onTrigger);
    const input = screen.getByRole("textbox");
    expect(confirm.hasAttribute("disabled")).toBe(true);

    fireEvent.change(input, { target: { value: "alpha" } });
    expect(confirm.hasAttribute("disabled")).toBe(true);

    fireEvent.change(input, { target: { value: "Alpha" } });
    expect(confirm.hasAttribute("disabled")).toBe(false);

    fireEvent.click(confirm);
    await waitFor(() => expect(onTrigger).toHaveBeenCalledTimes(1));
  });

  test("an empty required text keeps confirming locked instead of opening it", async () => {
    const onTrigger = mock(() => {});
    const confirm = await openDeleteConfirm("", onTrigger);
    expect(confirm.hasAttribute("disabled")).toBe(true);
    fireEvent.click(confirm);
    expect(onTrigger).not.toHaveBeenCalled();
  });
});
