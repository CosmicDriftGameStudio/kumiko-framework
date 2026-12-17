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
    r.queryHandler({
      name: "page",
      schema: z.object({}),
      access: { roles: ["anonymous"] },
      rateLimit: { per: "ip", limit: 60, windowSeconds: 60 },
      liveEntities: ["notice"],
      sharedAnswer: true,
      handler: async () => ({}),
    });
    r.queryHandler({
      name: "other",
      schema: z.object({}),
      access: { roles: ["anonymous"] },
      rateLimit: { per: "ip", limit: 60, windowSeconds: 60 },
      liveEntities: ["notice"],
      handler: async () => ({}),
    });
  }),
]);

type Deferred = { readonly resolve: (value: unknown) => void; readonly reject: (e: Error) => void };

function createHarness(overrides: { maxBytes?: number } = {}) {
  let time = 1_000_000;
  const timers: { at: number; fn: () => void; cancelled: boolean }[] = [];
  const broker = createSseBroker();
  const runs: { user: SessionUser; deferred: Deferred }[] = [];
  const runStarts: number[] = [];
  const answers = createSharedAnswers({
    registry,
    broker,
    now: () => time,
    schedule: (fn, ms) => {
      const timer = { at: time + ms, fn, cancelled: false };
      timers.push(timer);
      return () => {
        timer.cancelled = true;
      };
    },
    query: (_type, _payload, user) =>
      new Promise((resolve, reject) => {
        runStarts.push(time);
        runs.push({ user, deferred: { resolve, reject } });
      }),
    ...overrides,
  });
  const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
  const advance = async (ms: number) => {
    const target = time + ms;
    for (;;) {
      const due = timers
        .filter((timer) => !timer.cancelled && timer.at <= target)
        .sort((a, b) => a.at - b.at)[0];
      if (due === undefined) break;
      due.cancelled = true;
      time = Math.max(time, due.at);
      due.fn();
      await flush();
    }
    time = target;
    await flush();
  };
  const signal = (tenantId: TenantId = TENANT_A, aggregateType = "notice") =>
    broker.pushToChannel(tenantChannel(tenantId), {
      type: `${aggregateType}.created`,
      data: { aggregateType },
    });
  const finishRun = async (index: number, value: unknown) => {
    runs[index]?.deferred.resolve(value);
    await flush();
  };
  const received: { name: string; body: string }[] = [];
  const attach = (tenantId: TenantId = TENANT_A) =>
    answers.attach(tenantId, [QUERY], (name, body) => received.push({ name, body }));
  return { answers, broker, runs, runStarts, received, advance, signal, finishRun, attach };
}

