import { describe, expect, test } from "bun:test";
import { SEARCH_INDEXED_EVENT_TYPE } from "@cosmicdrift/kumiko-types/search-indexed-event-type";
import * as z from "zod";
import { tenantChannel } from "../../engine/constants.ts";
import { defineFeature } from "../../engine/define-feature.ts";
import { createEntity, createTextField } from "../../engine/factories.ts";
import { createRegistry } from "../../engine/registry.ts";
import type { SessionUser, TenantId } from "../../engine/types/index.ts";
import { createSseBroker } from "../sse-broker.ts";
import {
  createSharedAnswers,
  parseSharedAnswerRequest,
  SHARED_ANSWER_COALESCE_MS,
  SHARED_ANSWER_MIN_INTERVAL_MS,
  SHARED_ANSWER_TIMEOUT_MS,
  SSE_MAX_SHARED_ANSWERS_PER_CONNECTION,
} from "../sse-shared-answers.ts";

const TENANT_A = "00000000-0000-4000-8000-00000000000a" as TenantId;
const TENANT_B = "00000000-0000-4000-8000-00000000000b" as TenantId;
const QUERY = "demo:query:page";

const registry = createRegistry([
  defineFeature("demo", (r) => {
    r.entity(
      createEntity({
        name: "notice",
        table: "demo_notices",
        fields: { title: createTextField({ personal: false, reason: "test_fixture" }) },
      }),
    );
    const anonymousQuery = {
      schema: z.object({}),
      access: { roles: ["anonymous"] },
      rateLimit: { per: "ip", limit: 60, windowSeconds: 60 },
      liveEntities: ["notice"],
      handler: async () => ({}),
    } as const;
    r.queryHandler({ ...anonymousQuery, name: "page", sharedAnswer: true });
    r.queryHandler({ ...anonymousQuery, name: "other" });
  }),
]);

type Run = PromiseWithResolvers<unknown> & { readonly user: SessionUser };

function createHarness(overrides: { maxBytes?: number } = {}) {
  let time = 1_000_000;
  const timers = new Set<{ readonly at: number; readonly fn: () => void }>();
  const broker = createSseBroker();
  const runs: Run[] = [];
  const runStarts: number[] = [];
  const answers = createSharedAnswers({
    registry,
    broker,
    now: () => time,
    schedule: (fn, ms) => {
      const timer = { at: time + ms, fn };
      timers.add(timer);
      return () => timers.delete(timer);
    },
    query: (_type, _payload, user) => {
      const run = { ...Promise.withResolvers<unknown>(), user };
      runStarts.push(time);
      runs.push(run);
      return run.promise;
    },
    ...overrides,
  });
  const flush = () => Bun.sleep(0);
  const advance = async (ms: number) => {
    const target = time + ms;
    for (;;) {
      const [due] = [...timers]
        .filter((timer) => timer.at <= target)
        .sort((left, right) => left.at - right.at);
      if (due === undefined) break;
      timers.delete(due);
      time = Math.max(time, due.at);
      due.fn();
      await flush();
    }
    time = target;
    await flush();
  };
  const signal = (tenantId = TENANT_A, aggregateType = "notice", type = "notice.created") =>
    broker.pushToChannel(tenantChannel(tenantId), { type, data: { aggregateType } });
  const finishRun = async (index: number, value: unknown) => {
    runs[index]?.resolve(value);
    await flush();
  };
  const failRun = async (index: number) => {
    runs[index]?.reject(new Error("query failed"));
    await flush();
  };
  /** One connection: the frames it received, and how to leave. */
  const connect = () => {
    const frames: { name: string; body: string }[] = [];
    const detach = answers.attach(TENANT_A, [QUERY], (name, body) => frames.push({ name, body }));
    return { frames, detach };
  };
  /** A signal and enough time for its run to start. */
  const signalAndRun = async () => {
    signal();
    await advance(SHARED_ANSWER_MIN_INTERVAL_MS);
  };
  const harness = { answers, broker, runs, runStarts, advance, signal, finishRun, failRun };
  return { ...harness, connect, signalAndRun };
}

const frame = (data?: unknown) => ({
  name: `answer:${QUERY}`,
  body: JSON.stringify({ query: QUERY, data }),
});

