// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
// AI-call costs are queryable via the real
// `ai-foundation:query:ai-calls` handler, driven end-to-end through
// setupTestStack's dispatcher (real Postgres, real HTTP-shaped calls) — no
// createTestDispatcher, no hand-fed context.
//
// The mock provider's `chat` echoes a JSON "directive" the test sends as the
// user message, so each test controls exactly what usage/respondedModel/
// reportedCostUsd a call produces without touching provenance.ts. The
// `cacheable` block's marker text drives the (otherwise opaque) promptVersion
// hash — tests read the real hash back off the recorded event and use that
// exact value as the query filter, rather than guessing at hashPromptVersion's
// algorithm.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import {
  ConfigHandlers,
  configValuesTable,
  createConfigAccessorFactory,
  createConfigFeature,
  createConfigResolver,
} from "@cosmicdrift/kumiko-bundled-features/config";
import {
  createSecretsContext,
  createSecretsFeature,
  tenantSecretsTable,
} from "@cosmicdrift/kumiko-bundled-features/secrets";
import { createTenantFeature, tenantEntity } from "@cosmicdrift/kumiko-bundled-features/tenant";
import { setupAppTestStack } from "@cosmicdrift/kumiko-dev-server/testing";
import {
  createTenantDb,
  type EntityTableMeta,
  type SchemaTable,
  type SelectOptions,
  transaction,
  type WhereObject,
} from "@cosmicdrift/kumiko-framework/db";
import {
  defineFeature,
  defineWriteHandler,
  type EscapeHatchUseEvent,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  append,
  runSeedWritesAt,
  SEED_MODE_ENV,
  streamAllEventsByType,
} from "@cosmicdrift/kumiko-framework/event-store";
import { createEnvMasterKeyProvider } from "@cosmicdrift/kumiko-framework/secrets";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { generateId } from "@cosmicdrift/kumiko-framework/utils";
import {
  createMutableMasterKeyProvider,
  createTestEnvelopeCipher,
  type MutableMasterKeyProvider,
  withEnv,
} from "@cosmicdrift/kumiko-testing/helpers";
import {
  drainEventConsumers,
  type TestStack,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import * as z from "zod";
import {
  aiFoundationFeature,
  createLLMProviderForTenant,
  type LLMProviderPlugin,
  singleModelPlugin,
} from "../../feature.ts";
import {
  type AiCallsFollowUpPage,
  type AiCallsQueryResult,
  type AiCallsReads,
  queryAiCalls,
  sumAiCallUsage,
} from "../query-ai-calls.ts";
import { AI_EFFORTS, type TokenUsage } from "../types.ts";

const AI_CALLS_PROJECTION_CONSUMER = "ai-foundation:projection:ai-calls";

function drainAiCallsProjection() {
  return drainEventConsumers(stack, [AI_CALLS_PROJECTION_CONSUMER]);
}

// Drains first: every read in this file must see the calls written so far.
function readsOf(current: TestStack, tenantId: string): AiCallsReads {
  const tenantDb = createTenantDb({ db: current.db, tenantId });
  return {
    selectMany: async <T = Record<string, unknown>>(
      table: SchemaTable | EntityTableMeta,
      where?: WhereObject,
      options?: SelectOptions,
    ) => {
      await drainAiCallsProjection();
      return tenantDb.selectMany<T>(table, where, options);
    },
    aggregate: async (table, spec, where) => {
      await drainAiCallsProjection();
      return tenantDb.aggregate(table, spec, where);
    },
  };
}

async function queryOkDrained<T>(...args: Parameters<TestStack["http"]["queryOk"]>): Promise<T> {
  await drainAiCallsProjection();
  return stack.http.queryOk<T>(...args);
}

async function queryErrDrained(...args: Parameters<TestStack["http"]["queryErr"]>) {
  await drainAiCallsProjection();
  return stack.http.queryErr(...args);
}

const AI_CALLS_QN = "ai-foundation:query:ai-calls";
const CALL_HANDLER_QN = "test-ai-calls:write:call";
const AI_CALL_AGGREGATE_TYPE = "ai-call";

type MockChatDirective = {
  readonly usage: TokenUsage;
  readonly respondedModel?: string;
  readonly reportedCostUsd?: number;
};

const mockLlmFeature = defineFeature("test-ai-calls-llm", (r) => {
  r.requires({ features: ["ai-foundation"] });
  const plugin: LLMProviderPlugin = singleModelPlugin({
    id: "mock",
    displayName: "Mock",
    capabilities: {
      efforts: ["low", "medium", "high"],
      maxOutputTokens: 64_000,
      maxNonStreamingOutputTokens: 64_000,
      inputMimeTypes: [],
      toolUse: false,
      forcedToolChoice: false,
      streaming: false,
    },
    chat: async (request) => {
      const raw = request.messages[0]?.content;
      const directive = JSON.parse(typeof raw === "string" ? raw : "{}") as MockChatDirective;
      return {
        text: "",
        toolCalls: [],
        usage: directive.usage,
        stopReason: "end_turn",
        ...(directive.respondedModel !== undefined && {
          respondedModel: directive.respondedModel,
        }),
        ...(directive.reportedCostUsd !== undefined && {
          reportedCostUsd: directive.reportedCostUsd,
        }),
      };
    },
  });
  r.applyExtension({ name: "llmProvider", entity: "mock", ...plugin });
});

const testProbeFeature = defineFeature("test-ai-calls", (r) => {
  r.requires({ features: ["config"] });
  r.writeHandler(
    defineWriteHandler({
      name: "call",
      schema: z.object({
        cacheableMarker: z.string(),
        effort: z.enum(AI_EFFORTS).optional(),
        maxTokens: z.number().int().optional(),
        directive: z.object({
          usage: z.object({
            inputTokens: z.number(),
            outputTokens: z.number(),
            cacheCreationInputTokens: z.number().optional(),
            cacheReadInputTokens: z.number().optional(),
          }),
          respondedModel: z.string().optional(),
          reportedCostUsd: z.number().optional(),
        }),
      }),
      access: { roles: ["TenantAdmin", "SystemAdmin"] },
      handler: async (event, ctx) => {
        const provider = await createLLMProviderForTenant(
          ctx,
          event.user.tenantId,
          CALL_HANDLER_QN,
        );
        await provider.chat({
          cacheable: [{ role: "system", content: event.payload.cacheableMarker }],
          messages: [{ role: "user", content: JSON.stringify(event.payload.directive) }],
          ...(event.payload.effort !== undefined && { effort: event.payload.effort }),
          ...(event.payload.maxTokens !== undefined && { maxTokens: event.payload.maxTokens }),
        });
        return { isSuccess: true, data: {} };
      },
    }),
  );
});

let stack: TestStack;
const auditEvents: EscapeHatchUseEvent[] = [];
let providerRef: MutableMasterKeyProvider;

const testEncryptionKey = randomBytes(32).toString("base64");

beforeAll(async () => {
  const encryption = createTestEnvelopeCipher(testEncryptionKey);
  const resolver = createConfigResolver({ cipher: encryption });

  const initialKp = createEnvMasterKeyProvider({
    env: {
      KUMIKO_SECRETS_MASTER_KEY_V1: randomBytes(32).toString("base64"),
      KUMIKO_SECRETS_MASTER_KEY_CURRENT_VERSION: "1",
    },
  });
  providerRef = createMutableMasterKeyProvider(initialKp);

  stack = await setupAppTestStack(
    [
      createConfigFeature(),
      createTenantFeature(),
      createSecretsFeature(),
      aiFoundationFeature,
      mockLlmFeature,
      testProbeFeature,
    ],
    {
      includeBundled: false,
      masterKeyProvider: providerRef,
      extraContext: ({ db, registry }) => ({
        configResolver: resolver,
        configEncryption: encryption,
        configAccessorFactory: createConfigAccessorFactory(registry, resolver),
        secrets: createSecretsContext({ db, registry, masterKeyProvider: providerRef }),
        _escapeHatchAuditSink: async (event: EscapeHatchUseEvent) => {
          auditEvents.push(event);
        },
      }),
    },
  );

  await unsafeCreateEntityTable(stack.db, tenantEntity);
  await unsafePushTables(stack.db, {
    configValuesTable,
    tenant_secrets: tenantSecretsTable,
  });
});

afterAll(async () => {
  await stack.cleanup();
});

function adminFor(tenantNumber: number) {
  return createTestUser({
    id: tenantNumber,
    tenantId: testTenantId(tenantNumber),
    roles: ["TenantAdmin", "SystemAdmin"],
  });
}

function tenantAdminOnlyFor(tenantNumber: number) {
  return createTestUser({
    id: tenantNumber,
    tenantId: testTenantId(tenantNumber),
    roles: ["TenantAdmin"],
  });
}

async function setConfig(admin: ReturnType<typeof adminFor>, key: string, value: unknown) {
  await stack.http.writeOk(ConfigHandlers.set, { key, value }, admin);
}

async function makeCall(
  admin: ReturnType<typeof adminFor>,
  cacheableMarker: string,
  directive: MockChatDirective,
) {
  await stack.http.writeOk(CALL_HANDLER_QN, { cacheableMarker, directive }, admin);
}

function windowAroundNow(): { from: string; to: string } {
  return {
    from: new Date(Date.now() - 5 * 60_000).toISOString(),
    to: new Date(Date.now() + 5 * 60_000).toISOString(),
  };
}

async function appendCallAt(admin: ReturnType<typeof adminFor>, at: Temporal.Instant) {
  const callId = generateId();
  await withEnv({ [SEED_MODE_ENV]: "1" }, () =>
    runSeedWritesAt(at, () =>
      transaction(stack.db, async (tx) => {
        await append(tx, {
          aggregateId: callId,
          aggregateType: AI_CALL_AGGREGATE_TYPE,
          tenantId: admin.tenantId,
          expectedVersion: 0,
          type: "ai-foundation:ai-call-recorded",
          payload: {
            providerId: "mock",
            handlerName: "timed",
            runId: "timed-run",
            promptVersion: "timed-version",
            stopReason: "end_turn",
          },
          metadata: { userId: admin.id },
        });
      }),
    ),
  );
  return callId;
}

async function appendCallsSecondsAgo(admin: ReturnType<typeof adminFor>, secondsAgo: number[]) {
  const now = Temporal.Now.instant();
  const callIds: string[] = [];
  for (const seconds of secondsAgo) {
    callIds.push(await appendCallAt(admin, now.subtract({ seconds })));
  }
  return { now, callIds };
}

describe("ai-foundation:query:ai-calls", () => {
  test("shows the requested and applied effort and maxTokens of a clamped call", async () => {
    const admin = adminFor(702);
    await setConfig(admin, "ai-foundation:config:text-connection", "mock");

    await stack.http.writeOk(
      CALL_HANDLER_QN,
      {
        cacheableMarker: "marker-clamp",
        effort: "xhigh",
        maxTokens: 999_999,
        directive: { usage: { inputTokens: 1, outputTokens: 1 }, respondedModel: "clamp-model" },
      },
      admin,
    );

    const { from, to } = windowAroundNow();
    const result = await queryOkDrained<AiCallsQueryResult>(AI_CALLS_QN, { from, to }, admin);
    const row = result.rows.find((r) => r.respondedModel === "clamp-model");
    expect(row).toMatchObject({
      requestedEffort: "xhigh",
      appliedEffort: "high",
      requestedMaxTokens: 999_999,
      appliedMaxTokens: 64_000,
      streamed: false,
    });
  });

  test("prices a call from the dated pricing table using the call's own created_at", async () => {
    const admin = adminFor(701);
    await setConfig(admin, "ai-foundation:config:text-connection", "mock");

    await makeCall(admin, "marker-701", {
      usage: { inputTokens: 1_000_000, outputTokens: 1_000_000 },
      respondedModel: "claude-sonnet-4-6",
    });

    const { from, to } = windowAroundNow();
    const result = await queryOkDrained<AiCallsQueryResult>(AI_CALLS_QN, { from, to }, admin);
    const row = result.rows.find((r) => r.respondedModel === "claude-sonnet-4-6");
    // sonnet: $3/M input + $15/M output, 1M tokens each → $18
    expect(row?.costUsd).toBeCloseTo(18, 6);
    expect(result.aggregate.callsWithoutPrice).toBe(0);
    // createdAt is a parsable ISO-8601 UTC string (SQL-projected, not a JS Date) —
    // resolvePricing compares it via Date.parse.
    expect(row?.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    expect(Number.isNaN(Date.parse(row?.createdAt ?? ""))).toBe(false);
  });

  test("prices Anthropic dated respondedModel snapshots (not only aliases)", async () => {
    const admin = adminFor(7011);
    await setConfig(admin, "ai-foundation:config:text-connection", "mock");

    await makeCall(admin, "marker-7011", {
      usage: { inputTokens: 1_000_000, outputTokens: 1_000_000 },
      respondedModel: "claude-sonnet-4-6-20260615",
    });

    const { from, to } = windowAroundNow();
    const result = await queryOkDrained<AiCallsQueryResult>(AI_CALLS_QN, { from, to }, admin);
    const row = result.rows.find((r) => r.respondedModel === "claude-sonnet-4-6-20260615");
    expect(row?.costUsd).toBeCloseTo(18, 6);
    expect(result.aggregate.callsWithoutPrice).toBe(0);
  });

  test("reportedCostUsd wins outright — the pricing table is never consulted", async () => {
    const admin = adminFor(702);
    await setConfig(admin, "ai-foundation:config:text-connection", "mock");

    await makeCall(admin, "marker-702", {
      usage: { inputTokens: 1_000_000, outputTokens: 1_000_000 },
      respondedModel: "claude-sonnet-4-6",
      reportedCostUsd: 12345.67,
    });

    const { from, to } = windowAroundNow();
    const result = await queryOkDrained<AiCallsQueryResult>(AI_CALLS_QN, { from, to }, admin);
    const row = result.rows.find((r) => r.reportedCostUsd === 12345.67);
    // Pricing-table math for this usage would be $18 — reportedCostUsd overrides it.
    expect(row?.costUsd).toBe(12345.67);
  });

  test("an unpriced model lands in callsWithoutPrice, never summed as $0", async () => {
    const admin = adminFor(703);
    await setConfig(admin, "ai-foundation:config:text-connection", "mock");

    await makeCall(admin, "marker-703", {
      usage: { inputTokens: 500, outputTokens: 500 },
      respondedModel: "mystery-model-not-in-pricing-table",
    });

    const { from, to } = windowAroundNow();
    const result = await queryOkDrained<AiCallsQueryResult>(AI_CALLS_QN, { from, to }, admin);
    const row = result.rows.find((r) => r.respondedModel === "mystery-model-not-in-pricing-table");
    expect(row?.costUsd).toBeNull();
    expect(result.aggregate.callsWithoutPrice).toBeGreaterThanOrEqual(1);
  });

  test("blast radius: filtering by one promptVersion returns exactly that call's hits", async () => {
    const admin = adminFor(704);
    await setConfig(admin, "ai-foundation:config:text-connection", "mock");

    await makeCall(admin, "blast-a-704", {
      usage: { inputTokens: 111, outputTokens: 22 },
      respondedModel: "claude-haiku-4-5",
    });
    await makeCall(admin, "blast-b-704", {
      usage: { inputTokens: 333, outputTokens: 44 },
      respondedModel: "claude-haiku-4-5",
    });

    const events = await Array.fromAsync(streamAllEventsByType(stack.db, AI_CALL_AGGREGATE_TYPE));
    const tenantEvents = events.filter((e) => e.tenantId === admin.tenantId);
    const eventA = tenantEvents.find(
      (e) => e.payload["providerId"] === "mock" && matchesUsage(e, 111),
    );
    expect(eventA?.payload["promptVersion"]).toMatch(/^[0-9a-f]{12}$/);
    const promptVersionA = String(eventA?.payload["promptVersion"]);

    const { from, to } = windowAroundNow();
    const result = await queryOkDrained<AiCallsQueryResult>(
      AI_CALLS_QN,
      { from, to, promptVersion: promptVersionA },
      admin,
    );

    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]?.usage?.inputTokens).toBe(111);
  });

  test("tenant isolation: tenant A cannot see tenant B's calls without an explicit SystemAdmin override", async () => {
    const adminA = adminFor(705);
    const adminB = adminFor(706);
    await setConfig(adminA, "ai-foundation:config:text-connection", "mock");
    await setConfig(adminB, "ai-foundation:config:text-connection", "mock");

    await makeCall(adminA, "marker-705", {
      usage: { inputTokens: 10, outputTokens: 10 },
      respondedModel: "claude-haiku-4-5",
    });
    await makeCall(adminB, "marker-706", {
      usage: { inputTokens: 20, outputTokens: 20 },
      respondedModel: "claude-haiku-4-5",
    });

    const { from, to } = windowAroundNow();
    const resultA = await queryOkDrained<AiCallsQueryResult>(AI_CALLS_QN, { from, to }, adminA);
    expect(resultA.rows.every((r) => r.usage?.inputTokens !== 20)).toBe(true);

    const resultB = await queryOkDrained<AiCallsQueryResult>(AI_CALLS_QN, { from, to }, adminB);
    expect(resultB.rows.every((r) => r.usage?.inputTokens !== 10)).toBe(true);

    // Explicit cross-tenant override — SystemAdmin only.
    const overrideResult = await queryOkDrained<AiCallsQueryResult>(
      AI_CALLS_QN,
      { from, to, tenantIdOverride: adminB.tenantId },
      adminA,
    );
    expect(overrideResult.rows.some((r) => r.usage?.inputTokens === 20)).toBe(true);

    // Same override attempted by a TenantAdmin-only user (no SystemAdmin) → denied.
    const tenantAdminOnly = tenantAdminOnlyFor(705);
    const err = await queryErrDrained(
      AI_CALLS_QN,
      { from, to, tenantIdOverride: adminB.tenantId },
      tenantAdminOnly,
    );
    expect(err.httpStatus).toBe(403);
  });

  test("only a tenantIdOverride read is audited as a cross-tenant-read of the caller", async () => {
    // The report window dedups per actor, so these admins are used by no other test.
    const reader = adminFor(7091);
    const otherTenant = adminFor(7092);
    const { from, to } = windowAroundNow();
    const ownTenantReads = () =>
      auditEvents.filter((e) => e.kind === "cross-tenant-read" && e.handler === AI_CALLS_QN);

    auditEvents.length = 0;
    await queryOkDrained(AI_CALLS_QN, { from, to }, reader);
    expect(ownTenantReads()).toEqual([]);

    await queryOkDrained(AI_CALLS_QN, { from, to, tenantIdOverride: otherTenant.tenantId }, reader);
    expect(ownTenantReads()).toHaveLength(1);
    expect(ownTenantReads()[0]).toMatchObject({
      handler: AI_CALLS_QN,
      tenantId: reader.tenantId,
      actor: reader.id,
      reason: expect.stringContaining("ai-calls reads read_ai_calls"),
    });
  });

  test("rejects from > to and windows wider than 92 days", async () => {
    const admin = adminFor(708);
    const inverted = await queryErrDrained(
      AI_CALLS_QN,
      {
        from: "2025-06-01T00:00:00.000Z",
        to: "2025-01-01T00:00:00.000Z",
      },
      admin,
    );
    expect(inverted.httpStatus).toBe(400);

    const tooWide = await queryErrDrained(
      AI_CALLS_QN,
      {
        from: "2024-01-01T00:00:00.000Z",
        to: "2025-01-01T00:00:00.000Z",
      },
      admin,
    );
    expect(tooWide.httpStatus).toBe(400);
  });

  test("a payload that doesn't match the writer's schema is counted, not dropped silently or crashed on", async () => {
    const admin = adminFor(707);
    await setConfig(admin, "ai-foundation:config:text-connection", "mock");

    await makeCall(admin, "marker-707", {
      usage: { inputTokens: 5, outputTokens: 5 },
      respondedModel: "claude-haiku-4-5",
    });

    // Simulates a broken/old writer's event — missing the required providerId.
    await append(stack.db, {
      aggregateId: generateId(),
      aggregateType: AI_CALL_AGGREGATE_TYPE,
      tenantId: admin.tenantId,
      expectedVersion: 0,
      type: "ai-foundation:ai-call-recorded",
      payload: { handlerName: "x", runId: "y", promptVersion: "z" },
      metadata: { userId: admin.id },
    });

    const { from, to } = windowAroundNow();
    const result = await queryOkDrained<AiCallsQueryResult>(AI_CALLS_QN, { from, to }, admin);

    expect(result.aggregate.malformedPayloadCount).toBe(1);
    expect(result.rows.some((r) => r.respondedModel === "claude-haiku-4-5")).toBe(true);
  });

  test("a token count no column can hold is dropped, later calls still reach the list", async () => {
    const admin = adminFor(708);
    await setConfig(admin, "ai-foundation:config:text-connection", "mock");

    for (const inputTokens of [3_000_000_000, 1.5]) {
      await append(stack.db, {
        aggregateId: generateId(),
        aggregateType: AI_CALL_AGGREGATE_TYPE,
        tenantId: admin.tenantId,
        expectedVersion: 0,
        type: "ai-foundation:ai-call-recorded",
        payload: {
          providerId: "mock",
          handlerName: "unstorable",
          runId: "r-708",
          promptVersion: "v",
          stopReason: "end_turn",
          usage: { inputTokens, outputTokens: 1 },
        },
        metadata: { userId: admin.id },
      });
    }
    await makeCall(admin, "marker-708", {
      usage: { inputTokens: 5, outputTokens: 5 },
      respondedModel: "claude-haiku-4-5",
    });

    const { from, to } = windowAroundNow();
    const result = await queryOkDrained<AiCallsQueryResult>(AI_CALLS_QN, { from, to }, admin);

    expect(result.aggregate.malformedPayloadCount).toBe(0);
    expect(result.rows.some((r) => r.respondedModel === "claude-haiku-4-5")).toBe(true);
    const unstorable = result.rows.filter((r) => r.handlerName === "unstorable");
    expect(unstorable.map((r) => r.inputTokens)).toEqual([null, null]);
  });

  test("the aggregate counts every call of the window, not just the page", async () => {
    const admin = adminFor(709);
    await setConfig(admin, "ai-foundation:config:text-connection", "mock");

    for (const inputTokens of [1, 10, 100]) {
      await makeCall(admin, `marker-709-${inputTokens}`, {
        usage: { inputTokens, outputTokens: 1 },
        respondedModel: "claude-haiku-4-5",
      });
    }

    const { from, to } = windowAroundNow();
    const result = await queryAiCalls(readsOf(stack, admin.tenantId), {
      tenantId: admin.tenantId,
      from,
      to,
      limit: 1,
    });

    expect(result.rows).toHaveLength(1);
    expect(result.nextCursor).not.toBeNull();
    expect(result.aggregate.callCount).toBe(3);
    expect(result.aggregate.inputTokens).toBe(111);
    expect(result.aggregate.outputTokens).toBe(3);
  });

  test("pages newest first through the cursor, every call exactly once", async () => {
    const admin = adminFor(710);
    await setConfig(admin, "ai-foundation:config:text-connection", "mock");

    for (let i = 1; i <= 5; i += 1) {
      await makeCall(admin, `marker-710-${i}`, {
        usage: { inputTokens: i, outputTokens: 1 },
        respondedModel: "claude-haiku-4-5",
      });
    }

    const { from, to } = windowAroundNow();
    const first = await queryOkDrained<AiCallsQueryResult>(
      AI_CALLS_QN,
      { from, to, limit: 2 },
      admin,
    );
    expect(first.rows.map((r) => r.inputTokens)).toEqual([5, 4]);
    expect(first.nextCursor).not.toBeNull();

    const seen = [...first.rows];
    let cursor = first.nextCursor;
    while (cursor !== null) {
      const page: AiCallsFollowUpPage = await queryOkDrained<AiCallsFollowUpPage>(
        AI_CALLS_QN,
        { from, to, limit: 2, cursor },
        admin,
      );
      seen.push(...page.rows);
      cursor = page.nextCursor;
    }

    expect(seen.map((r) => r.inputTokens)).toEqual([5, 4, 3, 2, 1]);
    expect(new Set(seen.map((r) => r.callId)).size).toBe(5);
  });

  test("pages through calls that share one created_at", async () => {
    const admin = adminFor(711);
    const callIds = [generateId(), generateId()];
    await transaction(stack.db, async (tx) => {
      for (const aggregateId of callIds) {
        await append(tx, {
          aggregateId,
          aggregateType: AI_CALL_AGGREGATE_TYPE,
          tenantId: admin.tenantId,
          expectedVersion: 0,
          type: "ai-foundation:ai-call-recorded",
          payload: {
            providerId: "mock",
            handlerName: "tie",
            runId: "tie-run",
            promptVersion: "tie-version",
            stopReason: "end_turn",
          },
          metadata: { userId: admin.id },
        });
      }
    });

    const { from, to } = windowAroundNow();
    const tied = await Array.fromAsync(streamAllEventsByType(stack.db, AI_CALL_AGGREGATE_TYPE));
    const tiedTimes = tied.filter((e) => callIds.includes(e.aggregateId)).map((e) => e.createdAt);
    expect(new Set(tiedTimes.map((t) => t.toString())).size).toBe(1);

    const seen: string[] = [];
    let cursor: string | null | undefined;
    do {
      const page: AiCallsFollowUpPage = await queryOkDrained<AiCallsFollowUpPage>(
        AI_CALLS_QN,
        { from, to, limit: 1, ...(cursor ? { cursor } : {}) },
        admin,
      );
      seen.push(...page.rows.map((r) => r.callId));
      cursor = page.nextCursor;
    } while (cursor);

    expect([...seen].sort()).toEqual([...callIds].sort());
  });

  test("rejects an invalid cursor with 400", async () => {
    const admin = adminFor(712);
    const { from, to } = windowAroundNow();
    const err = await queryErrDrained(AI_CALLS_QN, { from, to, cursor: "not-a-cursor" }, admin);
    expect(err.httpStatus).toBe(400);
  });

  test("a follow-up page skips the aggregate, the first page carries it", async () => {
    const admin = adminFor(721);
    await appendCallsSecondsAgo(admin, [30, 20, 10]);
    const { from, to } = windowAroundNow();

    const first = await queryOkDrained<AiCallsQueryResult>(
      AI_CALLS_QN,
      { from, to, limit: 2 },
      admin,
    );
    expect(first.aggregate.callCount).toBe(3);
    expect(first.nextCursor).not.toBeNull();

    const second = await queryOkDrained<AiCallsFollowUpPage>(
      AI_CALLS_QN,
      { from, to, limit: 2, cursor: first.nextCursor ?? undefined },
      admin,
    );
    expect(second.rows).toHaveLength(1);
    expect(second).not.toHaveProperty("aggregate");
  });

  test("a cursor newer than the window's end continues with the calls up to `to`", async () => {
    const admin = adminFor(722);
    const { now, callIds } = await appendCallsSecondsAgo(admin, [40, 30, 20, 10]);
    const from = now.subtract({ minutes: 5 }).toString();

    const first = await queryOkDrained<AiCallsQueryResult>(AI_CALLS_QN, { from, limit: 1 }, admin);
    expect(first.nextCursor).not.toBeNull();

    const narrowed = await queryOkDrained<AiCallsQueryResult>(
      AI_CALLS_QN,
      { from, to: now.subtract({ seconds: 15 }).toString(), cursor: first.nextCursor ?? undefined },
      admin,
    );
    expect(narrowed.rows.map((r) => r.callId)).toEqual(callIds.slice(0, 3).reverse());
    expect(narrowed.nextCursor).toBeNull();
  });

  test("a cursor older than the window's start yields an empty last page", async () => {
    const admin = adminFor(723);
    const { now } = await appendCallsSecondsAgo(admin, [40, 30, 20, 10]);

    const first = await queryOkDrained<AiCallsQueryResult>(
      AI_CALLS_QN,
      { from: now.subtract({ minutes: 5 }).toString(), limit: 1 },
      admin,
    );
    expect(first.nextCursor).not.toBeNull();

    const shifted = await queryOkDrained<AiCallsQueryResult>(
      AI_CALLS_QN,
      { from: now.subtract({ seconds: 5 }).toString(), cursor: first.nextCursor ?? undefined },
      admin,
    );
    expect(shifted.rows).toEqual([]);
    expect(shifted.nextCursor).toBeNull();
  });

  test("without `to` a call stamped ahead of the app clock stays in the window and survives a cursor page", async () => {
    const admin = adminFor(724);
    const now = Temporal.Now.instant();
    const aheadId = await appendCallAt(admin, now.add({ seconds: 30 }));
    const pastId = await appendCallAt(admin, now.subtract({ seconds: 10 }));

    const first = await queryOkDrained<AiCallsQueryResult>(AI_CALLS_QN, { limit: 1 }, admin);
    expect(first.rows.map((r) => r.callId)).toEqual([aheadId]);
    expect(first.nextCursor).not.toBeNull();

    const second = await queryOkDrained<AiCallsQueryResult>(
      AI_CALLS_QN,
      { limit: 1, cursor: first.nextCursor ?? undefined },
      admin,
    );
    expect(second.rows.map((r) => r.callId)).toEqual([pastId]);
  });

  test("without from/to the window defaults to the last 30 days", async () => {
    const admin = adminFor(713);
    await setConfig(admin, "ai-foundation:config:text-connection", "mock");

    await makeCall(admin, "marker-713", {
      usage: { inputTokens: 713, outputTokens: 1 },
      respondedModel: "claude-haiku-4-5",
    });

    const result = await queryOkDrained<AiCallsQueryResult>(AI_CALLS_QN, {}, admin);
    expect(result.rows[0]?.inputTokens).toBe(713);
  });
});

