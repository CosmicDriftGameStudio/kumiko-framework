// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
// withProvenance/withAiRun against a real Postgres event-store — no HTTP
// dispatcher, no feature-registry, just append() + loadAggregate/
// streamAllEventsByType round-tripping what the decorator wrote. Real store
// because that's the actual contract under test (the event survives, the
// payload shape is right); the mock LLMProvider keeps the LLM side free.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { createConfigFeature } from "@cosmicdrift/kumiko-bundled-features/config";
import { setupAppTestStack } from "@cosmicdrift/kumiko-dev-server/testing";
import {
  asRawClient,
  createTenantDb,
  type DbConnection,
  type DbRunner,
  transaction,
} from "@cosmicdrift/kumiko-framework/db";
import type { TenantId } from "@cosmicdrift/kumiko-framework/engine";
import {
  attachOutsideTransaction,
  bridgeStub,
  createSystemUser,
  defineFeature,
} from "@cosmicdrift/kumiko-framework/engine";
import { loadAggregate, streamAllEventsByType } from "@cosmicdrift/kumiko-framework/event-store";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { generateId } from "@cosmicdrift/kumiko-framework/utils";
import {
  createRecordingProvider,
  type RecordingProvider,
} from "@cosmicdrift/kumiko-testing/helpers";
import type { TestStack } from "@cosmicdrift/kumiko-testing/stack";
import type { RawDbClient } from "@cosmicdrift/kumiko-types/db-connection";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import * as z from "zod";
import { aiFoundationFeature } from "../../feature.ts";
import { addUsage, computeCost, emptyUsage } from "../cost.ts";
import { createMockProvider } from "../mock.ts";
import {
  type ConnectionFetchOutcome,
  currentAiRunId,
  type ProvenanceContext,
  recordConnectionFetchCall,
  withAiRun,
  withProvenance,
} from "../provenance.ts";
import { ProviderCallNotSentError } from "../provider-failure.ts";
import type { ChatRequest, ChatStreamDelta, LLMProvider } from "../types.ts";

const AI_CALL_AGGREGATE_TYPE = "ai-call";

let stack: TestStack;
let db: DbConnection;

beforeAll(async () => {
  stack = await setupAppTestStack([], { includeBundled: false });
  db = stack.db;
});

afterAll(async () => {
  await stack.cleanup();
});

// Each test uses its own tenantId (testTenantId(N)) instead of truncating
// the shared events table between tests — cheaper and avoids cross-test
// interference on a table other suites in this run might also touch.

// A runner whose every statement throws: append() fails on first use, so a provenance
// write that touches this connection is caught by recordAiCall's swallow path.
const unusableRunner: DbRunner = {
  unsafe: () => {
    throw new Error("unusable test connection");
  },
  begin: () => {
    throw new Error("unusable test connection");
  },
};

function unusableDb(tenantId: TenantId) {
  return createTenantDb({ db: unusableRunner, tenantId });
}

// Real TX client whose kumiko_events INSERT is rewritten to `SELECT 1/0` so
// the failure is a statement error (25P02 without a savepoint), not a JS
// throw before SQL. savepoint() is delegated and re-wraps the nested handle.
function sqlPoisonRaw(tx: unknown): DbRunner {
  return poisonKumikoEventsInsert(asRawClient(tx));
}

type RawClient = ReturnType<typeof asRawClient>;

type PoisonedClient = RawDbClient & {
  savepoint: <T>(fn: (sp: unknown) => Promise<T>) => Promise<T>;
};

function poisonKumikoEventsInsert(client: RawClient): PoisonedClient {
  return {
    unsafe: (query, params) =>
      /INSERT INTO\s+"?kumiko_events"?/i.test(query)
        ? client.unsafe("SELECT 1/0")
        : client.unsafe(query, params),
    begin: () => {
      throw new Error("sqlPoisonRaw: nested begin is not supported");
    },
    savepoint: <T>(fn: (sp: unknown) => Promise<T>) => {
      if (!client.savepoint) throw new Error("sqlPoisonRaw: client has no savepoint()");
      return client.savepoint((sp) => fn(poisonKumikoEventsInsert(asRawClient(sp))));
    },
  };
}

function buildCtx(tenantId: TenantId): ProvenanceContext {
  // withProvenance only reads ctx.db/db.outsideTransaction/user/triggeredBy/obs
  // (ProvenanceContext). bridgeStub supplies a noop obs.metricsFor so the catch-path
  // counter call doesn't throw here.
  //
  // db and db.outsideTransaction are deliberately different connections: db
  // is unusable (see unusableDb), db.outsideTransaction is the real one. A
  // revert of ctx.db.outsideTransaction back to ctx.db in provenance.ts would
  // make every test below throw instead of recording an event, instead of
  // passing vacuously the way two identical connections would.
  const tenantDb = createTenantDb({ db, tenantId });
  const user = createTestUser({ tenantId });
  return {
    ...bridgeStub({ user }),
    db: attachOutsideTransaction(unusableDb(tenantId), tenantDb),
    user,
  };
}

