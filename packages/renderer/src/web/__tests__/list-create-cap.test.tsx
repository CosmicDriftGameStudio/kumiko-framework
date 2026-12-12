import { describe, expect, test } from "bun:test";
import type { EntityListScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import { DispatcherProvider, KumikoScreen } from "../../index.ts";
import { type LiveEvent, LiveEventsProvider } from "../../sse/live-events.tsx";
import { listScreen, schema } from "./_kumiko-screen-helpers.tsx";
import { act, fireEvent, makeDispatcher, render, screen, waitFor } from "./test-utils.tsx";

const CAPS_USAGE = "cap-overview:query:caps:usage";

function renderCappedList(options: {
  readonly createCap: string | undefined;
  readonly usage: { readonly used: number | null; readonly limit: number | null };
}) {
  const queried: string[] = [];
  const capped: EntityListScreenDefinition = {
    ...listScreen,
    ...(options.createCap !== undefined && { createCap: options.createCap }),
  };
  const dispatcher = makeDispatcher({
    query: async (type: string) => {
      queried.push(type);
      if (type === CAPS_USAGE) {
        return { isSuccess: true, data: { rows: [{ id: "tasks", ...options.usage }] } };
      }
      return { isSuccess: true, data: { rows: [], nextCursor: null } };
    },
  });
  render(
    <DispatcherProvider dispatcher={dispatcher}>
      <KumikoScreen
        schema={{ ...schema, screens: [capped, ...(schema.screens ?? [])] }}
        qn="tasks:screen:task-list"
      />
    </DispatcherProvider>,
  );
  return queried;
}

function createButton(): HTMLButtonElement {
  const button =
    screen.queryByTestId("render-list-create") ?? screen.queryByTestId("render-list-empty-create");
  if (!(button instanceof HTMLButtonElement)) throw new Error("no create button rendered");
  return button;
}

async function settled(queried: readonly string[], expectUsageQuery: boolean): Promise<void> {
  await waitFor(() => expect(screen.queryByTestId("kumiko-screen-loading")).toBeNull());
  if (expectUsageQuery) await waitFor(() => expect(queried).toContain(CAPS_USAGE));
}

function taskListWithWrite(
  usageAnswers: readonly ({ used: number; limit: number } | "error")[],
  subscribers: Map<string, Set<(event: LiveEvent) => void>>,
) {
  let usageCalls = 0;
  const writes: string[] = [];
  const withDelete: EntityListScreenDefinition = {
    ...listScreen,
    createCap: "tasks",
    rowActions: [
      { kind: "writeHandler", id: "del", label: "Delete", handler: "tasks:write:task:delete" },
    ],
  };
  const dispatcher = makeDispatcher({
    query: async (type: string) => {
      if (type === CAPS_USAGE) {
        const answer = usageAnswers[Math.min(usageCalls, usageAnswers.length - 1)];
        usageCalls += 1;
        if (answer === "error") {
          return {
            isSuccess: false,
            error: {
              code: "forbidden",
              httpStatus: 403,
              i18nKey: "errors.forbidden",
              message: "no",
            },
          };
        }
        return { isSuccess: true, data: { rows: [{ id: "tasks", ...answer }] } };
      }
      return {
        isSuccess: true,
        data: { rows: [{ id: "r1", title: "A", count: 1, done: false }], nextCursor: null },
      };
    },
    write: async (type: string) => {
      writes.push(type);
      return { isSuccess: true, data: {} };
    },
  });
  render(
    <LiveEventsProvider
      value={(entity, listener) => {
        const listeners = subscribers.get(entity) ?? new Set();
        listeners.add(listener);
        subscribers.set(entity, listeners);
        return () => listeners.delete(listener);
      }}
    >
      <DispatcherProvider dispatcher={dispatcher}>
        <KumikoScreen
          schema={{ ...schema, screens: [withDelete, ...(schema.screens ?? [])] }}
          qn="tasks:screen:task-list"
        />
      </DispatcherProvider>
    </LiveEventsProvider>,
  );
  return writes;
}

describe("entityList createCap staleness", () => {
  test("a row write reloads the usage and frees the button", async () => {
    const writes = taskListWithWrite(
      [
        { used: 3, limit: 3 },
        { used: 2, limit: 3 },
      ],
      new Map(),
    );
    await waitFor(() => expect(createButton().disabled).toBe(true));
    fireEvent.click(await screen.findByTestId("row-r1-action-del"));
    await waitFor(() => expect(writes).toContain("tasks:write:task:delete"));
    await waitFor(() => expect(createButton().disabled).toBe(false));
  });

  test("a live event of the entity from elsewhere reloads the usage", async () => {
    const subscribers = new Map<string, Set<(event: LiveEvent) => void>>();
    taskListWithWrite(
      [
        { used: 3, limit: 3 },
        { used: 2, limit: 3 },
      ],
      subscribers,
    );
    await waitFor(() => expect(createButton().disabled).toBe(true));
    const listeners = subscribers.get("task");
    if (listeners === undefined) throw new Error("the list did not subscribe to its entity");
    act(() => {
      for (const emit of listeners) {
        emit({
          type: "event",
          data: { aggregateType: "task", eventType: "task.deleted", createdAt: "2026-01-01" },
        });
      }
    });
    await waitFor(() => expect(createButton().disabled).toBe(false));
  });
});

describe("entityList createCap after a failed reload", () => {
  test("the button is active again instead of keeping the last full answer", async () => {
    const subscribers = new Map<string, Set<(event: LiveEvent) => void>>();
    taskListWithWrite([{ used: 3, limit: 3 }, "error"], subscribers);
    await waitFor(() => expect(createButton().disabled).toBe(true));
    const listeners = subscribers.get("task");
    if (listeners === undefined) throw new Error("the list did not subscribe to its entity");
    act(() => {
      for (const emit of listeners) {
        emit({
          type: "event",
          data: { aggregateType: "task", eventType: "task.created", createdAt: "2026-01-01" },
        });
      }
    });
    await waitFor(() => expect(createButton().disabled).toBe(false));
  });
});

describe("entityList createCap", () => {
  test("names the reason on a disabled button", async () => {
    renderCappedList({ createCap: "tasks", usage: { used: 3, limit: 3 } });
    await waitFor(() => expect(createButton().disabled).toBe(true));
    expect(screen.getAllByText("Limit reached").length).toBeGreaterThan(0);
    expect(createButton().getAttribute("aria-describedby")).not.toBeNull();
  });

  test("disables the create button once usage has reached the limit", async () => {
    renderCappedList({ createCap: "tasks", usage: { used: 3, limit: 3 } });
    await waitFor(() => expect(createButton().disabled).toBe(true));
  });

  test("keeps the create button enabled below the limit", async () => {
    const queried = renderCappedList({ createCap: "tasks", usage: { used: 2, limit: 3 } });
    await settled(queried, true);
    expect(createButton().disabled).toBe(false);
  });

  test("keeps the button enabled for an unlimited cap", async () => {
    const queried = renderCappedList({ createCap: "tasks", usage: { used: 5, limit: null } });
    await settled(queried, true);
    expect(createButton().disabled).toBe(false);
  });

  test("asks nothing and keeps the button enabled without createCap", async () => {
    const queried = renderCappedList({ createCap: undefined, usage: { used: 3, limit: 3 } });
    await settled(queried, false);
    expect(queried).not.toContain(CAPS_USAGE);
    expect(createButton().disabled).toBe(false);
  });
});
