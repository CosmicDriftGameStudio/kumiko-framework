// A read-only history shown through preview.list (status select column) draws as native rows with the translated status label.

import { afterEach, describe, expect, test } from "bun:test";
import type { ActionFormPreview } from "@cosmicdrift/kumiko-framework/ui-types";
import { waitFor } from "@testing-library/react";
import { ActionFormPreviewPanel } from "../../app/action-form-preview.tsx";
import { DispatcherProvider } from "../../context/dispatcher-context.tsx";
import { PrimitivesProvider } from "../../primitives.tsx";
import { cleanup, createMockDispatcher, render, screen } from "../../web/__tests__/test-utils.tsx";
import { mockSafeAreaContext } from "../test-setup/safe-area-mock.ts";

mockSafeAreaContext();
await import("../test-setup/react-native-web-alias.ts");
const { createNativePrimitives } = await import("../primitives.tsx");

afterEach(cleanup);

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
        options: [{ value: "investigating", label: "k.investigating", tone: "warn" }],
      },
      { field: "body", label: "k.body", multiline: true },
    ],
  },
};

describe("native preview list with a select column", () => {
  test("shows the translated status label and the text, not the raw value", async () => {
    const dispatcher = createMockDispatcher({
      query: async () => ({
        isSuccess: true,
        data: { items: [{ statusAtUpdate: "investigating", body: "We are looking into it" }] },
      }),
    });
    render(
      <PrimitivesProvider value={createNativePrimitives()}>
        <DispatcherProvider dispatcher={dispatcher}>
          <ActionFormPreviewPanel
            preview={PREVIEW}
            fields={{}}
            values={{}}
            translate={(key) => `T(${key})`}
            locale="de-DE"
          />
        </DispatcherProvider>
      </PrimitivesProvider>,
    );
    await waitFor(() => screen.getByText(/We are looking into it/));
    screen.getByText(/T\(k\.investigating\)/);
    expect(screen.queryByText(/^investigating/)).toBeNull();
  });
});
