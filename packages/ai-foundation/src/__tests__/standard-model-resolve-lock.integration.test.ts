// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
// Resolve-time counterpart of the standard model lock: while the effective connection is a
// platform one, no tenant row, prompt model or prompt effort decides model or effort, the
// operator value does. Real stack, real HTTP; the plugin records what it was built with.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { createCapCounterFeature } from "@cosmicdrift/kumiko-bundled-features/cap-counter";
import {
  buildEnvConfigOverrides,
  ConfigHandlers,
  ConfigQueries,
  configValueEntity,
  configValuesTable,
  createConfigAccessorFactory,
  createConfigFeature,
  createConfigResolver,
} from "@cosmicdrift/kumiko-bundled-features/config";
import {
  createSecretsContext,
  createSecretsFeature,
} from "@cosmicdrift/kumiko-bundled-features/secrets";
import { executeRawQuery, transaction } from "@cosmicdrift/kumiko-framework/db";
import { defineFeature, defineWriteHandler } from "@cosmicdrift/kumiko-framework/engine";
import { createEnvMasterKeyProvider } from "@cosmicdrift/kumiko-framework/secrets";
import { createTestUser, TestUsers, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { seedRowViaEventStore, waitFor } from "@cosmicdrift/kumiko-testing/helpers";
import { setupTestStack, type TestStack } from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import { STANDARD_MODEL_LOCK_NAMESPACE } from "../connections/standard-model-lock.ts";
import { resolveProviderForModelSettings } from "../factory.ts";
import { createAiFoundationFeature, type LLMProviderPlugin } from "../feature.ts";
import type { AiEffort, LLMProvider, ModelCapabilities } from "../providers/types.ts";
import { AI_EFFORTS } from "../providers/types.ts";
import { PLATFORM_CONNECTION_IDS } from "../web.ts";

const LLM_ID = "anthropic";
const KEYLESS_ADAPTER_ID = "keyless-adapter";
const PLATFORM_REF = PLATFORM_CONNECTION_IDS.anthropic;
const OPERATOR_MODEL = "m-operator";
const TENANT_MODEL = "m-tenant";
const PROMPT_MODEL = "m-prompt";
const OPERATOR_IMAGE_MODEL = "m-operator-image";
const MODELS = [OPERATOR_MODEL, TENANT_MODEL, PROMPT_MODEL, OPERATOR_IMAGE_MODEL];
const TEXT_CONNECTION = "ai-foundation:config:text-connection";
const TEXT_MODEL = "ai-foundation:config:text-model";
const IMAGE_CONNECTION = "ai-foundation:config:image-connection";
const IMAGE_MODEL = "ai-foundation:config:image-model";
const DEFAULT_EFFORT = "ai-foundation:config:default-effort";
const CREATE_CONNECTION = "ai-foundation:write:ai-connection:create";
const PROBE = "test-resolve-lock:write:probe";
const CAPABILITIES_QN = "ai-foundation:query:model-capabilities";
const RESET_MODELS = "ai-foundation:write:reset-models-on-platform-switch";
const CAPABILITIES: ModelCapabilities = {
  efforts: ["low", "medium", "high"],
  maxOutputTokens: 1000,
  maxNonStreamingOutputTokens: 1000,
  inputMimeTypes: [],
  toolUse: false,
  forcedToolChoice: false,
  streaming: false,
};

const builtModels: string[] = [];
const chatEfforts: (AiEffort | undefined)[] = [];

const llmFeature = defineFeature("test-resolve-lock-llm", (r) => {
  r.requires({ features: ["ai-foundation"] });
  const provider: LLMProvider = {
    id: LLM_ID,
    displayName: LLM_ID,
    capabilities: CAPABILITIES,
    chat: async (request) => {
      chatEfforts.push(request.effort);
      return {
        text: "ok",
        toolCalls: [],
        usage: { inputTokens: 1, outputTokens: 1 },
        stopReason: "end_turn",
      };
    },
  };
  const plugin: LLMProviderPlugin = {
    build: async (_ctx, _tenantId, overrides) => {
      builtModels.push(overrides.model);
      return provider;
    },
    capabilitiesFor: async (_ctx, _scope, model) =>
      MODELS.includes(model) ? CAPABILITIES : undefined,
    modelsFor: async () => MODELS,
    defaultModel: OPERATOR_MODEL,
  };
  r.applyExtension({ name: "llmProvider", entity: LLM_ID, ...plugin });
  r.applyExtension({ name: "llmProvider", entity: KEYLESS_ADAPTER_ID, ...plugin });
});

const probeFeature = defineFeature("test-resolve-lock", (r) => {
  r.requires({ features: ["ai-foundation"] });
  r.writeHandler(
    defineWriteHandler({
      name: "probe",
      schema: z.object({
        providerId: z.string().optional(),
        model: z.string().optional(),
        effort: z.enum(AI_EFFORTS).optional(),
        capability: z.enum(["text", "image"]).optional(),
      }),
      access: { roles: ["TenantAdmin"] },
      handler: async (event, ctx) => {
        const { capability, ...settings } = event.payload;
        const provider = await resolveProviderForModelSettings(
          ctx,
          event.user.tenantId,
          settings,
          PROBE,
          capability,
        );
        await provider.chat({ cacheable: [], messages: [] });
        return { isSuccess: true, data: {} };
      },
    }),
  );
});

let stack: TestStack;
const adminOf = (n: number) =>
  createTestUser({ id: n + 1000, tenantId: testTenantId(n), roles: ["TenantAdmin"] });

async function createOwnConnection(tenantN: number): Promise<string> {
  const created = await stack.http.writeOk<{ id: string }>(
    CREATE_CONNECTION,
    { name: "Own", kind: "anthropic", apiKey: "sk-test-placeholder" },
    adminOf(tenantN),
  );
  return created.id;
}

async function useOwnConnectionWithTenantValues(tenantN: number): Promise<void> {
  const admin = adminOf(tenantN);
  await stack.http.writeOk(
    ConfigHandlers.set,
    { key: TEXT_CONNECTION, value: await createOwnConnection(tenantN) },
    admin,
  );
  await stack.http.writeOk(ConfigHandlers.set, { key: TEXT_MODEL, value: TENANT_MODEL }, admin);
  await stack.http.writeOk(ConfigHandlers.set, { key: DEFAULT_EFFORT, value: "low" }, admin);
}

async function probe(tenantN: number, payload: Record<string, unknown> = {}) {
  builtModels.length = 0;
  chatEfforts.length = 0;
  await stack.http.writeOk(PROBE, payload, adminOf(tenantN));
  return { model: builtModels.at(-1), effort: chatEfforts.at(-1) };
}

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
      createAiFoundationFeature({ resolvePlatformModels: () => MODELS }),
      llmFeature,
      probeFeature,
    ],
    jobs: { consumerLane: "worker", getActiveTenantIds: async () => [] },
    extraContext: ({ db, registry }) => {
      const resolver = createConfigResolver({
        appOverrides: buildEnvConfigOverrides(registry, { AI_TEXT_CONNECTION: PLATFORM_REF }),
      });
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
      key: `ai-foundation:config:platform-${LLM_ID}-api-key`,
      value: "sk-platform",
      scope: "system",
    },
    TestUsers.systemAdmin,
  );
  await stack.http.writeOk(
    ConfigHandlers.set,
    { key: TEXT_MODEL, value: OPERATOR_MODEL, scope: "system" },
    TestUsers.systemAdmin,
  );
  await stack.http.writeOk(
    ConfigHandlers.set,
    { key: DEFAULT_EFFORT, value: "high", scope: "system" },
    TestUsers.systemAdmin,
  );
});

