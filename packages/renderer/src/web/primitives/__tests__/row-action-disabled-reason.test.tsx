import { afterEach, describe, expect, mock, test } from "bun:test";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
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
    const input = screen.getByTestId("row-r1-action-delete-dialog-type-to-confirm");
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
