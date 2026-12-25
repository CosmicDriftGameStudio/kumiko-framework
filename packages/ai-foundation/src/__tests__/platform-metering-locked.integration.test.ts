// Platform-key metering with tenantConfigurable: false: the tenant cannot bring its
// own key, so the budget errors must not point at one. Real HTTP calls against a
// locked ai-foundation and a locked provider; the open-mode keys are covered in
// platform-metering.integration.test.ts.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { createCapCounterFeature } from "@cosmicdrift/kumiko-bundled-features/cap-counter";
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
import { createEnvMasterKeyProvider } from "@cosmicdrift/kumiko-framework/secrets";
import { createTestUser, TestUsers, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { setupTestStack, type TestStack } from "@cosmicdrift/kumiko-testing/stack";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { createAiFoundationFeature } from "../feature.ts";
import {
  currentIsoWeekStartIso,
  type PlatformTokenBudget,
} from "../providers/platform-metering.ts";
import { AiFoundationI18nKeys } from "../web.ts";
import {
  createMeteredProviderFeature,
  PLATFORM_ANTHROPIC,
  PLATFORM_ANTHROPIC_KEY_QN,
  PLATFORM_KEY,
  probeFeature,
  providerState,
  TEXT_CONNECTION_QN,
} from "./metering-test-fixtures.ts";

const CHAT = "test-metering-probe:write:chat";
const ONE_HOUR_SECONDS = 3600;

const lockedProviderFeature = createMeteredProviderFeature();
const lockedFoundation = createAiFoundationFeature({
  tenantConfigurable: false,
  resolvePlatformTokenBudget: async () => budget,
});

let stack: TestStack;
let budget: PlatformTokenBudget | undefined;

const userOf = (n: number) => createTestUser({ id: n, tenantId: testTenantId(n), roles: ["User"] });

const budgetWith = (overrides: Partial<PlatformTokenBudget>): PlatformTokenBudget => ({
  limit: 50_000,
  periodStartIso: currentIsoWeekStartIso(),
  profile: "burstable",
  resetsAtIso: Temporal.Now.instant()
    .add({ seconds: ONE_HOUR_SECONDS })
    .toString({ smallestUnit: "second" }),
  ...overrides,
});

beforeAll(async () => {
  const masterKeyProvider = createEnvMasterKeyProvider({
    env: {
      KUMIKO_SECRETS_MASTER_KEY_V1: randomBytes(32).toString("base64"),
      KUMIKO_SECRETS_MASTER_KEY_CURRENT_VERSION: "1",
    },
  });
  stack = await setupTestStack({
    features: [
      createConfigFeature(),
      createSecretsFeature(),
      createCapCounterFeature(),
      lockedFoundation,
      lockedProviderFeature,
      probeFeature,
    ],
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
    { key: TEXT_CONNECTION_QN, value: PLATFORM_ANTHROPIC, scope: "system" },
    TestUsers.systemAdmin,
  );
  await stack.http.writeOk(
    ConfigHandlers.set,
    {
      key: PLATFORM_ANTHROPIC_KEY_QN,
      value: PLATFORM_KEY,
      scope: "system",
    },
    TestUsers.systemAdmin,
  );
});

afterAll(async () => {
  await stack.cleanup();
});

beforeEach(() => {
  providerState.chatCalls = 0;
  budget = budgetWith({});
});

describe("platform-key metering, tenantConfigurable: false", () => {
  test("a used-up budget with a reset time is a 429 with the locked key", async () => {
    budget = budgetWith({ limit: 400 });
    await stack.http.writeOk(CHAT, {}, userOf(1));

    const err = await stack.http.writeErr(CHAT, {}, userOf(1));
    expect(err.httpStatus).toBe(429);
    expect(err.i18nKey).toBe("ai-foundation:errors.platform-budget-exceeded-locked");
    expect(providerState.chatCalls).toBe(1);
  });

  test("a used-up budget without a reset time is a 429 with the locked no-reset key", async () => {
    budget = budgetWith({ limit: 400, resetsAtIso: undefined });
    await stack.http.writeOk(CHAT, {}, userOf(2));

    const err = await stack.http.writeErr(CHAT, {}, userOf(2));
    expect(err.httpStatus).toBe(429);
    expect(err.i18nKey).toBe("ai-foundation:errors.platform-budget-exceeded-no-reset-locked");
    expect(providerState.chatCalls).toBe(1);
  });

  test("a limit of 0 is a 403 with the locked not-in-tier key, provider not called", async () => {
    budget = budgetWith({ limit: 0 });
    const err = await stack.http.writeErr(CHAT, {}, userOf(3));
    expect(err.httpStatus).toBe(403);
    expect(err.i18nKey).toBe("ai-foundation:errors.platform-key-not-in-tier-locked");
    expect(providerState.chatCalls).toBe(0);
  });

  test("the locked texts do not send the tenant to an own key", () => {
    const lockedKeys = [
      AiFoundationI18nKeys.platformBudgetExceededLocked,
      AiFoundationI18nKeys.platformBudgetExceededNoResetLocked,
      AiFoundationI18nKeys.platformKeyNotInTierLocked,
    ];
    const keyHint = /api|schlüssel|key/i;
    for (const key of lockedKeys) {
      const text = lockedFoundation.translations[key];
      expect(text?.["en"]).toEqual(expect.any(String));
      expect(text?.["de"]).toEqual(expect.any(String));
      expect(text?.["en"]).not.toMatch(keyHint);
      expect(text?.["de"]).not.toMatch(keyHint);
    }
  });
});

describe("tenantConfigurable: false closes connections and standard models to tenants", () => {
  const CREATE = "ai-foundation:write:ai-connection:create";
  const adminOf = (n: number) =>
    createTestUser({ id: n + 1000, tenantId: testTenantId(n), roles: ["TenantAdmin"] });
  const systemAdminOf = (n: number) =>
    createTestUser({ id: n + 2000, tenantId: testTenantId(n), roles: ["SystemAdmin"] });

  test("a TenantAdmin cannot create, change or delete a connection, a SystemAdmin can", async () => {
    const denied = await stack.http.writeErr(
      CREATE,
      { name: "Mine", kind: "anthropic", apiKey: "sk-test-tenant-key" },
      adminOf(5),
    );
    expect(denied.httpStatus).toBe(403);

    const created = await stack.http.writeOk<{ id: string }>(
      CREATE,
      { name: "Set by operator", kind: "anthropic", apiKey: "sk-test-operator-key" },
      systemAdminOf(5),
    );
    for (const [handler, payload] of [
      [
        "ai-foundation:write:ai-connection:update",
        { id: created.id, version: 1, changes: { name: "Renamed" } },
      ],
      ["ai-foundation:write:ai-connection:delete", { id: created.id }],
    ] as const) {
      const err = await stack.http.writeErr(handler, payload, adminOf(5));
      expect(err.httpStatus).toBe(403);
    }
    await stack.http.writeOk(
      "ai-foundation:write:ai-connection:update",
      { id: created.id, version: 1, changes: { name: "Renamed by operator" } },
      systemAdminOf(5),
    );
  });

  test("a TenantAdmin still reads the connections it may not change", async () => {
    const list = await stack.http.queryOk<{ rows: { id: string }[] }>(
      "ai-foundation:query:list-connections",
      {},
      adminOf(5),
    );
    expect(list.rows.length).toBeGreaterThan(0);
  });

  test("a TenantAdmin cannot write the standard models, a SystemAdmin can", async () => {
    const write = (user: ReturnType<typeof adminOf>) =>
      stack.http.write(
        ConfigHandlers.set,
        { key: TEXT_CONNECTION_QN, value: PLATFORM_ANTHROPIC, scope: "tenant" },
        user,
      );
    expect((await write(adminOf(6))).status).toBeGreaterThanOrEqual(400);
    expect((await write(systemAdminOf(6))).status).toBe(200);
  });
});