describe("shared answer computation", () => {
  test("a burst of signals is one run, computed as the anonymous user of the tenant", async () => {
    const h = createHarness();
    const { frames } = h.connect();
    h.signal();
    h.signal();
    h.signal();
    await h.advance(SHARED_ANSWER_COALESCE_MS);

    expect(h.runs.map((run) => run.user)).toEqual([
      { id: "anonymous", tenantId: TENANT_A, roles: ["anonymous"] },
    ]);
    await h.finishRun(0, { titles: ["a"] });
    expect(frames).toEqual([frame({ titles: ["a"] })]);
  });

  test("many connections share one run and each gets the same body", async () => {
    const h = createHarness();
    const connections = Array.from({ length: 20 }, () => h.connect());
    await h.signalAndRun();
    await h.finishRun(0, { n: 1 });

    expect(h.runs).toHaveLength(1);
    expect(connections.flatMap(({ frames }) => frames)).toEqual(Array(20).fill(frame({ n: 1 })));
  });

  test("a search index update, another entity and another tenant start nothing", async () => {
    const h = createHarness();
    h.connect();
    h.signal(TENANT_A, "notice", SEARCH_INDEXED_EVENT_TYPE);
    h.signal(TENANT_A, "unrelated", "unrelated.created");
    h.signal(TENANT_B);
    await h.advance(SHARED_ANSWER_MIN_INTERVAL_MS);
    expect(h.runs).toHaveLength(0);
  });

  test("an unchanged answer goes only to the connection that joined since", async () => {
    const h = createHarness();
    const early = h.connect();
    await h.signalAndRun();
    await h.finishRun(0, { n: 1 });

    const late = h.connect();
    await h.signalAndRun();
    await h.finishRun(1, { n: 1 });
    expect(early.frames).toEqual([frame({ n: 1 })]);
    expect(late.frames).toEqual([frame({ n: 1 })]);

    await h.signalAndRun();
    await h.finishRun(2, { n: 2 });
    expect(h.runs).toHaveLength(3);
    expect(early.frames).toEqual([frame({ n: 1 }), frame({ n: 2 })]);
  });

  test("a signal during a run causes exactly one follow-up run, never two at once", async () => {
    const h = createHarness();
    h.connect();
    h.signal();
    await h.advance(SHARED_ANSWER_COALESCE_MS);

    h.signal();
    h.signal();
    await h.advance(SHARED_ANSWER_MIN_INTERVAL_MS * 3);
    expect(h.runs).toHaveLength(1);

    await h.finishRun(0, { n: 1 });
    await h.advance(SHARED_ANSWER_MIN_INTERVAL_MS);
    expect(h.runs).toHaveLength(2);
    await h.finishRun(1, { n: 2 });
    await h.advance(SHARED_ANSWER_MIN_INTERVAL_MS * 3);
    expect(h.runs).toHaveLength(2);
  });

  test("under a sustained stream runs start at least a second apart", async () => {
    const h = createHarness();
    h.connect();
    for (let round = 0; round < 6; round += 1) {
      h.signal();
      await h.advance(SHARED_ANSWER_COALESCE_MS);
      await h.advance(400);
      await h.finishRun(h.runs.length - 1, { n: round });
    }
    await h.advance(SHARED_ANSWER_MIN_INTERVAL_MS);

    const gaps = h.runStarts.slice(1).map((start, index) => start - (h.runStarts[index] ?? 0));
    expect(gaps.length).toBeGreaterThan(0);
    expect(Math.min(...gaps)).toBeGreaterThanOrEqual(SHARED_ANSWER_MIN_INTERVAL_MS);
  });
});

describe("a frame without data asks the browser to load again", () => {
  test("after a failing run, and again after the next one", async () => {
    const h = createHarness();
    const { frames } = h.connect();
    await h.signalAndRun();
    await h.failRun(0);
    expect(frames).toEqual([frame()]);
    await h.signalAndRun();
    await h.failRun(1);
    expect(frames).toEqual([frame(), frame()]);
  });

  test("after a run slower than the timeout", async () => {
    const h = createHarness();
    const { frames } = h.connect();
    h.signal();
    await h.advance(SHARED_ANSWER_COALESCE_MS);
    await h.advance(SHARED_ANSWER_TIMEOUT_MS);
    expect(frames).toEqual([frame()]);
  });

  test("for an answer larger than the limit", async () => {
    const h = createHarness({ maxBytes: 20 });
    const { frames } = h.connect();
    await h.signalAndRun();
    await h.finishRun(0, { titles: ["a long title that exceeds the limit"] });
    expect(frames).toEqual([frame()]);
  });
});

describe("leaving connections", () => {
  test("state is dropped when the last asking connection is gone", async () => {
    const h = createHarness();
    const [first, second] = [h.connect(), h.connect()];
    expect(h.answers.watchedKeyCount()).toBe(1);
    first.detach();
    expect(h.answers.watchedKeyCount()).toBe(1);
    h.signal();
    second.detach();
    await h.advance(SHARED_ANSWER_MIN_INTERVAL_MS);

    expect(h.answers.watchedKeyCount()).toBe(0);
    expect(h.broker.getClientCount(tenantChannel(TENANT_A))).toBe(0);
    expect(h.runs).toHaveLength(0);
  });

  test("a run that finishes after the last connection left sends nothing", async () => {
    const h = createHarness();
    const { frames, detach } = h.connect();
    await h.signalAndRun();
    detach();
    await h.finishRun(0, { n: 1 });
    expect(h.runs).toHaveLength(1);
    expect(frames).toHaveLength(0);
  });
});

describe("parseSharedAnswerRequest", () => {
  const { answers } = createHarness();
  const tooMany = Array.from(
    { length: SSE_MAX_SHARED_ANSWERS_PER_CONNECTION + 1 },
    (_, index) => `q${index}`,
  );

  test("accepts a shared query, collapses duplicates, asks for nothing without parameter", () => {
    const parsed = parseSharedAnswerRequest(`${QUERY},${QUERY}`, answers);
    expect(parsed).toEqual({ ok: true, queries: [QUERY] });
    expect(parseSharedAnswerRequest(undefined, answers)).toEqual({ ok: true, queries: [] });
  });

  test.each([
    ["a query that is not shared", "demo:query:other", answers],
    ["an unknown query", "demo:query:missing", answers],
    ["an empty parameter", "", answers],
    ["an empty name", `${QUERY},`, answers],
    ["a route without shared answers", QUERY, undefined],
    ["more than the maximum", tooMany.join(","), answers],
  ])("refuses %s", (_label, parameter, shared) => {
    expect(parseSharedAnswerRequest(parameter, shared).ok).toBe(false);
  });
});
