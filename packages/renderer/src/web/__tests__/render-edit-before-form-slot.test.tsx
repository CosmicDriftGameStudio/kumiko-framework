import { describe, expect, test } from "bun:test";
import type { ReactNode } from "react";
import { DispatcherProvider, ExtensionSectionsProvider, RenderEdit } from "../../index.ts";
import { makeDispatcher, orderEntity, type TestValues } from "./_render-edit-helpers.tsx";
import { render, screen } from "./test-utils.tsx";

function AppHint(): ReactNode {
  return <p data-testid="before-form-hint">Check the file first</p>;
}

describe("RenderEdit — slots.beforeForm", () => {
  test("the app component renders above the form fields", () => {
    render(
      <DispatcherProvider dispatcher={makeDispatcher()}>
        <ExtensionSectionsProvider value={{ AppHint }}>
          <RenderEdit<TestValues>
            screen={{
              id: "orders:screen:order-edit-before",
              type: "entityEdit",
              entity: "order",
              layout: {
                sections: [{ title: "Basics", columns: 1, fields: [{ field: "title" }] }],
              },
              slots: { beforeForm: { react: { __component: "AppHint" } } },
            }}
            entity={orderEntity}
            featureName="orders"
            initial={{ title: "Acme", count: 0, isUrgent: false }}
            writeCommand="order:update"
            entityId="order-1"
          />
        </ExtensionSectionsProvider>
      </DispatcherProvider>,
    );

    const hint = screen.getByTestId("before-form-hint");
    const field = screen.getByTestId("field-title");
    expect(hint.compareDocumentPosition(field) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});
