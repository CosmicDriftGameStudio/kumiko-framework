// Platform-key token metering, end to end: a real llmProvider plugin resolves
// its key through resolveProviderRoute (nothing is faked about the key
// source), real HTTP write handlers and a real job drive the calls, and the
// cap-counter row is read back over HTTP. The tier budget comes from a
// resolver wired into createAiFoundationFeature, set per test.

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import {
  CAP_TOLERANCES,
  CapCounterQueries,
  type CapToleranceProfileName,
  capReservationsTable,
  createCapCounterFeature,
  currentCalendarMonthStartIso,
} from "@cosmicdrift/kumiko-bundled-features/cap-counter";
import {
  ConfigHandlers,
  createConfigAccessorFactory,
  createConfigFeature,
  createConfigResolver,
} from "@cosmicdrift/kumiko-bundled-features/config";
import {
  createSecretsContext,
  createSecretsFeature,
} from "@cosmicdrift/kumiko-bundled-features/secrets";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { createSystemUser } from "@cosmicdrift/kumiko-framework/engine";
import { type StoredEvent, streamAllEventsByType } from "@cosmicdrift/kumiko-framework/event-store";
import {
  createNoopProvider,
  type MetricEvent,
  RecordingMeter,
} from "@cosmicdrift/kumiko-framework/observability";
import { createEnvMasterKeyProvider } from "@cosmicdrift/kumiko-framework/secrets";
import { createTestUser, TestUsers, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { setupTestStack, type TestStack } from "@cosmicdrift/kumiko-testing/stack";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import type { AiMeteringContext } from "../ai-provider-context.ts";
import { createAiFoundationFeature } from "../feature.ts";
import {
  currentIsoWeekStartIso,
  PLATFORM_TOKENS_CAP_NAME,
  type PlatformTokenBudget,
} from "../providers/platform-metering.ts";
import { MIN_OUTPUT_TOKENS } from "../providers/types.ts";
import { useLoopbackEndpointOptIn } from "../testing.ts";
import {
  CHAT_REQUEST,
  CREATE_TIER,
  connectOwnKey,
  createAnswerBarrier,
  meteredProviderFeature,
  PLATFORM_ANTHROPIC,
  PLATFORM_ANTHROPIC_KEY_QN,
  PLATFORM_KEY,
  PLATFORM_OPENAI_COMPAT,
  PLATFORM_OPENAI_COMPAT_KEY_QN,
  probeFeature,
  providerState,
  resetProviderState,
  systemProbeFeature,
  TENANT_KEY,
  TEXT_CONNECTION_QN,
  tierTable,
} from "./metering-test-fixtures.ts";

const PLATFORM_ENDPOINT_HANDLE = {
  name: "ai-foundation:config:platform-anthropic-endpoint",
  type: "text",
} as const;

const PARALLEL_CALLS = 6;

let stack: TestStack;
const metricEvents: MetricEvent[] = [];
const CROSSED_METRIC = "kumiko_ai_foundation_platform_budget_crossed_total";
const BLOCKED_METRIC = "kumiko_ai_foundation_platform_budget_blocked_total";

function budgetMetricCount(name: string, tenantNumber: number, threshold?: string): number {
  const tenantId = String(testTenantId(tenantNumber));
  return metricEvents.filter(
    (event) =>
      event.name === name &&
      event.labels?.["tenant_id"] === tenantId &&
      (threshold === undefined || event.labels?.["threshold"] === threshold),
  ).length;
}
const systemAdmin = TestUsers.systemAdmin;
const CHAT = "test-metering-probe:write:chat";
const CHAT_WITH = "test-metering-probe:write:chat-with";
const STREAM = "test-metering-probe:write:stream";
const STREAM_COLLECT = "test-metering-probe:write:stream-collect";
const CAPABILITIES = "test-metering-probe:write:capabilities";
const SETTLE_RESERVATION = "test-metering-probe:write:settle-reservation";
const SYSTEM_CHAT_FOR_TENANT = "test-metering-system-probe:write:chat-for-tenant";
const SYSTEM_CHAT_FOR_TENANT_THEN_FAIL =
  "test-metering-system-probe:write:chat-for-tenant-then-fail";
const CHAT_FOR_TENANT = "test-metering-probe:write:chat-for-tenant";
const SYSTEM_BOOKING_HANDLE_TIER_TENANTS =
  "test-metering-system-probe:write:booking-handle-tier-tenants";

const userOf = (n: number) => createTestUser({ id: n, tenantId: testTenantId(n), roles: ["User"] });
const adminOf = (n: number) =>
  createTestUser({ id: n + 1000, tenantId: testTenantId(n), roles: ["TenantAdmin"] });

const ONE_HOUR_SECONDS = 3600;
const inOneHourIso = () =>
  Temporal.Now.instant().add({ seconds: ONE_HOUR_SECONDS }).toString({ smallestUnit: "second" });

const defaultBudget = (): PlatformTokenBudget => ({
  limit: 50_000,
  periodStartIso: currentIsoWeekStartIso(),
  profile: "burstable",
  resetsAtIso: inOneHourIso(),
});

// Isolated per test: beforeEach resets it, tests replace it via setBudget.
const resolver: {
  budget: PlatformTokenBudget | undefined;
  seenTenantIds: (string | undefined)[];
  seenEndpointConfig: (string | undefined)[];
  seenOutsideTransactionHandles: boolean[];
  seenTierRowTenantIds: string[][];
  tierFromDb: boolean;
} = {
  budget: undefined,
  seenTenantIds: [],
  seenEndpointConfig: [],
  seenOutsideTransactionHandles: [],
  seenTierRowTenantIds: [],
  tierFromDb: false,
};

const BIG_TIER_LIMIT = 50_000;

async function budgetFromStoredTier(ctx: AiMeteringContext): Promise<PlatformTokenBudget> {
  // No tenantId filter, like an app resolver that trusts ctx.db to be pinned to the metered tenant.
  const rows = await selectMany<{ readonly tenantId: string }>(ctx.db, tierTable, {});
  resolver.seenTierRowTenantIds.push(rows.map((tierRow) => tierRow.tenantId));
  const row = await ctx.db.fetchOne(tierTable, {});
  return { ...defaultBudget(), limit: row?.["tier"] === "big" ? BIG_TIER_LIMIT : 0 };
}

function setBudget(budget: PlatformTokenBudget | undefined): void {
  resolver.budget = budget;
}

async function bookedTokens(n: number): Promise<number | null> {
  const row = await stack.http.queryOk<{ value: number } | null>(
    CapCounterQueries.getCounter,
    { capName: PLATFORM_TOKENS_CAP_NAME, periodStartIso: currentIsoWeekStartIso() },
    adminOf(n),
  );
  return row === null ? null : row.value;
}

async function eventsOf(n: number, aggregateType: string): Promise<StoredEvent[]> {
  const events = await Array.fromAsync(streamAllEventsByType(stack.db, aggregateType));
  return events.filter((event) => event.tenantId === testTenantId(n));
}

async function aiCallCount(n: number): Promise<number> {
  return (await eventsOf(n, "ai-call")).length;
}

async function bookedTokensMonth(n: number): Promise<number | null> {
  const row = await stack.http.queryOk<{ value: number } | null>(
    CapCounterQueries.getCounter,
    { capName: PLATFORM_TOKENS_CAP_NAME, periodStartIso: currentCalendarMonthStartIso() },
    adminOf(n),
  );
  return row === null ? null : row.value;
}

const PLATFORM_MONTHLY_TOKENS_QN = "ai-foundation:config:platform-monthly-tokens";

async function setPlatformMonthlyTokens(value: number): Promise<void> {
  await stack.http.writeOk(
    ConfigHandlers.set,
    { key: PLATFORM_MONTHLY_TOKENS_QN, value, scope: "system" },
    systemAdmin,
  );
}

beforeAll(async () => {
  const masterKeyProvider = createEnvMasterKeyProvider({
    env: {
      KUMIKO_SECRETS_MASTER_KEY_V1: randomBytes(32).toString("base64"),
      KUMIKO_SECRETS_MASTER_KEY_CURRENT_VERSION: "1",
    },
  });
  stack = await setupTestStack({
    observability: {
      ...createNoopProvider(),
      meter: new RecordingMeter((event) => void metricEvents.push(event)),
    },
    features: [
      createConfigFeature(),
      createSecretsFeature(),
      createCapCounterFeature(),
      createAiFoundationFeature({
        resolvePlatformTokenBudget: async (ctx) => {
          resolver.seenTenantIds.push(ctx.user.tenantId);
          resolver.seenOutsideTransactionHandles.push(
            "outsideTransaction" in ctx.db && ctx.db.outsideTransaction !== undefined,
          );
          resolver.seenEndpointConfig.push(await ctx.config?.(PLATFORM_ENDPOINT_HANDLE));
          return resolver.tierFromDb ? budgetFromStoredTier(ctx) : resolver.budget;
        },
      }),
      meteredProviderFeature,
      probeFeature,
      systemProbeFeature,
    ],
    // Every call holds a transaction and reads the provider key over the same pool, so one connection stays spare.
    dbPoolMax: PARALLEL_CALLS + 1,
    jobs: { consumerLane: "worker", getActiveTenantIds: async () => [] },
    extraContext: ({ db, registry }) => {
      const resolver = createConfigResolver();
      return {
        configResolver: resolver,
        configAccessorFactory: createConfigAccessorFactory(registry, resolver),
        secrets: createSecretsContext({ db, registry, masterKeyProvider }),
      };
    },
  });
  await stack.http.writeOk(
    ConfigHandlers.set,
    {
      key: TEXT_CONNECTION_QN,
      value: PLATFORM_ANTHROPIC,
      scope: "system",
    },
    systemAdmin,
  );
  for (const key of [PLATFORM_ANTHROPIC_KEY_QN, PLATFORM_OPENAI_COMPAT_KEY_QN]) {
    await stack.http.writeOk(
      ConfigHandlers.set,
      { key, value: PLATFORM_KEY, scope: "system" },
      systemAdmin,
    );
  }
});

afterAll(async () => {
  await stack.cleanup();
});

beforeEach(async () => {
  resetProviderState();
  metricEvents.length = 0;
  resolver.seenTenantIds = [];
  resolver.seenEndpointConfig = [];
  resolver.seenOutsideTransactionHandles = [];
  resolver.seenTierRowTenantIds = [];
  resolver.tierFromDb = false;
  setBudget(defaultBudget());
  await stack.http.writeOk(
    ConfigHandlers.reset,
    { key: PLATFORM_MONTHLY_TOKENS_QN, scope: "system" },
    systemAdmin,
  );
});

useLoopbackEndpointOptIn();

describe("platform budget metrics", () => {
  // Each CHAT books 500 tokens (300 in, 200 out); burstable hard cap is 1.2 x limit.
  test("80 % is reported once, on the call whose real usage crosses it, 100 % on the next", async () => {
    setBudget({ ...defaultBudget(), limit: 1100 });

    await stack.http.writeOk(CHAT, {}, userOf(90));
    expect(budgetMetricCount(CROSSED_METRIC, 90)).toBe(0);

    await stack.http.writeOk(CHAT, {}, userOf(90));
    expect(budgetMetricCount(CROSSED_METRIC, 90, "80")).toBe(1);
    expect(budgetMetricCount(CROSSED_METRIC, 90, "100")).toBe(0);

    await stack.http.writeOk(CHAT, {}, userOf(90));
    expect(budgetMetricCount(CROSSED_METRIC, 90, "80")).toBe(1);
    expect(budgetMetricCount(CROSSED_METRIC, 90, "100")).toBe(1);
    expect(budgetMetricCount(BLOCKED_METRIC, 90)).toBe(0);
  });

  test("a call that ended exactly on 80 % does not report it again on the next call", async () => {
    setBudget({ ...defaultBudget(), limit: 1250 });

    await stack.http.writeOk(CHAT, {}, userOf(94));
    await stack.http.writeOk(CHAT, {}, userOf(94));
    expect(budgetMetricCount(CROSSED_METRIC, 94, "80")).toBe(1);

    await stack.http.writeOk(CHAT, {}, userOf(94));
    expect(budgetMetricCount(CROSSED_METRIC, 94, "80")).toBe(1);
    expect(budgetMetricCount(CROSSED_METRIC, 94, "100")).toBe(1);
  });

  test("a call that skips both thresholds reports both", async () => {
    setBudget({ ...defaultBudget(), limit: 400 });
    await stack.http.writeOk(CHAT, {}, userOf(91));
    expect(budgetMetricCount(CROSSED_METRIC, 91, "80")).toBe(1);
    expect(budgetMetricCount(CROSSED_METRIC, 91, "100")).toBe(1);
  });

  test("a call refused by the hard cap counts as blocked", async () => {
    setBudget({ ...defaultBudget(), limit: 400 });
    await stack.http.writeOk(CHAT, {}, userOf(92));
    expect(budgetMetricCount(BLOCKED_METRIC, 92)).toBe(0);

    await stack.http.writeErr(CHAT, {}, userOf(92));
    expect(budgetMetricCount(BLOCKED_METRIC, 92)).toBe(1);
    expect(budgetMetricCount(BLOCKED_METRIC, 91)).toBe(0);
  });

  test("a job run reports the crossing too", async () => {
    setBudget({ ...defaultBudget(), limit: 400 });
    await stack.jobRunner?.dispatch("test-metering-probe:job:chat-job", {
      tenantId: testTenantId(93),
    });
    await stack.drainJobs();
    expect(budgetMetricCount(CROSSED_METRIC, 93, "80")).toBe(1);
  });
});

describe("platform-key metering", () => {
  test("a platform-key call books input+output tokens for the tenant's current week", async () => {
    await stack.http.writeOk(CHAT, {}, userOf(1));
    expect(providerState.lastApiKey).toBe(PLATFORM_KEY);
    expect(await bookedTokens(1)).toBe(500);
    await stack.http.writeOk(CHAT, {}, userOf(1));
    expect(await bookedTokens(1)).toBe(1000);
  });

  test("once the budget is used up the next call is a 429 with Retry-After from resetsAtIso and never reaches the provider", async () => {
    const resetsAtIso = inOneHourIso();
    setBudget({ ...defaultBudget(), limit: 400, resetsAtIso });
    await stack.http.writeOk(CHAT, {}, userOf(2));
    expect(providerState.chatCalls).toBe(1);

    const err = await stack.http.writeErr(CHAT, {}, userOf(2));
    expect(err.httpStatus).toBe(429);
    expect(err.i18nKey).toBe("ai-foundation:errors.platform-budget-exceeded");
    expect(err.details).toMatchObject({ resetAt: resetsAtIso });
    const retryAfterSeconds = (err.details as { retryAfterSeconds: number }).retryAfterSeconds;
    expect(retryAfterSeconds).toBeGreaterThan(ONE_HOUR_SECONDS - 60);
    expect(retryAfterSeconds).toBeLessThanOrEqual(ONE_HOUR_SECONDS);
    expect(providerState.chatCalls).toBe(1);
    expect(await bookedTokens(2)).toBe(500);
  });

  test("without resetsAtIso the 429 carries no reset information", async () => {
    setBudget({ ...defaultBudget(), limit: 400, resetsAtIso: undefined });
    await stack.http.writeOk(CHAT, {}, userOf(13));

    const err = await stack.http.writeErr(CHAT, {}, userOf(13));
    expect(err.httpStatus).toBe(429);
    expect(err.i18nKey).toBe("ai-foundation:errors.platform-budget-exceeded-no-reset");
    expect(err.details).not.toHaveProperty("retryAfterSeconds");
    expect(err.details).not.toHaveProperty("resetAt");
    expect(providerState.chatCalls).toBe(1);
  });

  test("the budget is per tenant", async () => {
    setBudget({ ...defaultBudget(), limit: 400 });
    await stack.http.writeOk(CHAT, {}, userOf(3));
    await stack.http.writeOk(CHAT, {}, userOf(4));
    expect(await bookedTokens(3)).toBe(500);
    expect(await bookedTokens(4)).toBe(500);
  });

  test("a call naming a provider other than the tenant default is metered and capped like any other", async () => {
    await stack.http.writeOk(CHAT_WITH, { providerId: PLATFORM_OPENAI_COMPAT }, userOf(30));
    expect(providerState.lastApiKey).toBe(PLATFORM_KEY);
    expect(await bookedTokens(30)).toBe(500);

    setBudget({ ...defaultBudget(), limit: 0 });
    const err = await stack.http.writeErr(
      CHAT_WITH,
      { providerId: PLATFORM_OPENAI_COMPAT },
      userOf(31),
    );
    expect(err.httpStatus).toBe(403);
    expect(providerState.chatCalls).toBe(1);
    expect(await bookedTokens(31)).toBeNull();
  });

  test("a maxTokens above the non-streaming limit is served through the stream and its usage is booked", async () => {
    await stack.http.writeOk(
      CHAT_WITH,
      { providerId: PLATFORM_ANTHROPIC, maxTokens: 32_000 },
      userOf(32),
    );
    expect(providerState.chatCalls).toBe(1);
    expect(await bookedTokens(32)).toBe(500);
  });

  test("an oversized call whose stream breaks books the usage reported so far and the error reaches the caller", async () => {
    providerState.streamScript = {
      deltas: [{ kind: "usage", usage: { inputTokens: 200, outputTokens: 20 } }],
      thenThrow: new Error("upstream dropped"),
    };
    const err = await stack.http.writeErr(
      CHAT_WITH,
      { providerId: PLATFORM_ANTHROPIC, maxTokens: 32_000 },
      userOf(33),
    );
    expect(err.httpStatus).toBe(500);
    expect(await bookedTokens(33)).toBe(220);
  });

  test("a limit of 0 means the platform key is not in the tier: 403, provider not called", async () => {
    setBudget({ ...defaultBudget(), limit: 0 });
    const err = await stack.http.writeErr(CHAT, {}, userOf(5));
    expect(err.httpStatus).toBe(403);
    expect(err.i18nKey).toBe("ai-foundation:errors.platform-key-not-in-tier");
    expect(providerState.chatCalls).toBe(0);
    expect(await bookedTokens(5)).toBeNull();
  });

  test("a null limit counts without capping", async () => {
    setBudget({ ...defaultBudget(), limit: null });
    for (let call = 0; call < 3; call++) await stack.http.writeOk(CHAT, {}, userOf(14));
    expect(providerState.chatCalls).toBe(3);
    expect(await bookedTokens(14)).toBe(1500);
  });

  test("a resolver without a budget falls back to the platform limit and books under the calendar month", async () => {
    setBudget(undefined);
    await stack.http.writeOk(CHAT, {}, userOf(15));
    await stack.http.writeOk(CHAT, {}, userOf(15));
    expect(providerState.chatCalls).toBe(2);
    expect(await bookedTokensMonth(15)).toBe(1000);
    expect(await bookedTokens(15)).toBeNull();
  });

  test("the SystemAdmin's platform token limit caps calls when the resolver has no budget", async () => {
    setBudget(undefined);
    await setPlatformMonthlyTokens(400);
    await stack.http.writeOk(CHAT, {}, userOf(17));
    const err = await stack.http.writeErr(CHAT, {}, userOf(17));
    expect(err.httpStatus).toBe(429);
    expect(err.i18nKey).toBe("ai-foundation:errors.platform-budget-exceeded");
    expect(providerState.chatCalls).toBe(1);
  });

  test("an app budget wins over the platform limit", async () => {
    await setPlatformMonthlyTokens(400);
    await stack.http.writeOk(CHAT, {}, userOf(18));
    await stack.http.writeOk(CHAT, {}, userOf(18));
    expect(providerState.chatCalls).toBe(2);
    expect(await bookedTokens(18)).toBe(1000);
  });

  test("a failing booking does not fail the call that already succeeded", async () => {
    setBudget({ ...defaultBudget(), limit: null, periodStartIso: "" });
    await stack.http.writeOk(CHAT, {}, userOf(16));
    expect(providerState.chatCalls).toBe(1);
    expect(await bookedTokens(16)).toBeNull();
  });

  test("BYOK tenant: no counter row, and calls keep working with the platform budget exhausted", async () => {
    await connectOwnKey(stack, adminOf(6));
    setBudget({ ...defaultBudget(), limit: 0 });
    await stack.http.writeOk(CHAT, {}, userOf(6));
    expect(providerState.lastApiKey).toBe(TENANT_KEY);
    expect(providerState.chatCalls).toBe(1);
    expect(await bookedTokens(6)).toBeNull();
    expect(resolver.seenTenantIds).toEqual([]);
  });

  test("capabilities-only build works with the platform budget exhausted", async () => {
    setBudget({ ...defaultBudget(), limit: 0 });
    const data = await stack.http.writeOk<{ streaming: boolean }>(CAPABILITIES, {}, userOf(7));
    expect(data.streaming).toBe(true);
    expect(providerState.chatCalls).toBe(0);
  });

  test("a platform-key stream books the usage of its done delta", async () => {
    await stack.http.writeOk(STREAM, {}, userOf(8));
    expect(await bookedTokens(8)).toBe(500);
  });

  test("a job (no caller identity) books for the tenant it was run for", async () => {
    await stack.jobRunner?.dispatch("test-metering-probe:job:chat-job", {
      tenantId: testTenantId(9),
    });
    await stack.drainJobs();
    expect(providerState.chatCalls).toBe(1);
    expect(await bookedTokens(9)).toBe(500);
    expect(resolver.seenTenantIds).toEqual([testTenantId(9)]);
  });

  test("a system-scoped job books for the tenant it was run for", async () => {
    await stack.jobRunner?.dispatch("test-metering-system-probe:job:chat-job", {
      tenantId: testTenantId(70),
    });
    await stack.drainJobs();
    expect(providerState.chatCalls).toBe(1);
    expect(await bookedTokens(70)).toBe(500);
    expect(await aiCallCount(70)).toBe(1);
    expect(resolver.seenTenantIds).toEqual([testTenantId(70)]);
    expect(resolver.seenEndpointConfig).toEqual([""]);
  });

  test("a tenant endpoint without a tenant key withholds the platform key, so nothing is metered", async () => {
    await connectOwnKey(stack, adminOf(10), {
      kind: "openai-compatible",
      endpoint: "http://localhost:11434/v1",
      apiKey: "",
    });
    setBudget({ ...defaultBudget(), limit: 0 });
    await stack.http.writeOk(CHAT, {}, userOf(10));
    expect(providerState.lastApiKey).toBe("");
    expect(providerState.chatCalls).toBe(1);
    expect(await bookedTokens(10)).toBeNull();
  });

  test("the ai-call event records which key source paid for the call", async () => {
    await stack.http.writeOk(CHAT, {}, userOf(11));
    await connectOwnKey(stack, adminOf(12));
    await stack.http.writeOk(CHAT, {}, userOf(12));

    const events = await Array.fromAsync(streamAllEventsByType(stack.db, "ai-call"));
    const sourceOf = (n: number) =>
      events.find((e) => e.tenantId === testTenantId(n))?.payload["apiKeySource"];
    expect(sourceOf(11)).toBe("system");
    expect(sourceOf(12)).toBe("tenant");
  });

  describe("output ceiling from the remaining budget", () => {
    // hardSlot has no tolerance buffer, so the hard threshold is the limit itself.
    const strictBudget = (limit: number): PlatformTokenBudget => ({
      ...defaultBudget(),
      limit,
      profile: "hardSlot",
    });

    const lastCallOf = async (n: number) => {
      const events = await Array.fromAsync(streamAllEventsByType(stack.db, "ai-call"));
      return events.filter((e) => e.tenantId === testTenantId(n)).at(-1)?.payload;
    };

    test("a maxTokens beyond what is left is cut to the rest, and provenance shows both", async () => {
      setBudget(strictBudget(1500));
      await stack.http.writeOk(CHAT, {}, userOf(40)); // books 500, 1000 left
      await stack.http.writeOk(
        CHAT_WITH,
        { providerId: PLATFORM_ANTHROPIC, maxTokens: 60_000 },
        userOf(40),
      );
      const sentMaxTokens = providerState.lastRequest?.maxTokens ?? Number.NaN;
      expect(sentMaxTokens).toBeLessThanOrEqual(1000);
      expect(sentMaxTokens).toBeGreaterThan(900);
      expect(providerState.lastRequest).not.toHaveProperty("maxTokensCeiling");
      const payload = await lastCallOf(40);
      expect(payload).toMatchObject({
        requestedMaxTokens: 60_000,
        appliedMaxTokens: sentMaxTokens,
        streamed: false,
      });
    });

    test("a rest below input plus the minimum output is a 429 with Retry-After, provider not called", async () => {
      setBudget(strictBudget(1200));
      await stack.http.writeOk(CHAT, {}, userOf(41));
      await stack.http.writeOk(CHAT, {}, userOf(41)); // 1000 booked, 200 left
      expect(providerState.chatCalls).toBe(2);

      const err = await stack.http.writeErr(CHAT, {}, userOf(41));
      expect(err.httpStatus).toBe(429);
      expect(err.details).toHaveProperty("retryAfterSeconds");
      expect(providerState.chatCalls).toBe(2);
    });

    test("a caller's maxTokensCeiling below the platform rest is kept", async () => {
      setBudget(strictBudget(100_000));
      providerState.chatRequest = { ...CHAT_REQUEST, maxTokensCeiling: 300 };
      await stack.http.writeOk(
        CHAT_WITH,
        { providerId: PLATFORM_ANTHROPIC, maxTokens: 60_000 },
        userOf(95),
      );
      expect(providerState.lastRequest?.maxTokens).toBe(300);
    });

    test("without a cap the maxTokens stays as asked", async () => {
      setBudget({ ...defaultBudget(), limit: null });
      await stack.http.writeOk(
        CHAT_WITH,
        { providerId: PLATFORM_ANTHROPIC, maxTokens: 60_000 },
        userOf(42),
      );
      expect(providerState.lastRequest?.maxTokens).toBe(60_000);
    });

    test("BYOK keeps the maxTokens as asked even with a tiny platform budget", async () => {
      const ownConnection = await connectOwnKey(stack, adminOf(43));
      setBudget(strictBudget(1500));
      await stack.http.writeOk(
        CHAT_WITH,
        { providerId: ownConnection, maxTokens: 60_000 },
        userOf(43),
      );
      expect(providerState.lastApiKey).toBe(TENANT_KEY);
      expect(providerState.lastRequest?.maxTokens).toBe(60_000);
    });
  });

  describe("usage settlement on failure or abort", () => {
    const usage = (inputTokens: number, outputTokens: number) =>
      ({ kind: "usage", usage: { inputTokens, outputTokens } }) as const;
    const text = (t: string) => ({ kind: "text", text: t }) as const;
    const done = {
      kind: "done",
      response: {
        text: "",
        toolCalls: [],
        usage: { inputTokens: 1, outputTokens: 1 },
        stopReason: "end_turn",
      },
    } as const;

    async function aiCallOf(n: number) {
      const events = await Array.fromAsync(streamAllEventsByType(stack.db, "ai-call"));
      return events.find((e) => e.tenantId === testTenantId(n))?.payload;
    }

    test("a consumer that stops after the first text books the last reported usage and never sees a usage delta", async () => {
      providerState.streamScript = {
        deltas: [usage(100, 10), text("hello"), text(" more"), usage(100, 40), done],
      };
      const data = await stack.http.writeOk<{ kinds: string[] }>(
        STREAM_COLLECT,
        { breakAfterFirstText: true },
        userOf(20),
      );
      expect(data.kinds).toEqual(["text"]);
      expect(await bookedTokens(20)).toBe(110);
      const row = await aiCallOf(20);
      expect(row).toMatchObject({
        stopReason: "aborted",
        usage: { inputTokens: 100, outputTokens: 10 },
      });
      expect(row).not.toHaveProperty("usageEstimated");
    });

    test("a stream that throws after reporting usage books it and the error still reaches the caller", async () => {
      providerState.streamScript = {
        deltas: [usage(200, 20), text("x")],
        thenThrow: new Error("upstream dropped"),
      };
      const err = await stack.http.writeErr(STREAM_COLLECT, {}, userOf(21));
      expect(err.httpStatus).toBe(500);
      expect(await bookedTokens(21)).toBe(220);
      expect(await aiCallOf(21)).toMatchObject({
        stopReason: "error",
        usage: { inputTokens: 200, outputTokens: 20 },
      });
    });

    test("without any usage delta the consumed tokens are estimated and flagged", async () => {
      // request JSON is 60 chars -> 15 input tokens; 8 streamed chars -> 2 output tokens
      providerState.streamScript = { deltas: [text("abcdefgh"), text("ijkl"), done] };
      await stack.http.writeOk(STREAM_COLLECT, { breakAfterFirstText: true }, userOf(22));
      expect(await bookedTokens(22)).toBe(17);
      expect(await aiCallOf(22)).toMatchObject({
        stopReason: "aborted",
        usage: { inputTokens: 15, outputTokens: 2 },
        usageEstimated: true,
      });
    });

    test("a stream that fails before its first delta books nothing", async () => {
      providerState.streamScript = { deltas: [], thenThrow: new Error("connect refused") };
      const err = await stack.http.writeErr(STREAM_COLLECT, {}, userOf(23));
      expect(err.httpStatus).toBe(500);
      expect((await bookedTokens(23)) ?? 0).toBe(0);
      const row = await aiCallOf(23);
      expect(row).toMatchObject({ stopReason: "error" });
      expect(row).not.toHaveProperty("usage");
    });

    test("a chat() error that carries usage books it and is rethrown", async () => {
      providerState.chatThrows = Object.assign(new Error("no tool call"), {
        usage: { inputTokens: 70, outputTokens: 30 },
      });
      const err = await stack.http.writeErr(CHAT, {}, userOf(24));
      expect(err.httpStatus).toBe(500);
      expect(await bookedTokens(24)).toBe(100);
      expect(await aiCallOf(24)).toMatchObject({
        stopReason: "error",
        usage: { inputTokens: 70, outputTokens: 30 },
      });
    });

    test("a chat() error without usage books nothing", async () => {
      providerState.chatThrows = new Error("plain failure");
      await stack.http.writeErr(CHAT, {}, userOf(25));
      expect((await bookedTokens(25)) ?? 0).toBe(0);
    });

    test("a chat() call cut by an abort after dispatch books the estimated input", async () => {
      providerState.chatThrows = Object.assign(new Error("client gone"), { name: "AbortError" });
      await stack.http.writeErr(CHAT, {}, userOf(27));
      expect((await bookedTokens(27)) ?? 0).toBeGreaterThan(0);
    });

    test("a chat() whose signal already fired is not sent and books nothing", async () => {
      providerState.chatRequest = {
        cacheable: [],
        messages: [{ role: "user", content: "hello" }],
        signal: AbortSignal.abort(),
      };
      await stack.http.writeErr(CHAT_WITH, { providerId: PLATFORM_ANTHROPIC }, userOf(28));
      expect(providerState.chatCalls).toBe(0);
      expect((await bookedTokens(28)) ?? 0).toBe(0);
    });

    test("a chatStream() whose signal already fired is not sent and books nothing", async () => {
      providerState.chatRequest = {
        cacheable: [],
        messages: [{ role: "user", content: "hello" }],
        signal: AbortSignal.abort(),
      };
      await stack.http.writeErr(STREAM_COLLECT, {}, userOf(29));
      expect(providerState.chatCalls).toBe(0);
      expect((await bookedTokens(29)) ?? 0).toBe(0);
    });

    test("a tenant-key stream never exposes usage deltas either", async () => {
      await connectOwnKey(stack, adminOf(26));
      providerState.streamScript = { deltas: [usage(5, 1), text("hi"), usage(5, 2), done] };
      const data = await stack.http.writeOk<{ kinds: string[] }>(STREAM_COLLECT, {}, userOf(26));
      expect(data.kinds).toEqual(["text", "done"]);
      expect(await bookedTokens(26)).toBeNull();
    });
  });
});

describe("a system-scoped job reads the tier of the tenant it runs for", () => {
  const BIG_TENANT = 71;
  const NO_PLATFORM_KEY_TENANT = 72;

  beforeAll(async () => {
    await stack.http.writeOk(CREATE_TIER, { tier: "big" }, userOf(BIG_TENANT));
    await stack.http.writeOk(CREATE_TIER, { tier: "none" }, userOf(NO_PLATFORM_KEY_TENANT));
  });

  beforeEach(() => {
    resolver.tierFromDb = true;
  });

  const runSystemJob = async (tenant: number) => {
    await stack.jobRunner?.dispatch("test-metering-system-probe:job:chat-job", {
      tenantId: testTenantId(tenant),
    });
    await stack.drainJobs();
  };

  test("a tenant with a big tier books", async () => {
    await runSystemJob(BIG_TENANT);
    expect(providerState.chatCalls).toBe(1);
    expect(await bookedTokens(BIG_TENANT)).toBe(500);
  });

  test("a tenant without the platform key in its tier is refused, whatever other tenants hold", async () => {
    await expect(runSystemJob(NO_PLATFORM_KEY_TENANT)).rejects.toThrow(
      "the platform key is not part of the tenant's tier",
    );
    expect(providerState.chatCalls).toBe(0);
    expect(await bookedTokens(NO_PLATFORM_KEY_TENANT)).toBeNull();
  });
});

describe("metering a call for another tenant", () => {
  const BIG_TENANT = 60;
  const NO_PLATFORM_KEY_TENANT = 61;

  beforeAll(async () => {
    await stack.http.writeOk(CREATE_TIER, { tier: "big" }, userOf(BIG_TENANT));
    await stack.http.writeOk(CREATE_TIER, { tier: "none" }, userOf(NO_PLATFORM_KEY_TENANT));
  });

  beforeEach(() => {
    resolver.tierFromDb = true;
  });

  const payloadFor = (target: number) => ({ tenantId: testTenantId(target) });

  test("a tenant-scoped caller cannot meter another tenant, even with an escapeHatch: the call is denied before the tier is read", async () => {
    const err = await stack.http.writeErr(
      CHAT_FOR_TENANT,
      payloadFor(BIG_TENANT),
      userOf(NO_PLATFORM_KEY_TENANT),
    );
    expect(err.httpStatus).toBe(403);
    expect(err.code).toBe("access_denied");
    expect(providerState.chatCalls).toBe(0);
    expect(await bookedTokens(BIG_TENANT)).toBeNull();
    expect(await bookedTokens(NO_PLATFORM_KEY_TENANT)).toBeNull();
  });

  test("systemScope: the metered tenant's tier decides, not the caller's: a caller with a big tier cannot use a tenant that has none", async () => {
    const err = await stack.http.writeErr(
      SYSTEM_CHAT_FOR_TENANT,
      payloadFor(NO_PLATFORM_KEY_TENANT),
      userOf(BIG_TENANT),
    );
    expect(err.httpStatus).toBe(403);
    expect(err.i18nKey).toBe("ai-foundation:errors.platform-key-not-in-tier");
    expect(providerState.chatCalls).toBe(0);
    expect(await bookedTokens(BIG_TENANT)).toBeNull();
  });

  test("systemScope: a caller without a tier can meter a tenant that has one, and the booking lands on the metered tenant", async () => {
    await stack.http.writeOk(
      SYSTEM_CHAT_FOR_TENANT,
      payloadFor(BIG_TENANT),
      userOf(NO_PLATFORM_KEY_TENANT),
    );
    expect(providerState.chatCalls).toBe(1);
    expect(await bookedTokens(BIG_TENANT)).toBe(500);
    expect(await bookedTokens(NO_PLATFORM_KEY_TENANT)).toBeNull();
  });

  test("systemScope: the resolver gets no outside-transaction handle, which would read across tenants", async () => {
    await stack.http.writeOk(
      SYSTEM_CHAT_FOR_TENANT,
      payloadFor(BIG_TENANT),
      userOf(NO_PLATFORM_KEY_TENANT),
    );
    expect(resolver.seenOutsideTransactionHandles).toEqual([false]);
  });

  test("systemScope: tokens spent by a handler that then fails stay booked on the metered tenant", async () => {
    const bookedBefore = (await bookedTokens(BIG_TENANT)) ?? 0;
    const err = await stack.http.writeErr(
      SYSTEM_CHAT_FOR_TENANT_THEN_FAIL,
      payloadFor(BIG_TENANT),
      userOf(NO_PLATFORM_KEY_TENANT),
    );
    expect(err.httpStatus).toBe(500);
    expect(providerState.chatCalls).toBe(1);
    expect(await bookedTokens(BIG_TENANT)).toBe(bookedBefore + 500);
  });

  test("systemScope: the ai call is recorded on the metered tenant, not on the caller's", async () => {
    const meteredBefore = await aiCallCount(BIG_TENANT);
    const callerBefore = await aiCallCount(NO_PLATFORM_KEY_TENANT);
    await stack.http.writeOk(
      SYSTEM_CHAT_FOR_TENANT,
      payloadFor(BIG_TENANT),
      userOf(NO_PLATFORM_KEY_TENANT),
    );
    expect(await aiCallCount(BIG_TENANT)).toBe(meteredBefore + 1);
    expect(await aiCallCount(NO_PLATFORM_KEY_TENANT)).toBe(callerBefore);
  });

  test("systemScope: the ai call of a handler that then fails stays recorded on the metered tenant", async () => {
    const meteredBefore = await aiCallCount(BIG_TENANT);
    await stack.http.writeErr(
      SYSTEM_CHAT_FOR_TENANT_THEN_FAIL,
      payloadFor(BIG_TENANT),
      userOf(NO_PLATFORM_KEY_TENANT),
    );
    expect(providerState.chatCalls).toBe(1);
    expect(await aiCallCount(BIG_TENANT)).toBe(meteredBefore + 1);
  });

  test("systemScope: the events on the metered tenant carry its system user, never the caller's user from another tenant", async () => {
    const caller = userOf(NO_PLATFORM_KEY_TENANT);
    const meteredBefore = await aiCallCount(BIG_TENANT);
    await stack.http.writeOk(SYSTEM_CHAT_FOR_TENANT, payloadFor(BIG_TENANT), caller);
    const aiCalls = await eventsOf(BIG_TENANT, "ai-call");
    expect(aiCalls).toHaveLength(meteredBefore + 1);
    expect(aiCalls.at(-1)?.metadata.userId).toBe(createSystemUser(testTenantId(BIG_TENANT)).id);
    const meteredEvents = [...aiCalls, ...(await eventsOf(BIG_TENANT, "cap-counter"))];
    expect(meteredEvents.filter((event) => event.metadata.userId === caller.id)).toEqual([]);
  });

  test("a call for the caller's own tenant keeps the caller's user on its events", async () => {
    const caller = userOf(BIG_TENANT);
    await stack.http.writeOk(CHAT, {}, caller);
    expect((await eventsOf(BIG_TENANT, "ai-call")).at(-1)?.metadata.userId).toBe(caller.id);
  });

  test("systemScope: the tier resolver's db lists only the metered tenant's rows", async () => {
    await stack.http.writeOk(
      SYSTEM_CHAT_FOR_TENANT,
      payloadFor(BIG_TENANT),
      userOf(NO_PLATFORM_KEY_TENANT),
    );
    expect(resolver.seenTierRowTenantIds).toEqual([[testTenantId(BIG_TENANT)]]);
  });

  test("systemScope: the outside-transaction booking handle reads only the metered tenant's rows", async () => {
    const data = await stack.http.writeOk<{ tenantIds: string[] }>(
      SYSTEM_BOOKING_HANDLE_TIER_TENANTS,
      payloadFor(BIG_TENANT),
      userOf(NO_PLATFORM_KEY_TENANT),
    );
    expect(data.tenantIds).toEqual([testTenantId(BIG_TENANT)]);
  });
});

describe("reserve before the call, settle or release after it", () => {
  const MAX_TOKENS = 1000;
  // hardSlot has no buffer, burstable allows 20 % over the limit. Either way a few reservations
  // (input estimate plus up to 1000) fit under the hard threshold and the rest cannot.
  const TIGHT_LIMIT = 2500;
  const tightBudget = (profile: CapToleranceProfileName): PlatformTokenBudget => ({
    ...defaultBudget(),
    limit: TIGHT_LIMIT,
    profile,
  });

  // providerState is module-wide and other files in the same run do not reset it.
  afterEach(resetProviderState);

  // A settled reservation stays as a tombstone until its TTL; only open ones are a leak.
  const reservationsOf = (n: number) =>
    selectMany(stack.db, capReservationsTable, {
      tenantId: testTenantId(n),
      capName: PLATFORM_TOKENS_CAP_NAME,
      settledAt: null,
    });
  // Settle leaves a tombstone, release deletes the row: the count tells the two paths apart.
  const settledTombstonesOf = (n: number) =>
    selectMany(stack.db, capReservationsTable, {
      tenantId: testTenantId(n),
      capName: PLATFORM_TOKENS_CAP_NAME,
      settledAt: { ne: null },
    });

  test.each([
    ["hardSlot", 80],
    ["burstable", 83],
  ] as const)(
    "%s: parallel calls cannot overrun the hard cap: the burst's losers get 429 and never reach the provider",
    async (profile, tenant) => {
      setBudget(tightBudget(profile));
      const barrier = createAnswerBarrier(PARALLEL_CALLS);
      providerState.answerBarrier = barrier;
      providerState.usageWithinMaxTokens = true;

      const statuses = await Promise.all(
        Array.from({ length: PARALLEL_CALLS }, async () => {
          const response = await stack.http.write(
            CHAT_WITH,
            { providerId: PLATFORM_ANTHROPIC, maxTokens: MAX_TOKENS },
            userOf(tenant),
          );
          if (!response.ok) barrier.noteRejectedRequest();
          return response.status;
        }),
      );

      const succeeded = statuses.filter((status) => status === 200).length;
      expect(statuses.filter((status) => status !== 200 && status !== 429)).toEqual([]);
      expect(succeeded).toBeGreaterThan(0);
      expect(succeeded).toBeLessThan(PARALLEL_CALLS);
      expect(providerState.chatCalls).toBe(succeeded);
      expect(await bookedTokens(tenant)).toBeLessThanOrEqual(
        Math.floor(TIGHT_LIMIT * CAP_TOLERANCES[profile].hard),
      );
      expect(await reservationsOf(tenant)).toEqual([]);
      expect(await settledTombstonesOf(tenant)).toHaveLength(succeeded);
    },
  );

  test("a successful call leaves the actual usage on the counter and no reservation behind", async () => {
    await stack.http.writeOk(CHAT, {}, userOf(81));
    expect(await bookedTokens(81)).toBe(500);
    expect(await reservationsOf(81)).toEqual([]);
    expect(await settledTombstonesOf(81)).toHaveLength(1);
  });

  test("a call that fails without usage gives its reservation back", async () => {
    await stack.http.writeOk(CHAT, {}, userOf(82));
    providerState.chatThrows = new Error("plain failure");
    await stack.http.writeErr(CHAT, {}, userOf(82));
    expect(await bookedTokens(82)).toBe(500);
    expect(await reservationsOf(82)).toEqual([]);
    expect(await settledTombstonesOf(82)).toHaveLength(1);
  });

  test("a settle that fails once is repeated and books the actual usage once", async () => {
    await stack.http.writeOk(SETTLE_RESERVATION, { failures: 1, settles: 1 }, userOf(84));
    expect(await bookedTokens(84)).toBe(500);
    expect(await reservationsOf(84)).toEqual([]);
    expect(await settledTombstonesOf(84)).toHaveLength(1);
  });

  test("settling the same reservation twice books it once", async () => {
    await stack.http.writeOk(SETTLE_RESERVATION, { failures: 0, settles: 2 }, userOf(85));
    expect(await bookedTokens(85)).toBe(500);
    expect(await settledTombstonesOf(85)).toHaveLength(1);
  });

  test("a settle that keeps failing neither fails the call nor loses its usage: the actual tokens are booked and the open reservation is released, so the call is not counted twice", async () => {
    await stack.http.writeOk(SETTLE_RESERVATION, { failures: 3, settles: 1 }, userOf(86));
    expect(await bookedTokens(86)).toBe(500);
    expect(await reservationsOf(86)).toEqual([]);
    expect(await settledTombstonesOf(86)).toEqual([]);
  });
  // CJK text tokenizes at about one token per character, far denser than chars/4 of the
  // request JSON. The reservation must follow that, or every parallel call fits under the cap and
  // the settled total does not.
  test("parallel calls with CJK input stay under the hard cap", async () => {
    const tenant = 87;
    const cjkChars = 1000;
    const limit = 4000;
    const maxTokens = MIN_OUTPUT_TOKENS;
    setBudget({ ...defaultBudget(), limit, profile: "hardSlot" });
    providerState.chatRequest = {
      cacheable: [],
      messages: [{ role: "user", content: "あ".repeat(cjkChars) }],
    };
    providerState.inputTokensPerNonAsciiChar = true;
    providerState.usageWithinMaxTokens = true;
    const barrier = createAnswerBarrier(PARALLEL_CALLS);
    providerState.answerBarrier = barrier;

    const statuses = await Promise.all(
      Array.from({ length: PARALLEL_CALLS }, async () => {
        const response = await stack.http.write(
          CHAT_WITH,
          { providerId: PLATFORM_ANTHROPIC, maxTokens },
          userOf(tenant),
        );
        if (!response.ok) barrier.noteRejectedRequest();
        return response.status;
      }),
    );

    const booked = await bookedTokens(tenant);
    expect(statuses).toContain(200);
    expect(booked).toBeLessThanOrEqual(Math.floor(limit * CAP_TOLERANCES.hardSlot.hard));
  });
});
