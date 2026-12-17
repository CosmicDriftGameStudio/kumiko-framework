// A linked record renamed by someone else shows its new name without a reload.

import { describe, expect, test } from "bun:test";
import { useReferenceLookup } from "../../hooks/use-reference-lookup.ts";
import type { LiveEvent, LiveEventSubscriber } from "../../index.ts";
import { DispatcherProvider, LiveEventsProvider } from "../../index.ts";
import { act, createMockDispatcher, render, waitFor } from "./test-utils.tsx";

const CONTACT_ID = "11111111-1111-4111-8111-111111111111";

function NameProbe(): React.ReactNode {
  const { map } = useReferenceLookup("crm", "contact", "name", [CONTACT_ID]);
  return <span data-testid="name">{map.get(CONTACT_ID) ?? ""}</span>;
}

describe("useReferenceLookup live", () => {
  test("a renamed linked record shows its new name", async () => {
    let name = "Old Name";
    const listeners: ((event: LiveEvent) => void)[] = [];
    const subscribe: LiveEventSubscriber = (entity, listener) => {
      if (entity === "contact") listeners.push(listener);
      return () => {};
    };
    const dispatcher = createMockDispatcher({
      query: () => ({
        isSuccess: true,
        data: { rows: [{ id: CONTACT_ID, name }], nextCursor: null },
      }),
    });
    const view = render(
      <LiveEventsProvider value={subscribe}>
        <DispatcherProvider dispatcher={dispatcher}>
          <NameProbe />
        </DispatcherProvider>
      </LiveEventsProvider>,
    );
    await waitFor(() => expect(view.getByTestId("name").textContent).toBe("Old Name"));

    name = "New Name";
    act(() => {
      for (const listener of listeners) {
        listener({
          type: "contact",
          data: {
            aggregateType: "contact",
            eventType: "contact.updated",
            createdAt: "2026-08-21T12:30:00.000Z",
          },
        });
      }
    });

    await waitFor(() => expect(view.getByTestId("name").textContent).toBe("New Name"));
  });
});
