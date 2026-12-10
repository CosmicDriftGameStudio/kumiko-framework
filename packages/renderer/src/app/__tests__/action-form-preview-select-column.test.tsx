// A preview list column of type "select" shows the translated option label instead of the raw value, so a query that returns a status key reads as a status.

import { describe, expect, test } from "bun:test";
import type { ActionFormPreview } from "@cosmicdrift/kumiko-framework/ui-types";
import { waitFor } from "@testing-library/react";
import { DispatcherProvider } from "../../context/dispatcher-context.tsx";
import { createMockDispatcher, render } from "../../web/__tests__/test-utils.tsx";
import { ActionFormPreviewPanel } from "../action-form-preview.tsx";

const PREVIEW: ActionFormPreview = {
  query: "status:query:incident:updates",
  list: {
    field: "items",
    showHeader: false,
    columns: [
      {
        field: "statusAtUpdate",
        label: "k.status",
        type: "select",
        options: [
          { value: "investigating", label: "k.investigating", tone: "warn" },
          { value: "resolved", label: "k.resolved", tone: "ok" },
        ],
      },
      { field: "postedAt", label: "k.postedAt", type: "timestamp" },
      { field: "body", label: "k.body", multiline: true },
    ],
  },
};

describe("ActionFormPreviewPanel select column", () => {
  test("shows the option label instead of the raw value", async () => {
    const dispatcher = createMockDispatcher({
      query: async () => ({
        isSuccess: true,
        data: {
          items: [
            { statusAtUpdate: "investigating", postedAt: "2026-12-01T10:00:00Z", body: "Looking" },
            { statusAtUpdate: "mystery", postedAt: "2026-12-01T11:00:00Z", body: "Fixed it" },
          ],
        },
      }),
    });
    const { container } = render(
      <DispatcherProvider dispatcher={dispatcher}>
        <ActionFormPreviewPanel
          preview={PREVIEW}
          fields={{}}
          values={{}}
          translate={(key) => `T(${key})`}
          locale="de-DE"
        />
      </DispatcherProvider>,
    );
    await waitFor(() => expect(container.textContent).toContain("Looking"));
    expect(container.textContent).toContain("T(k.investigating)");
    expect(container.textContent).toContain("Fixed it");
  });
});
