// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
// `aiCalls: { costs }` against the real stack: the query answer and the screen definition carry
// no cost figure when hidden, and both carry them by default.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import {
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
import { append } from "@cosmicdrift/kumiko-framework/event-store";
import { createEnvMasterKeyProvider } from "@cosmicdrift/kumiko-framework/secrets";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { generateId } from "@cosmicdrift/kumiko-framework/utils";
import {
  createMutableMasterKeyProvider,
  createTestEnvelopeCipher,
} from "@cosmicdrift/kumiko-testing/helpers";
import {
  drainEventConsumers,
  type TestStack,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import { createAiFoundationFeature } from "../../feature.ts";
import type { AiCallsCosts } from "../../foundation-options.ts";
import type { AiCallsQueryResult } from "../query-ai-calls.ts";

const AI_CALLS_QN = "ai-foundation:query:ai-calls";
const COST_KEYS = ["costUsd", "reportedCostUsd", "totalCostUsd", "callsWithoutPrice"] as const;

type Setup = {
  readonly stack: TestStack;
  readonly feature: ReturnType<typeof createAiFoundationFeature>;
};

async function startStack(costs: AiCallsCosts | undefined): Promise<Setup> {
  const encryption = createTestEnvelopeCipher(randomBytes(32).toString("base64"));
  const resolver = createConfigResolver({ cipher: encryption });
  const providerRef = createMutableMasterKeyProvider(
    createEnvMasterKeyProvider({
      env: {
        KUMIKO_SECRETS_MASTER_KEY_V1: randomBytes(32).toString("base64"),
        KUMIKO_SECRETS_MASTER_KEY_CURRENT_VERSION: "1",
      },
    }),
  );
  const feature = createAiFoundationFeature(costs === undefined ? {} : { aiCalls: { costs } });
  const stack = await setupAppTestStack(
    [createConfigFeature(), createTenantFeature(), createSecretsFeature(), feature],
    {
      includeBundled: false,
      masterKeyProvider: providerRef,
      extraContext: ({ db, registry }) => ({
        configResolver: resolver,
        configEncryption: encryption,
        configAccessorFactory: createConfigAccessorFactory(registry, resolver),
        secrets: createSecretsContext({ db, registry, masterKeyProvider: providerRef }),
      }),
    },
  );
  await unsafeCreateEntityTable(stack.db, tenantEntity);
  await unsafePushTables(stack.db, { tenant_secrets: tenantSecretsTable });
  return { stack, feature };
}

const admin = createTestUser({
  id: 920,
  tenantId: testTenantId(920),
  roles: ["TenantAdmin", "SystemAdmin"],
});

const pricingAdmin = createTestUser({
  id: 921,
  tenantId: testTenantId(921),
  roles: ["TenantAdmin", "SystemAdmin"],
});

async function recordPricedCall(stack: TestStack): Promise<void> {
  await append(stack.db, {
    aggregateId: generateId(),
    aggregateType: "ai-call",
    tenantId: admin.tenantId,
    expectedVersion: 0,
    type: "ai-foundation:ai-call-recorded",
    payload: {
      providerId: "mock",
      handlerName: "test-ai-calls:write:call",
      runId: generateId(),
      promptVersion: "v1",
      stopReason: "end_turn",
      requestedModel: "claude-haiku-4-5",
      usage: { inputTokens: 10, outputTokens: 5 },
      reportedCostUsd: 0.25,
    },
    metadata: { userId: admin.id },
  });
}

async function recordUnreportedCall(
  stack: TestStack,
  requestedModel: string,
  inputTokens: number,
): Promise<void> {
  await append(stack.db, {
    aggregateId: generateId(),
    aggregateType: "ai-call",
    tenantId: pricingAdmin.tenantId,
    expectedVersion: 0,
    type: "ai-foundation:ai-call-recorded",
    payload: {
      providerId: "mock",
      handlerName: "test-ai-calls:write:call",
      runId: generateId(),
      promptVersion: "v1",
      stopReason: "end_turn",
      requestedModel,
      usage: { inputTokens, outputTokens: 0 },
    },
    metadata: { userId: pricingAdmin.id },
  });
}

async function queryCalls(
  stack: TestStack,
  user: typeof admin = admin,
): Promise<AiCallsQueryResult> {
  await drainEventConsumers(stack, ["ai-foundation:projection:ai-calls"]);
  const from = new Date(Date.now() - 5 * 60_000).toISOString();
  return stack.http.queryOk<AiCallsQueryResult>(AI_CALLS_QN, { from }, user);
}

function screenColumnFields(setup: Setup): readonly string[] {
  const screen = setup.feature.screens["ai-calls"];
  if (screen?.type !== "projectionList") throw new Error("expected a projectionList screen");
  return screen.columns.map((column) => (typeof column === "string" ? column : column.field));
}

describe("ai-foundation aiCalls.costs", () => {
  let shown: Setup;
  let hidden: Setup;

  beforeAll(async () => {
    shown = await startStack(undefined);
    hidden = await startStack("hidden");
    await recordPricedCall(shown.stack);
    await recordPricedCall(hidden.stack);
  });

  afterAll(async () => {
    await shown.stack.cleanup();
    await hidden.stack.cleanup();
  });

  test("hidden: the query answer has no cost key, for a SystemAdmin too, and tokens stay", async () => {
    const result = await queryCalls(hidden.stack);
    expect(result.rows).toHaveLength(1);
    const row = result.rows[0];
    for (const key of COST_KEYS) {
      expect(row).not.toHaveProperty(key);
      expect(result.aggregate).not.toHaveProperty(key);
    }
    expect(row?.inputTokens).toBe(10);
    expect(result.aggregate.outputTokens).toBe(5);
  });

  test("hidden: the screen has no cost column", () => {
    const fields = screenColumnFields(hidden);
    expect(fields).not.toContain("costUsd");
    expect(fields).toContain("totalInputTokens");
  });

  test("default: the query answer and the screen carry the costs", async () => {
    const result = await queryCalls(shown.stack);
    expect(result.rows[0]?.costUsd).toBe(0.25);
    expect(result.rows[0]?.reportedCostUsd).toBe(0.25);
    expect(result.aggregate.totalCostUsd).toBe(0.25);
    expect(result.aggregate).toHaveProperty("callsWithoutPrice");
    expect(screenColumnFields(shown)).toContain("costUsd");
  });

  test("the cost is resolved when the event is projected: priced model gets a cost, unknown model counts as unpriced", async () => {
    await recordUnreportedCall(shown.stack, "claude-haiku-4-5", 1_000_000);
    await recordUnreportedCall(shown.stack, "no-such-model", 1_000_000);

    const result = await queryCalls(shown.stack, pricingAdmin);

    const priced = result.rows.find((row) => row.requestedModel === "claude-haiku-4-5");
    const unpriced = result.rows.find((row) => row.requestedModel === "no-such-model");
    expect(priced?.costUsd).toBeGreaterThan(0);
    expect(unpriced?.costUsd).toBeNull();
    expect(result.aggregate.callsWithoutPrice).toBe(1);
    expect(result.aggregate.totalCostUsd).toBe(priced?.costUsd ?? Number.NaN);
  });

  test("a cost written into the event wins over the price list, so a rebuild keeps the recorded figure", async () => {
    const recordedAdmin = createTestUser({
      id: 922,
      tenantId: testTenantId(922),
      roles: ["TenantAdmin", "SystemAdmin"],
    });
    const recordedCostUsd = 7.5;
    await append(shown.stack.db, {
      aggregateId: generateId(),
      aggregateType: "ai-call",
      tenantId: recordedAdmin.tenantId,
      expectedVersion: 0,
      type: "ai-foundation:ai-call-recorded",
      payload: {
        providerId: "mock",
        handlerName: "test-ai-calls:write:call",
        runId: generateId(),
        promptVersion: "v1",
        stopReason: "end_turn",
        requestedModel: "claude-haiku-4-5",
        usage: { inputTokens: 1_000_000, outputTokens: 0 },
        costUsd: recordedCostUsd,
      },
      metadata: { userId: recordedAdmin.id },
    });

    const result = await queryCalls(shown.stack, recordedAdmin);

    expect(result.rows[0]?.costUsd).toBe(recordedCostUsd);
  });
});