afterAll(async () => {
  await stack.cleanup();
});

beforeEach(() => {
  builtModels.length = 0;
  chatEfforts.length = 0;
});

describe("standard model resolve on a platform connection", () => {
  test("an own connection keeps tenant model, tenant effort and prompt settings", async () => {
    await useOwnConnectionWithTenantValues(1);

    expect(await probe(1)).toEqual({ model: TENANT_MODEL, effort: "low" });
    expect(await probe(1, { model: PROMPT_MODEL, effort: "medium" })).toEqual({
      model: PROMPT_MODEL,
      effort: "medium",
    });
  });

  test("after switching to a platform connection the operator model and effort apply", async () => {
    await useOwnConnectionWithTenantValues(2);
    await stack.http.writeOk(
      ConfigHandlers.set,
      { key: TEXT_CONNECTION, value: PLATFORM_REF },
      adminOf(2),
    );

    expect(await probe(2)).toEqual({ model: OPERATOR_MODEL, effort: "high" });
    expect(await probe(2, { model: PROMPT_MODEL, effort: "medium" })).toEqual({
      model: OPERATOR_MODEL,
      effort: "high",
    });
  });

  test("a tenant without a connection row runs on the operator values", async () => {
    expect(await probe(3, { model: PROMPT_MODEL, effort: "low" })).toEqual({
      model: OPERATOR_MODEL,
      effort: "high",
    });
  });

  test("an operator value that points at a keyless adapter leaves the tenant's model and effort in force", async () => {
    const admin = adminOf(10);
    await stack.http.writeOk(
      ConfigHandlers.set,
      { key: TEXT_CONNECTION, value: KEYLESS_ADAPTER_ID, scope: "system" },
      TestUsers.systemAdmin,
    );
    try {
      await stack.http.writeOk(ConfigHandlers.set, { key: TEXT_MODEL, value: TENANT_MODEL }, admin);
      await stack.http.writeOk(ConfigHandlers.set, { key: DEFAULT_EFFORT, value: "low" }, admin);

      expect(await probe(10)).toEqual({ model: TENANT_MODEL, effort: "low" });
    } finally {
      await stack.http.writeOk(
        ConfigHandlers.reset,
        { key: TEXT_CONNECTION, scope: "system" },
        TestUsers.systemAdmin,
      );
    }
  });

  test("a prompt naming the platform connection gets the operator model and effort", async () => {
    await useOwnConnectionWithTenantValues(4);

    expect(
      await probe(4, { providerId: PLATFORM_REF, model: PROMPT_MODEL, effort: "medium" }),
    ).toEqual({ model: OPERATOR_MODEL, effort: "high" });
  });

  test("a prompt naming an own connection keeps its model and effort", async () => {
    const own = await createOwnConnection(5);

    expect(await probe(5, { providerId: own, model: PROMPT_MODEL, effort: "medium" })).toEqual({
      model: PROMPT_MODEL,
      effort: "medium",
    });
  });
});

