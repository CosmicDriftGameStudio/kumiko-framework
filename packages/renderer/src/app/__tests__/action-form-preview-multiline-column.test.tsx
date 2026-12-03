// A preview list column with `multiline` wraps free text and keeps line breaks; without it the cell truncates.

import { describe, expect, test } from "bun:test";
import type { ActionFormPreview } from "@cosmicdrift/kumiko-framework/ui-types";
import { waitFor } from "@testing-library/react";
import { DispatcherProvider } from "../../context/dispatcher-context.tsx";
import { createMockDispatcher, render } from "../../web/__tests__/test-utils.tsx";
import { ActionFormPreviewPanel } from "../action-form-preview.tsx";

function previewWith(multiline: boolean): ActionFormPreview {
  return {
    query: "shop:query:draft",
    list: {
      field: "rows",
      columns: [
        { field: "title", label: "k.title" },
        { field: "note", label: "k.note", ...(multiline && { multiline: true as const }) },
      ],
    },
  };
}

async function renderNoteCell(multiline: boolean): Promise<HTMLElement | null> {
  const dispatcher = createMockDispatcher({
    query: async () => ({
      isSuccess: true,
      data: { rows: [{ title: "Row one", note: "a\nb" }] },
    }),
  });
  const { container } = render(
    <DispatcherProvider dispatcher={dispatcher}>
      <ActionFormPreviewPanel
        preview={previewWith(multiline)}
        fields={{}}
        values={{}}
        translate={(key) => key}
        locale="de-DE"
      />
    </DispatcherProvider>,
  );
  await waitFor(() => expect(container.textContent).toContain("Row one"));
  return (
    Array.from(container.querySelectorAll<HTMLElement>("td")).find(
      (cell) => cell.textContent === "a\nb",
    ) ?? null
  );
}

describe("ActionFormPreviewPanel multiline column", () => {
  test("a multiline column keeps the line break and wraps", async () => {
    const cell = await renderNoteCell(true);
    expect(cell).not.toBeNull();
    expect(cell?.className).toContain("whitespace-pre-line");
    expect(cell?.className).not.toContain("truncate");
  });

  test("without multiline the cell truncates", async () => {
    const cell = await renderNoteCell(false);
    expect(cell).not.toBeNull();
    expect(cell?.className).toContain("truncate");
    expect(cell?.className).not.toContain("whitespace-pre-line");
  });
});
