import { afterEach, describe, expect, mock, test } from "bun:test";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  createStaticLocaleResolver,
  kumikoDefaultTranslations,
  LocaleProvider,
} from "../../../index.ts";
import type { DataTableRowAction } from "../../../primitives.tsx";
import { defaultPrimitives } from "../index.tsx";

const { DataTable } = defaultPrimitives;

const columns = [{ field: "title", label: "Title", type: "string", sortable: false }] as const;
const rows = [{ id: "r1", values: { title: "Alpha" } }];

const REASON = "Still has open invoices";
const EDIT = { id: "edit", label: "Edit", onTrigger: () => {} };
const ARCHIVE = { id: "archive", label: "Archive", onTrigger: () => {} };
const BLOCKED_ARCHIVE = { ...ARCHIVE, isDisabled: () => true, disabledReason: REASON };

afterEach(cleanup);

function renderTable(...rowActions: DataTableRowAction[]): void {
  render(
    <LocaleProvider
      resolver={createStaticLocaleResolver({ locale: "en" })}
      fallbackBundles={[kumikoDefaultTranslations]}
    >
      <DataTable columns={columns} rows={rows} testId="t" rowActions={rowActions} />
    </LocaleProvider>,
  );
}

async function openMenu(...actions: DataTableRowAction[]): Promise<void> {
  renderTable(...actions);
  await userEvent.setup().click(screen.getByTestId("row-r1-actions-menu"));
}

async function openDeleteConfirm(requiredText: string, onTrigger: () => void) {
  renderTable({
    id: "delete",
    label: "Delete",
    style: "danger",
    confirm: "Really delete?",
    typeToConfirm: () => requiredText,
    onTrigger,
  });
  fireEvent.click(screen.getByTestId("row-r1-action-delete"));
  return screen.findByTestId("row-r1-action-delete-dialog-confirm");
}

describe("row action disabledReason", () => {
  test("a disabled action explains itself as tooltip and accessible description", () => {
    renderTable(BLOCKED_ARCHIVE);

    const button = screen.getByTestId("row-r1-action-archive");
    expect(button.hasAttribute("disabled")).toBe(true);
    expect(button.closest("[title]")?.getAttribute("title")).toBe(REASON);
    const describedBy = button.getAttribute("aria-describedby");
    expect(describedBy).not.toBeNull();
    expect(document.getElementById(describedBy ?? "")?.textContent).toBe(REASON);
  });

  test("an enabled action shows no reason", () => {
    renderTable({ ...BLOCKED_ARCHIVE, isDisabled: () => false });

    const button = screen.getByTestId("row-r1-action-archive");
    expect(button.hasAttribute("aria-describedby")).toBe(false);
    expect(button.closest("[title]")).toBeNull();
  });
});

describe("row action menu disabledReason", () => {
  test("a disabled menu entry keeps its reason out of the dimmed label", async () => {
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

  test("a menu entry without a reason keeps the plain markup", async () => {
    await openMenu(EDIT, { ...ARCHIVE, isDisabled: () => true });

    const item = await screen.findByTestId("row-r1-action-archive");
    expect(item.className).not.toContain("flex-col");
    expect(item.hasAttribute("title")).toBe(false);
    expect(item.textContent).toBe("Archive");
    expect(item.querySelector("span")).toBeNull();
  });
});

describe("row action typeToConfirm", () => {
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