async function withOperatorImageAssignment(run: () => Promise<void>): Promise<void> {
  await stack.http.writeOk(
    ConfigHandlers.set,
    { key: IMAGE_CONNECTION, value: PLATFORM_REF, scope: "system" },
    TestUsers.systemAdmin,
  );
  await stack.http.writeOk(
    ConfigHandlers.set,
    { key: IMAGE_MODEL, value: OPERATOR_IMAGE_MODEL, scope: "system" },
    TestUsers.systemAdmin,
  );
  try {
    await run();
  } finally {
    for (const key of [IMAGE_MODEL, IMAGE_CONNECTION]) {
      await stack.http.writeOk(
        ConfigHandlers.reset,
        { key, scope: "system" },
        TestUsers.systemAdmin,
      );
    }
  }
}

describe("a step naming the platform connection, by required capability", () => {
  test("an image step runs on the operator's image model, whether or not it names a model", async () => {
    await withOperatorImageAssignment(async () => {
      expect(await probe(13, { providerId: PLATFORM_REF, capability: "image" })).toEqual({
        model: OPERATOR_IMAGE_MODEL,
        effort: "high",
      });
      expect(
        await probe(13, { providerId: PLATFORM_REF, model: PROMPT_MODEL, capability: "image" }),
      ).toEqual({ model: OPERATOR_IMAGE_MODEL, effort: "high" });
    });
  });

  test("a text step keeps the operator's text model while an image assignment exists", async () => {
    await withOperatorImageAssignment(async () => {
      expect(await probe(14, { providerId: PLATFORM_REF })).toEqual({
        model: OPERATOR_MODEL,
        effort: "high",
      });
      expect(await probe(14, { providerId: PLATFORM_REF, model: PROMPT_MODEL })).toEqual({
        model: OPERATOR_MODEL,
        effort: "high",
      });
    });
  });

  test("an image step falls back to the operator's text model without an image assignment", async () => {
    expect(
      await probe(15, { providerId: PLATFORM_REF, model: PROMPT_MODEL, capability: "image" }),
    ).toEqual({ model: OPERATOR_MODEL, effort: "high" });
  });
});

describe("model capabilities of the platform connection, by capability", () => {
  const modelOf = (tenantN: number, capability?: "text" | "image") =>
    stack.http.queryOk<{ model: string } | null>(
      CAPABILITIES_QN,
      { providerId: PLATFORM_REF, ...(capability && { capability }) },
      adminOf(tenantN),
    );

  test("an image question answers with the operator's image model, a text question with the text model", async () => {
    await withOperatorImageAssignment(async () => {
      expect(await modelOf(16, "image")).toMatchObject({ model: OPERATOR_IMAGE_MODEL });
      expect(await modelOf(16, "text")).toMatchObject({ model: OPERATOR_MODEL });
      expect(await modelOf(16)).toMatchObject({ model: OPERATOR_MODEL });
    });
  });

  test("an image question falls back to the text model without an image assignment", async () => {
    expect(await modelOf(17, "image")).toMatchObject({ model: OPERATOR_MODEL });
  });
});

