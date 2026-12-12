import { describe, expect, test } from "bun:test";
import type { EntityListScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import { DispatcherProvider, KumikoScreen } from "../../index.ts";
import { listScreen, schema } from "./_kumiko-screen-helpers.tsx";
import { makeDispatcher, render, screen, waitFor } from "./test-utils.tsx";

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

describe("entityList createCap", () => {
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