// Default text of createMockProvider() when nothing is scripted.
const MOCK_DEFAULT_TEXT = "(mock response — script() to override)";

const REQUEST: ChatRequest = {
  cacheable: [{ role: "system", content: "system prompt" }],
  messages: [{ role: "user", content: "hello" }],
};

async function callsRecorded(tenantId: string): Promise<readonly Record<string, unknown>[]> {
  const events = await Array.fromAsync(streamAllEventsByType(db, AI_CALL_AGGREGATE_TYPE));
  return events.filter((e) => e.tenantId === tenantId).map((e) => e.payload);
}

describe("withAiRun / currentAiRunId", () => {
  test("four calls in one withAiRun share a runId but get distinct callIds", async () => {
    const tenantId = testTenantId(801);
    const ctx = buildCtx(tenantId);
    const provider = withProvenance(createMockProvider(), ctx, {
      tenantId,
      providerId: "mock",
      handlerName: "test:run-scope",
    });

    const responses = await withAiRun(async () => {
      const calls = await Promise.all([
        provider.chat(REQUEST),
        provider.chat(REQUEST),
        provider.chat(REQUEST),
        provider.chat(REQUEST),
      ]);
      return calls;
    });

    const runIds = new Set(responses.map((r) => r.runId));
    const callIds = new Set(responses.map((r) => r.callId));
    expect(runIds.size).toBe(1);
    expect(callIds.size).toBe(4);

    const payloads = await callsRecorded(tenantId);
    expect(payloads).toHaveLength(4);
    for (const payload of payloads) {
      expect(payload["runId"]).toBe([...runIds][0]);
    }
  });

  test("without a scope, each call is its own run and runId === callId", async () => {
    const tenantId = testTenantId(802);
    const ctx = buildCtx(tenantId);
    const provider = withProvenance(createMockProvider(), ctx, {
      tenantId,
      providerId: "mock",
      handlerName: "test:no-scope",
    });

    const a = await provider.chat(REQUEST);
    const b = await provider.chat(REQUEST);

    expect(a.runId).toBe(a.callId);
    expect(b.runId).toBe(b.callId);
    expect(a.runId).not.toBe(b.runId);
  });

  test("two parallel withAiRun scopes never mix their runIds", async () => {
    const tenantId = testTenantId(803);
    const ctx = buildCtx(tenantId);
    const provider = withProvenance(createMockProvider(), ctx, {
      tenantId,
      providerId: "mock",
      handlerName: "test:parallel-scopes",
    });

    const [runA, runB] = await Promise.all([
      withAiRun(async () => {
        const r1 = await provider.chat(REQUEST);
        const r2 = await provider.chat(REQUEST);
        return { runId: currentAiRunId(), calls: [r1, r2] };
      }),
      withAiRun(async () => {
        const r1 = await provider.chat(REQUEST);
        const r2 = await provider.chat(REQUEST);
        return { runId: currentAiRunId(), calls: [r1, r2] };
      }),
    ]);

    expect(runA.runId).toEqual(expect.any(String));
    expect(runB.runId).toEqual(expect.any(String));
    expect(runA.runId).not.toBe(runB.runId);
    for (const call of runA.calls) expect(call.runId).toBe(runA.runId);
    for (const call of runB.calls) expect(call.runId).toBe(runB.runId);
  });
});

