import { afterEach, beforeEach, describe, expect, jest, test } from "bun:test";
import { DispatcherProvider } from "../../context/dispatcher-context.tsx";
import { LIVE_REFETCH_MAX_GAP_MS } from "../../hooks/live-refetch-scheduler.ts";
import { useCapUsage } from "../../hooks/use-create-cap-reached.ts";
import { type LiveEvent, LiveEventsProvider } from "../../sse/live-events.tsx";
import {
  act,
  cleanup,
  createMockDispatcher,
  type MockQueryHandler,
  render,
} from "./test-utils.tsx";

beforeEach(() => {
  jest.useFakeTimers();
});
afterEach(() => {
  cleanup();
  jest.useRealTimers();
});

const advance = (ms: number) =>
  act(async () => {
    jest.advanceTimersByTime(ms);
  });

function Watcher({ entity }: { readonly entity: string }): null {
  useCapUsage(true, [entity]);
  return null;
}

type Subscription = { readonly entity: string; readonly listener: (event: LiveEvent) => void };

const announceTo = ({ entity, listener }: Subscription) =>
  listener({
    type: "entity",
    data: { aggregateType: entity, eventType: `${entity}.created`, createdAt: "2026-01-01" },
  });

async function watchUsage(
  entities: readonly string[],
  answer: Awaited<ReturnType<MockQueryHandler>>,
) {
  const requests: unknown[] = [];
  const everSubscribed: Subscription[] = [];
  const active = new Set<Subscription>();
  const dispatcher = createMockDispatcher({
    query: async (type) => {
      requests.push(type);
      return answer;
    },
  });
  render(
    <LiveEventsProvider
      value={(entity, listener) => {
        const subscription = { entity, listener };
        everSubscribed.push(subscription);
        active.add(subscription);
        return () => active.delete(subscription);
      }}
    >
      <DispatcherProvider dispatcher={dispatcher}>
        {entities.map((entity) => (
          <Watcher key={entity} entity={entity} />
        ))}
      </DispatcherProvider>
    </LiveEventsProvider>,
  );
  await advance(0);
  return { requests, everSubscribed, active };
}

describe("cap usage live reload", () => {
  test("two views on different entities share one reload per burst and each hears its own entity", async () => {
    const { requests, active } = await watchUsage(["note", "task"], {
      isSuccess: true,
      data: { rows: [] },
    });
    expect(requests).toHaveLength(1);
    expect(new Set([...active].map(({ entity }) => entity))).toEqual(new Set(["note", "task"]));
    [...active].forEach(announceTo);
    await advance(LIVE_REFETCH_MAX_GAP_MS);
    expect(requests).toHaveLength(2);
    await advance(LIVE_REFETCH_MAX_GAP_MS);
    expect(requests).toHaveLength(2);
  });

  test("a 403 on the usage stops the live reloads", async () => {
    const { requests, active, everSubscribed } = await watchUsage(["note"], {
      isSuccess: false,
      error: { code: "forbidden", httpStatus: 403, i18nKey: "errors.forbidden", message: "no" },
    });
    expect(requests).toHaveLength(1);
    expect(everSubscribed.length).toBeGreaterThan(0);
    expect(active.size).toBe(0);
    everSubscribed.forEach(announceTo);
    await advance(LIVE_REFETCH_MAX_GAP_MS);
    expect(requests).toHaveLength(1);
  });
});