describe("shared answer computation", () => {
  test("a burst of signals is answered by one run, computed as the anonymous user of the tenant", async () => {
    const h = createHarness();
    h.attach();

    h.signal();
    h.signal();
    h.signal();
    await h.advance(SHARED_ANSWER_COALESCE_MS);

    expect(h.runs).toHaveLength(1);
    expect(h.runs[0]?.user).toEqual({ id: "anonymous", tenantId: TENANT_A, roles: ["anonymous"] });
    await h.finishRun(0, { titles: ["a"] });
    expect(h.received).toEqual([
      { name: `answer:${QUERY}`, body: JSON.stringify({ query: QUERY, data: { titles: ["a"] } }) },
    ]);
  });

  test("a search index update computes nothing", async () => {
    const h = createHarness();
    h.attach();

    h.broker.pushToChannel(tenantChannel(TENANT_A), {
      type: SEARCH_INDEXED_EVENT_TYPE,
      data: { aggregateType: "notice" },
    });
    await h.advance(SHARED_ANSWER_MIN_INTERVAL_MS);

    expect(h.runs).toHaveLength(0);
  });

  test("an unchanged answer goes only to the connection that joined since the last frame", async () => {
    const h = createHarness();
    const early: string[] = [];
    const late: string[] = [];
    h.answers.attach(TENANT_A, [QUERY], (_name, body) => early.push(body));
    h.signal();
    await h.advance(SHARED_ANSWER_COALESCE_MS);
    await h.finishRun(0, { n: 1 });

    h.answers.attach(TENANT_A, [QUERY], (_name, body) => late.push(body));
    h.signal();
    await h.advance(SHARED_ANSWER_MIN_INTERVAL_MS);
    await h.finishRun(1, { n: 1 });

    expect(early).toHaveLength(1);
    expect(late).toEqual(early);
  });

  test("a second failure in a row asks the browsers to load again", async () => {
    const h = createHarness();
    h.attach();
    for (const index of [0, 1]) {
      h.signal();
      await h.advance(SHARED_ANSWER_MIN_INTERVAL_MS);
      h.runs[index]?.deferred.reject(new Error("query failed"));
      await h.advance(0);
    }
    expect(h.received.map((frame) => frame.body)).toEqual([
      JSON.stringify({ query: QUERY }),
      JSON.stringify({ query: QUERY }),
    ]);
  });

  test("many connections share one run and each gets the same serialised body", async () => {
    const h = createHarness();
    const bodies: string[] = [];
    for (let i = 0; i < 20; i += 1) {
      h.answers.attach(TENANT_A, [QUERY], (_name, body) => bodies.push(body));
    }

    h.signal();
    await h.advance(SHARED_ANSWER_COALESCE_MS);
    await h.finishRun(0, { n: 1 });

    expect(h.runs).toHaveLength(1);
    expect(bodies).toHaveLength(20);
    expect(new Set(bodies).size).toBe(1);
  });

  test("a signal during a run causes exactly one follow-up run, never two at once", async () => {
    const h = createHarness();
    h.attach();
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
    h.attach();

    for (let i = 0; i < 6; i += 1) {
      h.signal();
      await h.advance(SHARED_ANSWER_COALESCE_MS);
      await h.advance(400);
      const last = h.runs.length - 1;
      if (last >= 0) await h.finishRun(last, { n: i });
    }
    await h.advance(SHARED_ANSWER_MIN_INTERVAL_MS);

    const gaps = h.runStarts.slice(1).map((start, i) => start - (h.runStarts[i] ?? 0));
    expect(h.runStarts.length).toBeGreaterThan(1);
    expect(gaps.every((gap) => gap >= SHARED_ANSWER_MIN_INTERVAL_MS)).toBe(true);
  });

  test("an answer identical to the last one sent is not sent again", async () => {
    const h = createHarness();
    h.attach();

    h.signal();
    await h.advance(SHARED_ANSWER_COALESCE_MS);
    await h.finishRun(0, { titles: ["a"] });
    h.signal();
    await h.advance(SHARED_ANSWER_MIN_INTERVAL_MS);
    await h.finishRun(1, { titles: ["a"] });
    h.signal();
    await h.advance(SHARED_ANSWER_MIN_INTERVAL_MS);
    await h.finishRun(2, { titles: ["a", "b"] });

    expect(h.runs).toHaveLength(3);
    expect(h.received).toHaveLength(2);
  });

  test("signals of other entities and other tenants start nothing", async () => {
    const h = createHarness();
    h.attach();

    h.signal(TENANT_A, "unrelated");
    h.signal(TENANT_B, "notice");
    await h.advance(SHARED_ANSWER_MIN_INTERVAL_MS);

    expect(h.runs).toHaveLength(0);
  });

  test("a failing run sends the frame without data", async () => {
    const h = createHarness();
    h.attach();

    h.signal();
    await h.advance(SHARED_ANSWER_COALESCE_MS);
    h.runs[0]?.deferred.reject(new Error("boom"));
    await h.advance(0);

    expect(h.received.map((frame) => frame.body)).toEqual([JSON.stringify({ query: QUERY })]);
  });

  test("a run slower than the timeout sends the frame without data", async () => {
    const h = createHarness();
    h.attach();

    h.signal();
    await h.advance(SHARED_ANSWER_COALESCE_MS);
    await h.advance(SHARED_ANSWER_TIMEOUT_MS);

    expect(h.received.map((frame) => frame.body)).toEqual([JSON.stringify({ query: QUERY })]);
  });

  test("an answer larger than the limit is sent without data", async () => {
    const h = createHarness({ maxBytes: 20 });
    h.attach();

    h.signal();
    await h.advance(SHARED_ANSWER_COALESCE_MS);
    await h.finishRun(0, { titles: ["a long title that exceeds the limit"] });

    expect(h.received.map((frame) => frame.body)).toEqual([JSON.stringify({ query: QUERY })]);
  });

  test("state is dropped when the last asking connection is gone", async () => {
    const h = createHarness();
    const detachFirst = h.attach();
    const detachSecond = h.attach();
    expect(h.answers.watchedKeyCount()).toBe(1);

    detachFirst();
    expect(h.answers.watchedKeyCount()).toBe(1);
    h.signal();
    detachSecond();
    await h.advance(SHARED_ANSWER_MIN_INTERVAL_MS);

    expect(h.answers.watchedKeyCount()).toBe(0);
    expect(h.broker.getClientCount(tenantChannel(TENANT_A))).toBe(0);
    expect(h.runs).toHaveLength(0);
  });

  test("a run that finishes after the last connection left sends nothing", async () => {
    const h = createHarness();
    const detach = h.attach();
    h.signal();
    await h.advance(SHARED_ANSWER_COALESCE_MS);

    detach();
    await h.finishRun(0, { n: 1 });

    expect(h.received).toHaveLength(0);
  });
});

describe("parseSharedAnswerRequest", () => {
  const h = createHarness();

  test("no parameter asks for nothing", () => {
    expect(parseSharedAnswerRequest(undefined, h.answers)).toEqual({ ok: true, queries: [] });
  });

  test("a shared query is accepted, duplicates collapse", () => {
    expect(parseSharedAnswerRequest(`${QUERY},${QUERY}`, h.answers)).toEqual({
      ok: true,
      queries: [QUERY],
    });
  });

  test("unknown, not shared, empty and without a route are refused", () => {
    expect(parseSharedAnswerRequest("demo:query:other", h.answers).ok).toBe(false);
    expect(parseSharedAnswerRequest("demo:query:missing", h.answers).ok).toBe(false);
    expect(parseSharedAnswerRequest("", h.answers).ok).toBe(false);
    expect(parseSharedAnswerRequest(`${QUERY},`, h.answers).ok).toBe(false);
    expect(parseSharedAnswerRequest(QUERY, undefined).ok).toBe(false);
  });

  test("more than the maximum is refused", () => {
    const names = Array.from(
      { length: SSE_MAX_SHARED_ANSWERS_PER_CONNECTION + 1 },
      (_, i) => `q${i}`,
    );
    expect(parseSharedAnswerRequest(names.join(","), h.answers).ok).toBe(false);
  });
});