describe("error handling", () => {
  test("a throwing provider still records an event with stopReason error, and the original error reaches the caller", async () => {
    const tenantId = testTenantId(804);
    const ctx = buildCtx(tenantId);
    const failure = new Error("upstream exploded");
    failure.name = "UpstreamTimeoutError";
    const flaky: LLMProvider = {
      id: "flaky",
      displayName: "Flaky",
      capabilities: {
        efforts: [],
        maxOutputTokens: 64_000,
        maxNonStreamingOutputTokens: 64_000,
        inputMimeTypes: [],
        toolUse: false,
        forcedToolChoice: false,
        streaming: false,
      },
      chat: async () => {
        throw failure;
      },
    };
    const provider = withProvenance(flaky, ctx, {
      tenantId,
      providerId: "flaky",
      handlerName: "test:provider-throws",
    });

    await expect(provider.chat(REQUEST)).rejects.toBe(failure);

    const payloads = await callsRecorded(tenantId);
    expect(payloads).toHaveLength(1);
    expect(payloads[0]?.["stopReason"]).toBe("error");
    expect(payloads[0]?.["errorKind"]).toBe("UpstreamTimeoutError");
  });

  test("a broken append does not fail the chat call", async () => {
    const tenantId = testTenantId(805);
    // Mirror of buildCtx with db and db.outsideTransaction swapped: db is
    // real (and must stay untouched), db.outsideTransaction is unusable. Any
    // append failure must be caught and swallowed regardless of which
    // connection breaks, so the exact throw shape doesn't matter.
    const user = createTestUser({ tenantId });
    const brokenCtx: ProvenanceContext = {
      ...bridgeStub({ user }),
      db: attachOutsideTransaction(createTenantDb({ db, tenantId }), unusableDb(tenantId)),
      user,
    };
    const provider = withProvenance(createMockProvider(), brokenCtx, {
      tenantId,
      providerId: "mock",
      handlerName: "test:append-throws",
    });

    const response = await provider.chat(REQUEST);
    expect(response.text).toBe(MOCK_DEFAULT_TEXT);
    expect(response.callId).toEqual(expect.any(String));

    // Proves the unusable connection was actually hit, not silently
    // bypassed in favor of the real ctx.db.
    const payloads = await callsRecorded(tenantId);
    expect(payloads).toHaveLength(0);
  });

  test("a broken append on transactional ctx.db does not abort the surrounding transaction", async () => {
    const tenantId = testTenantId(832);
    const user = createTestUser({ tenantId });
    const incCalls: string[] = [];
    await transaction(db, async (tx) => {
      // Fallback path: no db.outsideTransaction → append uses ctx.db (this TX).
      // The poison raw fails the events INSERT with a real SQL error; without
      // the savepoint around provenance append the TX would be 25P02 and the
      // probe below would fail.
      const stub = bridgeStub({ user });
      const ctx: ProvenanceContext = {
        ...stub,
        obs: {
          ...stub.obs,
          metricsFor: (featureName) => ({
            ...stub.obs.metricsFor(featureName),
            inc: (name) => void incCalls.push(name),
          }),
        },
        db: createTenantDb({ db: sqlPoisonRaw(tx), tenantId }),
        user,
      };
      const provider = withProvenance(createMockProvider(), ctx, {
        tenantId,
        providerId: "mock",
        handlerName: "test:tx-poison",
      });

      const response = await provider.chat(REQUEST);
      expect(response.text).toBe(MOCK_DEFAULT_TEXT);

      const probe = (await asRawClient(tx).unsafe(`SELECT 1::int AS n`)) as ReadonlyArray<{
        n: number;
      }>;
      expect(probe[0]?.n).toBe(1);
    });
    // Proves the poisoned INSERT actually failed; otherwise a regex that no
    // longer matches would leave the TX healthy and the test vacuous.
    expect(incCalls).toContain("provenance_drop_total");
  });

  test("falls back to ctx.db and still records the event when db.outsideTransaction is missing", async () => {
    const tenantId = testTenantId(830);
    const user = createTestUser({ tenantId });
    const ctx: ProvenanceContext = {
      ...bridgeStub({ user }),
      db: attachOutsideTransaction(createTenantDb({ db, tenantId }), undefined),
      user,
    };
    const provider = withProvenance(createMockProvider(), ctx, {
      tenantId,
      providerId: "mock",
      handlerName: "test:missing-outside-transaction-db",
    });

    const response = await provider.chat(REQUEST);
    expect(response.text).toBe(MOCK_DEFAULT_TEXT);

    // Without the ctx.db fallback, reading off undefined throws before
    // append() runs, is swallowed by the catch, and zero events land for
    // every call.
    const payloads = await callsRecorded(tenantId);
    expect(payloads).toHaveLength(1);
  });
});