describe("model capabilities of an own connection", () => {
  test("without a model it answers with the adapter default, not the tenant's standard model", async () => {
    const own = await createOwnConnection(18);
    await stack.http.writeOk(ConfigHandlers.set, { key: TEXT_CONNECTION, value: own }, adminOf(18));
    await stack.http.writeOk(
      ConfigHandlers.set,
      { key: TEXT_MODEL, value: TENANT_MODEL },
      adminOf(18),
    );
    const capabilities = await stack.http.queryOk<{ model: string } | null>(
      CAPABILITIES_QN,
      { providerId: own },
      adminOf(18),
    );
    expect(capabilities).toMatchObject({ model: OPERATOR_MODEL });
  });
});

type Cascade = {
  levels: { source: string; hasValue: boolean; value?: unknown }[];
};

/** The level that decides the value a tenant sees for a key. */
async function activeLevel(tenantN: number, key: string) {
  const cascades = await stack.http.queryOk<Record<string, Cascade>>(
    ConfigQueries.cascade,
    { keys: [key] },
    adminOf(tenantN),
  );
  return cascades[key]?.levels.find((level) => level.hasValue);
}

async function isBlockedBy(blockerPid: number): Promise<boolean> {
  const rows = await executeRawQuery(
    stack.db,
    "SELECT 1 FROM pg_locks WHERE NOT granted AND $1 = ANY(pg_blocking_pids(pid))",
    [blockerPid],
  );
  return rows.length > 0;
}

async function standardModelLockWaiterExists(): Promise<boolean> {
  const rows = await executeRawQuery(
    stack.db,
    "SELECT 1 FROM pg_locks WHERE locktype = 'advisory' AND NOT granted AND classid::bigint = $1 AND objsubid = 2",
    [STANDARD_MODEL_LOCK_NAMESPACE],
  );
  return rows.length > 0;
}

const POLL_DELAYS_MS = Array.from({ length: 1000 }, () => 10);

