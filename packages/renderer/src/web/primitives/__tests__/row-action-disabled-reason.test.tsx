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

afterEach(cleanup);

function renderTable(rowAction: DataTableRowAction): void {
  render(
    <LocaleProvider
      resolver={createStaticLocaleResolver({ locale: "en" })}
      fallbackBundles={[kumikoDefaultTranslations]}
    >
      <DataTable columns={columns} rows={rows} testId="t" rowActions={[rowAction]} />
    </LocaleProvider>,
  );
}

describe("row action disabledReason", () => {
  test("a disabled action explains itself as tooltip and accessible description", () => {
    renderTable({
      id: "archive",
      label: "Archive",
      onTrigger: () => {},
      isDisabled: () => true,
      disabledReason: "Still has open invoices",
    });

    const button = screen.getByTestId("row-r1-action-archive");
    expect(button.hasAttribute("disabled")).toBe(true);
    expect(button.closest("[title]")?.getAttribute("title")).toBe("Still has open invoices");
    const describedBy = button.getAttribute("aria-describedby");
    expect(describedBy).not.toBeNull();
    expect(document.getElementById(describedBy ?? "")?.textContent).toBe("Still has open invoices");
  });

  test("an enabled action shows no reason", () => {
    renderTable({
      id: "archive",
      label: "Archive",
      onTrigger: () => {},
      isDisabled: () => false,
      disabledReason: "Still has open invoices",
    });

    const button = screen.getByTestId("row-r1-action-archive");
    expect(button.hasAttribute("aria-describedby")).toBe(false);
    expect(button.closest("[title]")).toBeNull();
  });
});

describe("row action menu disabledReason", () => {
  async function openMenu(actions: readonly DataTableRowAction[]): Promise<void> {
    render(
      <LocaleProvider
        resolver={createStaticLocaleResolver({ locale: "en" })}
        fallbackBundles={[kumikoDefaultTranslations]}
      >
        <DataTable columns={columns} rows={rows} testId="t" rowActions={actions} />
      </LocaleProvider>,
    );
    await userEvent.setup().click(screen.getByTestId("row-r1-actions-menu"));
  }

  test("a disabled menu entry keeps its reason out of the dimmed label", async () => {
    await openMenu([
      { id: "edit", label: "Edit", onTrigger: () => {} },
      {
        id: "archive",
        label: "Archive",
        onTrigger: () => {},
        isDisabled: () => true,
        disabledReason: "Still has open invoices",
      },
    ]);

    const item = await screen.findByTestId("row-r1-action-archive");
    expect(item.className).toContain("flex-col");
    expect(item.className).toContain("data-[disabled]:opacity-100");
    expect(item.hasAttribute("title")).toBe(false);
    const reason = screen.getByText("Still has open invoices");
    expect(reason.closest(".opacity-50")).toBeNull();
    expect(screen.getByText("Archive").className).toContain("opacity-50");
  });

  test("an action icon renders in the label line with and without a reason", async () => {
    await openMenu([
      { id: "edit", label: "Edit", onTrigger: () => {} },
      { id: "duplicate", label: "Duplicate", icon: "copy", onTrigger: () => {} },
      {
        id: "archive",
        label: "Archive",
        icon: "archive",
        onTrigger: () => {},
        isDisabled: () => true,
        disabledReason: "Still has open invoices",
      },
    ]);

    const plain = await screen.findByTestId("row-r1-action-duplicate");
    expect(plain.getAttribute("role")).toBe("menuitem");
    expect(plain.querySelector("svg")).not.toBeNull();
    const dimmedLabel = screen.getByText("Archive");
    expect(dimmedLabel.className).toContain("opacity-50");
    expect(dimmedLabel.querySelector("svg")).not.toBeNull();
  });

  test("a menu entry without a reason keeps the plain markup", async () => {
    await openMenu([
      { id: "edit", label: "Edit", onTrigger: () => {} },
      { id: "archive", label: "Archive", onTrigger: () => {}, isDisabled: () => true },
    ]);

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
    renderTable({
      id: "delete",
      label: "Delete",
      style: "danger",
      confirm: "Really delete?",
      typeToConfirm: () => "Alpha",
      onTrigger,
    });

    fireEvent.click(screen.getByTestId("row-r1-action-delete"));
    const confirm = await screen.findByTestId("row-r1-action-delete-dialog-confirm");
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
    renderTable({
      id: "delete",
      label: "Delete",
      style: "danger",
      confirm: "Really delete?",
      typeToConfirm: () => "",
      onTrigger,
    });

    fireEvent.click(screen.getByTestId("row-r1-action-delete"));
    const confirm = await screen.findByTestId("row-r1-action-delete-dialog-confirm");
    expect(confirm.hasAttribute("disabled")).toBe(true);
    fireEvent.click(confirm);
    expect(onTrigger).not.toHaveBeenCalled();
  });
});