describe("payload content", () => {
  test("never contains the prompt text — only hashes", async () => {
    const tenantId = testTenantId(806);
    const ctx = buildCtx(tenantId);
    const provider = withProvenance(createMockProvider(), ctx, {
      tenantId,
      providerId: "mock",
      handlerName: "test:no-content",
    });
    const marker = "SECRET-PROMPT-TEXT";

    await provider.chat({
      cacheable: [{ role: "system", content: `system prompt with ${marker}` }],
      messages: [{ role: "user", content: `user turn with ${marker}` }],
    });

    const payloads = await callsRecorded(tenantId);
    expect(payloads).toHaveLength(1);
    expect(JSON.stringify(payloads[0])).not.toContain(marker);
  });

  test("the same request hashes identically; a changed cacheable part changes promptVersion", async () => {
    const tenantId = testTenantId(807);
    const ctx = buildCtx(tenantId);
    const provider = withProvenance(createMockProvider(), ctx, {
      tenantId,
      providerId: "mock",
      handlerName: "test:hash-stability",
    });

    await provider.chat(REQUEST);
    await provider.chat(REQUEST);
    await provider.chat({ ...REQUEST, cacheable: [{ role: "system", content: "different" }] });

    const payloads = await callsRecorded(tenantId);
    expect(payloads).toHaveLength(3);
    expect(payloads[0]?.["promptVersion"]).toBe(payloads[1]?.["promptVersion"]);
    expect(payloads[0]?.["inputHash"]).toBe(payloads[1]?.["inputHash"]);
    expect(payloads[2]?.["promptVersion"]).not.toBe(payloads[0]?.["promptVersion"]);
  });

  test("two tenants with the same request get different promptVersions", async () => {
    const versions: unknown[] = [];
    for (const tenantId of [testTenantId(840), testTenantId(841)]) {
      const provider = withProvenance(createMockProvider(), buildCtx(tenantId), {
        tenantId,
        providerId: "mock",
        handlerName: "test:hash-per-tenant",
      });
      await provider.chat(REQUEST);
      versions.push((await callsRecorded(tenantId))[0]?.["promptVersion"]);
    }
    expect(versions[0]).toMatch(/^[0-9a-f]{12}$/);
    expect(versions[0]).not.toBe(versions[1]);
  });

  test("a changed tool schema changes promptVersion", async () => {
    const tenantId = testTenantId(814);
    const ctx = buildCtx(tenantId);
    const provider = withProvenance(createMockProvider(), ctx, {
      tenantId,
      providerId: "mock",
      handlerName: "test:tool-schema-changes-prompt-version",
    });
    const withTools: ChatRequest = {
      ...REQUEST,
      tools: [
        {
          name: "lookup",
          description: "Look something up",
          inputSchema: { type: "object", properties: { query: { type: "string" } } },
        },
      ],
    };

    await provider.chat(withTools);
    await provider.chat({
      ...withTools,
      tools: [
        {
          name: "lookup",
          description: "Look something up",
          inputSchema: {
            type: "object",
            properties: { query: { type: "string" }, limit: { type: "number" } },
          },
        },
      ],
    });

    const payloads = await callsRecorded(tenantId);
    expect(payloads).toHaveLength(2);
    expect(payloads[0]?.["promptVersion"]).not.toBe(payloads[1]?.["promptVersion"]);
    // inputHash's material is a superset of promptVersion's — a field that
    // moves promptVersion must move inputHash too, or the two hashes could
    // drift out of the "superset" invariant again (happened once with
    // maxTokens).
    expect(payloads[0]?.["inputHash"]).not.toBe(payloads[1]?.["inputHash"]);
  });

  test("a changed toolChoice changes promptVersion even with identical tools", async () => {
    const tenantId = testTenantId(816);
    const ctx = buildCtx(tenantId);
    const provider = withProvenance(createMockProvider(), ctx, {
      tenantId,
      providerId: "mock",
      handlerName: "test:tool-choice-changes-prompt-version",
    });
    const tools: ChatRequest["tools"] = [
      {
        name: "lookup",
        description: "Look something up",
        inputSchema: { type: "object", properties: { query: { type: "string" } } },
      },
    ];

    await provider.chat({ ...REQUEST, tools, toolChoice: { type: "any" } });
    await provider.chat({
      ...REQUEST,
      tools,
      toolChoice: { type: "tool", name: "lookup" },
    });

    const payloads = await callsRecorded(tenantId);
    expect(payloads).toHaveLength(2);
    expect(payloads[0]?.["promptVersion"]).not.toBe(payloads[1]?.["promptVersion"]);
    expect(payloads[0]?.["inputHash"]).not.toBe(payloads[1]?.["inputHash"]);
  });

  test("changed messages change inputHash but not promptVersion", async () => {
    const tenantId = testTenantId(815);
    const ctx = buildCtx(tenantId);
    const provider = withProvenance(createMockProvider(), ctx, {
      tenantId,
      providerId: "mock",
      handlerName: "test:messages-dont-affect-prompt-version",
    });

    await provider.chat(REQUEST);
    await provider.chat({ ...REQUEST, messages: [{ role: "user", content: "a different turn" }] });

    const payloads = await callsRecorded(tenantId);
    expect(payloads).toHaveLength(2);
    expect(payloads[0]?.["promptVersion"]).toBe(payloads[1]?.["promptVersion"]);
    expect(payloads[0]?.["inputHash"]).not.toBe(payloads[1]?.["inputHash"]);
  });
});

describe("aggregate identity", () => {
  test("each call writes a fresh single-event aggregate keyed by callId", async () => {
    const tenantId = testTenantId(808);
    const ctx = buildCtx(tenantId);
    const provider = withProvenance(createMockProvider(), ctx, {
      tenantId,
      providerId: "mock",
      handlerName: "test:aggregate-identity",
    });

    const response = await provider.chat(REQUEST);
    const callId = response.callId;
    if (!callId) throw new Error("expected withProvenance to stamp callId");

    const events = await loadAggregate(db, callId, tenantId);
    expect(events).toHaveLength(1);
    expect(events[0]?.version).toBe(1);
    expect(events[0]?.aggregateType).toBe(AI_CALL_AGGREGATE_TYPE);
  });
});