describe("switching a capability to a platform connection", () => {
  test("removes the tenant's model and effort rows; switching back keeps the operator values", async () => {
    await useOwnConnectionWithTenantValues(6);
    expect(await activeLevel(6, TEXT_MODEL)).toMatchObject({
      source: "tenant-row",
      value: TENANT_MODEL,
    });

    await stack.http.writeOk(
      ConfigHandlers.set,
      { key: TEXT_CONNECTION, value: PLATFORM_REF },
      adminOf(6),
    );
    await stack.drainJobs();

    expect(await activeLevel(6, TEXT_MODEL)).toMatchObject({
      source: "system-row",
      value: OPERATOR_MODEL,
    });
    expect(await activeLevel(6, DEFAULT_EFFORT)).toMatchObject({
      source: "system-row",
      value: "high",
    });

    await stack.http.writeOk(
      ConfigHandlers.set,
      { key: TEXT_CONNECTION, value: await createOwnConnection(6) },
      adminOf(6),
    );
    await stack.drainJobs();

    expect(await activeLevel(6, TEXT_MODEL)).toMatchObject({ value: OPERATOR_MODEL });
  });

  test("a job that runs after switching back does not delete the model chosen since", async () => {
    await useOwnConnectionWithTenantValues(9);
    const ownId = await createOwnConnection(9);
    await stack.http.writeOk(
      ConfigHandlers.set,
      { key: TEXT_CONNECTION, value: PLATFORM_REF },
      adminOf(9),
    );
    await stack.http.writeOk(
      ConfigHandlers.set,
      { key: TEXT_CONNECTION, value: ownId },
      adminOf(9),
    );
    await stack.http.writeOk(
      ConfigHandlers.set,
      { key: TEXT_MODEL, value: TENANT_MODEL },
      adminOf(9),
    );
    await stack.drainJobs();

    expect(await activeLevel(9, TEXT_MODEL)).toMatchObject({
      source: "tenant-row",
      value: TENANT_MODEL,
    });
  });

  test("a model write during a running reset waits for it and is kept", async () => {
    await useOwnConnectionWithTenantValues(10);
    await stack.drainJobs();
    const ownId = await createOwnConnection(10);

    // The test transaction holds the tenant's text-model row, so the reset stalls on deleting it.
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let signalLocked: (pid: number) => void = () => {};
    const locked = new Promise<number>((resolve) => {
      signalLocked = resolve;
    });
    const holder = transaction(stack.db, async (tx) => {
      const [backend] = await executeRawQuery<{ pid: number }>(
        tx,
        "SELECT pg_backend_pid() AS pid",
      );
      await executeRawQuery(
        tx,
        `SELECT 1 FROM ${configValueEntity.table} WHERE tenant_id = $1 AND key = $2 AND user_id IS NULL FOR UPDATE`,
        [testTenantId(10), TEXT_MODEL],
      );
      if (!backend) throw new Error("pg_backend_pid returned no row");
      signalLocked(backend.pid);
      await gate;
    });
    const holderPid = await locked;

    await stack.http.writeOk(
      ConfigHandlers.set,
      { key: TEXT_CONNECTION, value: PLATFORM_REF },
      adminOf(10),
    );
    const drained = stack.drainJobs();
    // The reset has read the platform connection once it is blocked on the held row.
    await waitFor(() => isBlockedBy(holderPid), { delays: POLL_DELAYS_MS });
    await stack.http.writeOk(
      ConfigHandlers.set,
      { key: TEXT_CONNECTION, value: ownId },
      adminOf(10),
    );

    const effortWrite = stack.http.writeOk(
      ConfigHandlers.set,
      { key: DEFAULT_EFFORT, value: "medium" },
      adminOf(10),
    );
    // Without the lock the effort write ends first; with it, it queues behind the reset.
    let stopWaiterPolling = false;
    const lockWaiter = waitFor(
      async () => stopWaiterPolling || (await standardModelLockWaiterExists()),
      { delays: POLL_DELAYS_MS },
    );
    await Promise.race([effortWrite, lockWaiter]);
    stopWaiterPolling = true;
    await lockWaiter;

    release();
    await holder;
    await effortWrite;
    await drained;
    await stack.drainJobs();

    expect(await activeLevel(10, DEFAULT_EFFORT)).toMatchObject({
      source: "tenant-row",
      value: "medium",
    });
  });

  test("removing the own connection falls back to the platform and drops the tenant's rows", async () => {
    await useOwnConnectionWithTenantValues(12);
    await stack.drainJobs();
    expect(await activeLevel(12, TEXT_MODEL)).toMatchObject({ source: "tenant-row" });

    await stack.http.writeOk(ConfigHandlers.reset, { key: TEXT_CONNECTION }, adminOf(12));
    await stack.drainJobs();

    expect(await activeLevel(12, TEXT_MODEL)).toMatchObject({
      source: "system-row",
      value: OPERATOR_MODEL,
    });
    expect(await activeLevel(12, DEFAULT_EFFORT)).toMatchObject({
      source: "system-row",
      value: "high",
    });
  });

  test("writing another config key does not reset the tenant's model rows", async () => {
    // The validator refuses model writes on a platform connection, so the rows are seeded.
    const seedTenantValue = (key: string, value: string) =>
      seedRowViaEventStore(stack.db, configValuesTable, {
        tenantId: testTenantId(13),
        key,
        value: JSON.stringify(value),
      });
    await seedTenantValue(TEXT_MODEL, TENANT_MODEL);
    await stack.drainJobs();
    await seedTenantValue(DEFAULT_EFFORT, "low");
    await stack.drainJobs();

    expect(await activeLevel(13, TEXT_MODEL)).toMatchObject({
      source: "tenant-row",
      value: TENANT_MODEL,
    });
  });

  test("an own connection keeps the tenant's rows", async () => {
    await useOwnConnectionWithTenantValues(8);
    await stack.drainJobs();

    expect(await activeLevel(8, TEXT_MODEL)).toMatchObject({ value: TENANT_MODEL });
  });

  test("a tenant admin cannot call the reset handler directly", async () => {
    await useOwnConnectionWithTenantValues(11);

    const err = await stack.http.writeErr(RESET_MODELS, { capability: "text" }, adminOf(11));

    expect(err.httpStatus).toBe(403);
    expect(err.code).toBe("access_denied");
    expect(await activeLevel(11, TEXT_MODEL)).toMatchObject({
      source: "tenant-row",
      value: TENANT_MODEL,
    });
  });
});