describe("sumAiCallUsage", () => {
  test("sums every call of the tenant's window across pages, cache tokens included", async () => {
    const admin = adminFor(730);
    const otherTenant = adminFor(731);
    for (const current of [admin, otherTenant]) {
      await setConfig(current, "ai-foundation:config:text-connection", "mock");
    }
    for (const n of [1, 2, 3]) {
      await makeCall(admin, `marker-730-${n}`, {
        usage: {
          inputTokens: n,
          outputTokens: 10 * n,
          cacheCreationInputTokens: 100 * n,
          cacheReadInputTokens: 1000 * n,
        },
        respondedModel: "claude-haiku-4-5",
      });
    }
    await makeCall(otherTenant, "marker-731", {
      usage: { inputTokens: 50_000, outputTokens: 50_000 },
      respondedModel: "claude-haiku-4-5",
    });
    await appendCallAt(admin, Temporal.Now.instant().subtract({ hours: 1 }));
    await append(stack.db, {
      aggregateId: generateId(),
      aggregateType: AI_CALL_AGGREGATE_TYPE,
      tenantId: admin.tenantId,
      expectedVersion: 0,
      type: "ai-foundation:ai-call-recorded",
      payload: { handlerName: "x", runId: "y", promptVersion: "z" },
      metadata: { userId: admin.id },
    });

    const sum = await sumAiCallUsage(readsOf(stack, admin.tenantId), {
      tenantId: admin.tenantId,
      ...windowAroundNow(),
    });

    expect(sum).toEqual({
      callCount: 3,
      inputTokens: 6,
      outputTokens: 60,
      cacheCreationInputTokens: 600,
      cacheReadInputTokens: 6000,
      malformedPayloadCount: 1,
    });
  });

  test("calls without cache tokens add zero to the cache sums", async () => {
    const admin = adminFor(732);
    await setConfig(admin, "ai-foundation:config:text-connection", "mock");
    for (const n of [1, 2, 3]) {
      await makeCall(admin, `marker-732-${n}`, {
        usage: { inputTokens: n, outputTokens: 0 },
        respondedModel: "claude-haiku-4-5",
      });
    }

    const sum = await sumAiCallUsage(readsOf(stack, admin.tenantId), {
      tenantId: admin.tenantId,
      ...windowAroundNow(),
    });

    expect(sum.callCount).toBe(3);
    expect(sum.inputTokens).toBe(6);
  });
});

function matchesUsage(
  event: { readonly payload: Record<string, unknown> },
  inputTokens: number,
): boolean {
  const usage = event.payload["usage"];
  if (typeof usage !== "object" || usage === null) return false;
  return (usage as { inputTokens?: unknown }).inputTokens === inputTokens;
}