describe("event metadata user", () => {
  const metadataUserIds = async (tenantId: TenantId) => {
    const events = await Array.fromAsync(streamAllEventsByType(db, AI_CALL_AGGREGATE_TYPE));
    return events.filter((e) => e.tenantId === tenantId).map((e) => e.metadata.userId);
  };

  test("a job call without a session user records the triggering user of the tenant", async () => {
    const tenantId = testTenantId(850);
    const { user: _user, ...withoutUser } = buildCtx(tenantId);
    const ctx: ProvenanceContext = {
      ...withoutUser,
      triggeredBy: { id: "trigger-user-1", tenantId },
    };
    const provider = withProvenance(createMockProvider(), ctx, {
      tenantId,
      providerId: "mock",
      handlerName: "test:triggered-by",
    });

    await provider.chat(REQUEST);

    expect(await metadataUserIds(tenantId)).toEqual(["trigger-user-1"]);
  });

  test("a triggering user of another tenant is not recorded", async () => {
    const tenantId = testTenantId(851);
    const { user: _user, ...withoutUser } = buildCtx(tenantId);
    const ctx: ProvenanceContext = {
      ...withoutUser,
      triggeredBy: { id: "foreign-user", tenantId: testTenantId(854) },
    };
    const provider = withProvenance(createMockProvider(), ctx, {
      tenantId,
      providerId: "mock",
      handlerName: "test:triggered-by-foreign",
    });

    await provider.chat(REQUEST);

    expect(await metadataUserIds(tenantId)).toEqual([createSystemUser(tenantId).id]);
  });
});

const PRICED_MODEL = "claude-haiku-4-5";
const PRICED_USAGE = { inputTokens: 1_000_000, outputTokens: 1000 };

function instantString(instant: Temporal.Instant): string {
  return instant.toString({ fractionalSecondDigits: 3 });
}

// The write stamps its own Temporal.Now: the price may be read at any instant between the two bounds.
function pricesBetween(before: Temporal.Instant, after: Temporal.Instant): readonly number[] {
  return [before, after].map((instant) => {
    const cost = computeCost(
      addUsage(emptyUsage(), PRICED_USAGE),
      PRICED_MODEL,
      instantString(instant),
    );
    expect(cost).not.toBeNull();
    return cost?.totalCost ?? Number.NaN;
  });
}

function costOf(payload: Record<string, unknown> | undefined): number {
  const costUsd = payload?.["costUsd"];
  if (typeof costUsd !== "number") throw new Error("expected a costUsd on the recorded payload");
  return costUsd;
}

describe("costUsd at write time", () => {
  test("a priced model records the computed cost, an unknown model records none", async () => {
    const tenantId = testTenantId(853);
    const before = Temporal.Now.instant();
    for (const model of [PRICED_MODEL, "no-such-model"]) {
      const mock = createMockProvider();
      mock.script({
        text: "x",
        toolCalls: [],
        usage: PRICED_USAGE,
        stopReason: "end_turn",
        respondedModel: model,
      });
      const provider = withProvenance(mock, buildCtx(tenantId), {
        tenantId,
        providerId: "mock",
        handlerName: `test:cost-${model}`,
      });
      await provider.chat(REQUEST);
    }
    const after = Temporal.Now.instant();

    const payloads = await callsRecorded(tenantId);
    const priced = payloads.find((p) => p["respondedModel"] === PRICED_MODEL);
    const unpriced = payloads.find((p) => p["respondedModel"] === "no-such-model");
    expect(pricesBetween(before, after)).toContain(costOf(priced));
    expect(unpriced).toBeDefined();
    expect(unpriced).not.toHaveProperty("costUsd");
  });

  test("a stream aborted after its usage arrived records the cost of that usage", async () => {
    const tenantId = testTenantId(855);
    const abortable: LLMProvider = {
      id: "abortable-usage",
      displayName: "Abortable Usage",
      capabilities: {
        efforts: [],
        maxOutputTokens: 64_000,
        maxNonStreamingOutputTokens: 64_000,
        inputMimeTypes: [],
        toolUse: false,
        forcedToolChoice: false,
        streaming: true,
      },
      chat: async () => {
        throw new Error("not used in this test");
      },
      chatStream: async function* () {
        yield { kind: "usage", usage: PRICED_USAGE };
        yield { kind: "text", text: "partial" };
        yield { kind: "text", text: "more" };
      },
    };
    const provider = withProvenance(abortable, buildCtx(tenantId), {
      tenantId,
      providerId: "abortable-usage",
      requestedModel: PRICED_MODEL,
      handlerName: "test:cost-stream-aborted",
    });
    if (!provider.chatStream) throw new Error("expected chatStream to be present");

    const before = Temporal.Now.instant();
    for await (const delta of provider.chatStream(REQUEST)) {
      if (delta.kind === "text") break;
    }
    const after = Temporal.Now.instant();

    const payloads = await callsRecorded(tenantId);
    expect(payloads).toHaveLength(1);
    expect(payloads[0]?.["stopReason"]).toBe("aborted");
    expect(payloads[0]?.["usage"]).toEqual(PRICED_USAGE);
    expect(pricesBetween(before, after)).toContain(costOf(payloads[0]));
  });

  test("a failed call without usage has no price, one that was never sent costs 0", async () => {
    const tenantId = testTenantId(871);
    const failures = [new Error("upstream 500"), new ProviderCallNotSentError("deadline")];
    for (const failure of failures) {
      const failing: LLMProvider = {
        ...createMockProvider(),
        chat: async () => {
          throw failure;
        },
      };
      const provider = withProvenance(failing, buildCtx(tenantId), {
        tenantId,
        providerId: "mock",
        requestedModel: PRICED_MODEL,
        handlerName: `test:cost-failed-${failure.name}`,
      });
      await expect(provider.chat(REQUEST)).rejects.toBe(failure);
    }

    const payloads = await callsRecorded(tenantId);
    const sent = payloads.find((p) => p["handlerName"] === "test:cost-failed-Error");
    const unsent = payloads.find(
      (p) => p["handlerName"] === "test:cost-failed-ProviderCallNotSentError",
    );
    expect(sent).toBeDefined();
    expect(sent).not.toHaveProperty("costUsd");
    expect(costOf(unsent)).toBe(0);
  });

  describe("connection fetch", () => {
    const FINGERPRINT = { promptVersion: "v1", inputHash: "0123456789abcdef" };

    function record(tenantId: TenantId, name: string, outcome: ConnectionFetchOutcome) {
      return recordConnectionFetchCall(
        buildCtx(tenantId),
        {
          tenantId,
          providerId: "connection-fetch",
          requestedModel: PRICED_MODEL,
          handlerName: `test:cost-fetch-${name}`,
        },
        generateId(),
        generateId(),
        FINGERPRINT,
        5,
        outcome,
      );
    }

    test("the reported usage is priced from the price list", async () => {
      const tenantId = testTenantId(856);
      const before = Temporal.Now.instant();
      await record(tenantId, "usage", { kind: "success", usage: PRICED_USAGE });
      const after = Temporal.Now.instant();

      const payloads = await callsRecorded(tenantId);
      expect(payloads).toHaveLength(1);
      expect(pricesBetween(before, after)).toContain(costOf(payloads[0]));
    });

    test("a provider-reported cost wins over the price list", async () => {
      const tenantId = testTenantId(857);
      await record(tenantId, "reported", {
        kind: "success",
        usage: PRICED_USAGE,
        reportedCostUsd: 0.42,
      });

      const payloads = await callsRecorded(tenantId);
      expect(payloads[0]?.["reportedCostUsd"]).toBe(0.42);
      expect(payloads[0]?.["costUsd"]).toBe(0.42);
    });

    test("an aborted fetch that reported usage records its cost", async () => {
      const tenantId = testTenantId(858);
      await record(tenantId, "aborted", {
        kind: "aborted",
        streamed: true,
        reportedCostUsd: 0.1,
      });

      const payloads = await callsRecorded(tenantId);
      expect(payloads[0]?.["stopReason"]).toBe("aborted");
      expect(payloads[0]?.["costUsd"]).toBe(0.1);
    });
  });
});

describe("chatStream", () => {
  test("a stream that runs to done records one ai-call event with the same fields as chat", async () => {
    const tenantId = testTenantId(809);
    const ctx = buildCtx(tenantId);
    const mock = createMockProvider();
    mock.script({
      text: "streamed answer",
      toolCalls: [],
      usage: { inputTokens: 12, outputTokens: 34 },
      stopReason: "end_turn",
      respondedModel: "claude-mock-stream",
    });
    const provider = withProvenance(mock, ctx, {
      tenantId,
      providerId: "mock",
      handlerName: "test:stream-success",
    });
    if (!provider.chatStream) throw new Error("expected chatStream to be present");

    const deltas: ChatStreamDelta[] = [];
    for await (const delta of provider.chatStream(REQUEST)) {
      deltas.push(delta);
    }

    const done = deltas.find((d) => d.kind === "done");
    if (done?.kind !== "done") throw new Error("expected a done delta");
    expect(done.response.callId).toEqual(expect.any(String));
    expect(done.response.runId).toBe(done.response.callId);

    const payloads = await callsRecorded(tenantId);
    expect(payloads).toHaveLength(1);
    expect(payloads[0]?.["usage"]).toEqual({ inputTokens: 12, outputTokens: 34 });
    expect(payloads[0]?.["respondedModel"]).toBe("claude-mock-stream");
    expect(payloads[0]?.["promptVersion"]).toMatch(/^[0-9a-f]{12}$/);
    expect(payloads[0]?.["runId"]).toBe(done.response.runId);
    expect(payloads[0]?.["stopReason"]).toBe("end_turn");
  });

  test("a chatStream call inside withAiRun shares its runId with a sibling chat call", async () => {
    const tenantId = testTenantId(813);
    const ctx = buildCtx(tenantId);
    const mock = createMockProvider();
    const provider = withProvenance(mock, ctx, {
      tenantId,
      providerId: "mock",
      handlerName: "test:stream-run-scope",
    });
    if (!provider.chatStream) throw new Error("expected chatStream to be present");
    const chatStream = provider.chatStream;

    const { scopedRunId, streamRunId, chatRunId } = await withAiRun(async () => {
      const deltas: ChatStreamDelta[] = [];
      for await (const delta of chatStream(REQUEST)) {
        deltas.push(delta);
      }
      const done = deltas.find((d) => d.kind === "done");
      if (done?.kind !== "done") throw new Error("expected a done delta");

      const chatResponse = await provider.chat(REQUEST);

      return {
        scopedRunId: currentAiRunId(),
        streamRunId: done.response.runId,
        chatRunId: chatResponse.runId,
      };
    });

    expect(scopedRunId).toEqual(expect.any(String));
    expect(streamRunId).toBe(scopedRunId);
    expect(chatRunId).toBe(scopedRunId);

    const payloads = await callsRecorded(tenantId);
    expect(payloads).toHaveLength(2);
    for (const payload of payloads) {
      expect(payload["runId"]).toBe(scopedRunId);
    }
  });

  // Breaking a for-await loop makes the JS runtime call the generator's
  // .return() at the suspended yield — a return completion, not a throw —
  // so it runs the `finally` block instead of `catch`, recording one
  // aborted-stopReason event, with the tokens already spent on the partial
  // stream (estimated when the provider reported none).
  test("a consumer that stops iterating before the done delta records one event with stopReason aborted", async () => {
    const tenantId = testTenantId(810);
    const ctx = buildCtx(tenantId);
    const mock = createMockProvider();
    mock.script({
      text: "a somewhat longer streamed answer so there is more than one text delta to break after",
      toolCalls: [],
      usage: { inputTokens: 50, outputTokens: 80 },
      stopReason: "end_turn",
    });
    const provider = withProvenance(mock, ctx, {
      tenantId,
      providerId: "mock",
      handlerName: "test:stream-consumer-break",
    });
    if (!provider.chatStream) throw new Error("expected chatStream to be present");

    for await (const delta of provider.chatStream(REQUEST)) {
      if (delta.kind === "text") break;
    }

    const payloads = await callsRecorded(tenantId);
    expect(payloads).toHaveLength(1);
    expect(payloads[0]?.["stopReason"]).toBe("aborted");
    // No usage delta was reported, so the tokens spent on the partial stream are estimated.
    expect(payloads[0]?.["usageEstimated"]).toBe(true);
    expect(payloads[0]?.["usage"]).toMatchObject({ inputTokens: expect.any(Number) });
  });

  test("a provider that throws mid-stream still records an event with stopReason error", async () => {
    const tenantId = testTenantId(811);
    const ctx = buildCtx(tenantId);
    const failure = new Error("stream exploded");
    failure.name = "StreamTimeoutError";
    const flaky: LLMProvider = {
      id: "flaky-stream",
      displayName: "Flaky Stream",
      capabilities: {
        efforts: [],
        maxOutputTokens: 64_000,
        maxNonStreamingOutputTokens: 64_000,
        inputMimeTypes: [],
        toolUse: false,
        forcedToolChoice: false,
        streaming: true,
      },
      chat: async () => {
        throw new Error("not used in this test");
      },
      chatStream: async function* () {
        yield { kind: "text", text: "partial" };
        throw failure;
      },
    };
    const provider = withProvenance(flaky, ctx, {
      tenantId,
      providerId: "flaky-stream",
      handlerName: "test:stream-provider-throws",
    });
    if (!provider.chatStream) throw new Error("expected chatStream to be present");
    const chatStream = provider.chatStream;

    const iterate = async () => {
      for await (const _delta of chatStream(REQUEST)) {
        // drain
      }
    };
    await expect(iterate()).rejects.toBe(failure);

    const payloads = await callsRecorded(tenantId);
    expect(payloads).toHaveLength(1);
    expect(payloads[0]?.["stopReason"]).toBe("error");
    expect(payloads[0]?.["errorKind"]).toBe("StreamTimeoutError");
  });

  test("a mid-stream failure records the reported usage and hands it to the caller on the error", async () => {
    const tenantId = testTenantId(880);
    const ctx = buildCtx(tenantId);
    const failure = new Error("connection reset");
    const flaky: LLMProvider = {
      id: "flaky-usage",
      displayName: "Flaky Usage",
      capabilities: {
        efforts: [],
        maxOutputTokens: 64_000,
        maxNonStreamingOutputTokens: 64_000,
        inputMimeTypes: [],
        toolUse: false,
        forcedToolChoice: false,
        streaming: true,
      },
      chat: async () => {
        throw new Error("not used in this test");
      },
      chatStream: async function* () {
        yield { kind: "text", text: "partial" };
        yield { kind: "usage", usage: { inputTokens: 31, outputTokens: 4 } };
        throw failure;
      },
    };
    const provider = withProvenance(flaky, ctx, {
      tenantId,
      providerId: "flaky-usage",
      handlerName: "test:stream-usage-on-error",
    });
    if (!provider.chatStream) throw new Error("expected chatStream to be present");
    const chatStream = provider.chatStream;

    const iterate = async () => {
      for await (const _delta of chatStream(REQUEST)) {
        // drain
      }
    };
    await expect(iterate()).rejects.toBe(failure);

    expect(failure).toMatchObject({ usage: { inputTokens: 31, outputTokens: 4 } });
    const payloads = await callsRecorded(tenantId);
    expect(payloads[0]?.["usage"]).toEqual({ inputTokens: 31, outputTokens: 4 });
  });

  test("the streamed prompt marker never reaches the recorded payload", async () => {
    const tenantId = testTenantId(812);
    const ctx = buildCtx(tenantId);
    const mock = createMockProvider();
    const marker = "SECRET-STREAM-MARKER";
    mock.script({
      text: "reply",
      toolCalls: [],
      usage: { inputTokens: 1, outputTokens: 1 },
      stopReason: "end_turn",
    });
    const provider = withProvenance(mock, ctx, {
      tenantId,
      providerId: "mock",
      handlerName: "test:stream-no-content",
    });
    if (!provider.chatStream) throw new Error("expected chatStream to be present");

    for await (const _delta of provider.chatStream({
      cacheable: [{ role: "system", content: `system prompt with ${marker}` }],
      messages: [{ role: "user", content: `user turn with ${marker}` }],
    })) {
      // drain
    }

    const payloads = await callsRecorded(tenantId);
    expect(payloads).toHaveLength(1);
    expect(JSON.stringify(payloads[0])).not.toContain(marker);
  });
});

// Real dispatcher + real ai-foundation feature (not a hand-fed ctx) so
// ctx.obs.metricsFor resolves against an actually-registered metric instead of
// bridgeStub's noop — proves the r.metric("provenance_drop_total", ...)
// registration in feature.ts and the ctx.obs.metricsFor("ai-foundation").inc(...)
// call in provenance.ts's catch actually wire up end to end.
describe("provenance-drop metric (ctx.obs.metricsFor)", () => {
  const dropProbeFeature = defineFeature("provenance-drop-test", (r) => {
    r.writeHandler({
      name: "call",
      schema: z.object({}),
      handler: async (_event, ctx) => {
        const tenantId = ctx.user.tenantId;
        const brokenDb = unusableDb(tenantId);
        // Only db/db.outsideTransaction are swapped; the rest is the real
        // dispatcher-built ctx (including the real ctx.obs.metricsFor).
        const brokenCtx: ProvenanceContext = {
          ...ctx,
          db: attachOutsideTransaction(brokenDb, brokenDb),
        };
        const provider = withProvenance(createMockProvider(), brokenCtx, {
          tenantId,
          providerId: "mock",
          handlerName: "test:provenance-drop-metric",
        });
        const response = await provider.chat(REQUEST);
        return { isSuccess: true, data: { callId: response.callId } };
      },
      access: {
        openToAll: {
          reason: "provenance drop-metric test handler, called only by the test user",
        },
      },
    });
    r.writeHandler({
      name: "call-ok",
      schema: z.object({}),
      handler: async (_event, ctx) => {
        const tenantId = ctx.user.tenantId;
        const provider = withProvenance(createMockProvider(), ctx, {
          tenantId,
          providerId: "mock",
          handlerName: "test:provenance-drop-metric-ok",
        });
        const response = await provider.chat(REQUEST);
        return { isSuccess: true, data: { callId: response.callId } };
      },
      access: {
        openToAll: {
          reason: "provenance drop-metric test handler, called only by the test user",
        },
      },
    });
  });

  let dropStack: TestStack;
  let recorder: RecordingProvider;

  beforeAll(async () => {
    recorder = createRecordingProvider();
    dropStack = await setupAppTestStack(
      [createConfigFeature(), aiFoundationFeature, dropProbeFeature],
      { includeBundled: false, observability: recorder },
    );
  });

  afterAll(async () => {
    await dropStack.cleanup();
  });

  beforeEach(() => {
    // recorder accumulates across the whole describe block with no implicit
    // reset — start every test from a clean slate so ordering can't matter.
    recorder.reset();
  });

  test("increments ai-foundation's provenance_drop_total when the event-store append fails, and the chat call still succeeds", async () => {
    const tenantId = testTenantId(820);
    const user = createTestUser({ tenantId });

    const res = await dropStack.http.command("provenance-drop-test:write:call", {}, user);
    expect(res.status).toBeLessThan(300);

    const dropEvents = recorder.metricEvents.filter(
      (e) => e.type === "counter.inc" && e.name === "kumiko_ai_foundation_provenance_drop_total",
    );
    expect(dropEvents).toHaveLength(1);
  });

  // A regression that moves ctx.obs.metricsFor(...).inc(...) out of the catch
  // and into the normal success path would still pass the test above (it
  // only checks the broken-append case) but a permanently incrementing
  // drop-counter is worthless as a "something is wrong" signal.
  test("does not increment provenance_drop_total when the event-store append succeeds", async () => {
    const tenantId = testTenantId(821);
    const user = createTestUser({ tenantId });

    const res = await dropStack.http.command("provenance-drop-test:write:call-ok", {}, user);
    expect(res.status).toBeLessThan(300);

    const dropEvents = recorder.metricEvents.filter(
      (e) => e.type === "counter.inc" && e.name === "kumiko_ai_foundation_provenance_drop_total",
    );
    expect(dropEvents).toHaveLength(0);
  });
});
