// Platform model catalogs live once under the system tenant: written by the tenant-less platform
// job or a SystemAdmin refresh, read by every tenant, and the old per-tenant copies are removed.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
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
import {
  createEventStoreExecutor,
  entityTableFromRegistry,
  selectMany,
} from "@cosmicdrift/kumiko-framework/db";
import {
  createSystemUser,
  defineFeature,
  SYSTEM_TENANT_ID,
} from "@cosmicdrift/kumiko-framework/engine";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { createEnvMasterKeyProvider } from "@cosmicdrift/kumiko-framework/secrets";
import { createTestUser, TestUsers, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { createTenantDb } from "@cosmicdrift/kumiko-testing/helpers";
import { setupTestStack, type TestStack } from "@cosmicdrift/kumiko-testing/stack";
import { AI_MODEL_CATALOG_ENTITY, aiModelCatalogEntity } from "../connections/entities.ts";
import type { LLMProviderPlugin } from "../connections/plugins.ts";
import { createAiFoundationFeature } from "../feature.ts";
import {
  PLATFORM_ANTHROPIC,
  PLATFORM_ANTHROPIC_KEY_QN,
  PLATFORM_KEY,
  TENANT_KEY,
} from "./metering-test-fixtures.ts";

const LISTED_MODELS = [{ id: "listed-model-a" }, { id: "listed-model-b" }];
let listedModels: readonly { readonly id: string; readonly contextLength?: number }[] =
  LISTED_MODELS;

const listingProviderFeature = defineFeature("ai-platform-catalog-listing-test", (r) => {
  r.requires({ features: ["config"] });
  r.requires({ features: ["secrets"] });
  r.requires({ features: ["ai-foundation"] });
  const plugin: LLMProviderPlugin = {
    build: async () => {
      throw new Error("the catalog test never calls the model");
    },
    capabilitiesFor: async () => undefined,
    modelsFor: async () => [],
    defaultEndpoint: "https://provider.invalid/v1",
    listModels: async () => listedModels,
  };
  r.applyExtension({ name: "llmProvider", entity: "anthropic", ...plugin });
});

const REFRESH = "ai-foundation:write:refresh-models";
const CREATE = "ai-foundation:write:ai-connection:create";
const LIST_CONNECTIONS = "ai-foundation:query:list-connections";
const JOB_PLATFORM = "ai-foundation:job:refresh-platform-model-catalogs";
const JOB_TENANT = "ai-foundation:job:refresh-model-catalogs";
const JOB_CLEANUP = "ai-foundation:job:remove-tenant-platform-catalogs";

const tenantA = testTenantId(41);
const tenantB = testTenantId(42);
const adminA = createTestUser({ id: 1041, tenantId: tenantA, roles: ["TenantAdmin"] });
const adminB = createTestUser({ id: 1042, tenantId: tenantB, roles: ["TenantAdmin"] });
const systemAdmin = TestUsers.systemAdmin;

let stack: TestStack;
let activeTenants: readonly string[] = [];

type CatalogRow = {
  id: string;
  tenantId: string;
  connectionId: string;
  modelCount: number | null;
  status: string;
};

const catalogTable = () =>
  entityTableFromRegistry(stack.registry, AI_MODEL_CATALOG_ENTITY, aiModelCatalogEntity);

const catalogRowsOf = (where: Record<string, unknown>) =>
  selectMany<CatalogRow>(stack.db, catalogTable(), where);

async function runJob(qn: string) {
  await stack.jobRunner?.dispatch(qn, {});
  await stack.drainJobs();
}

async function platformRowOf(connectionId: string): Promise<readonly CatalogRow[]> {
  return catalogRowsOf({ connectionId });
}

type ListedConnection = {
  id: string;
  isPlatform: boolean;
  modelCount: number | null;
  status: string;
};

async function platformConnectionSeenBy(
  user: typeof adminA,
): Promise<ListedConnection | undefined> {
  const { rows } = await stack.http.queryOk<{ rows: ListedConnection[] }>(
    LIST_CONNECTIONS,
    {},
    user,
  );
  return rows.find((row) => row.isPlatform && row.id === PLATFORM_ANTHROPIC);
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
      createAiFoundationFeature(),
      listingProviderFeature,
    ],
    jobs: { consumerLane: "worker", getActiveTenantIds: async () => [...activeTenants] },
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
    { key: PLATFORM_ANTHROPIC_KEY_QN, value: PLATFORM_KEY, scope: "system" },
    systemAdmin,
  );
});

afterAll(async () => {
  await stack?.cleanup();
});

describe("platform model catalog under the system tenant", () => {
  test("the tenant-less platform job writes one system-tenant row on a system-tenant stream", async () => {
    activeTenants = [tenantA, tenantB];
    await runJob(JOB_PLATFORM);

    const rows = await platformRowOf(PLATFORM_ANTHROPIC);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.tenantId).toBe(SYSTEM_TENANT_ID);
    expect(rows[0]?.modelCount).toBe(LISTED_MODELS.length);
    expect(rows[0]?.status).toBe("connected");

    const events = await selectMany<{ tenantId: string }>(stack.db, eventsTable, {
      aggregateId: rows[0]?.id,
    });
    expect(events.length).toBeGreaterThan(0);
    expect(events.every((event) => event.tenantId === SYSTEM_TENANT_ID)).toBe(true);
  });

  test("every tenant sees the system-tenant listing on the platform connection", async () => {
    for (const admin of [adminA, adminB]) {
      const seen = await platformConnectionSeenBy(admin);
      expect(seen?.modelCount).toBe(LISTED_MODELS.length);
      expect(seen?.status).toBe("connected");
    }
  });

  test("a SystemAdmin refresh updates the same row", async () => {
    const refreshed = await stack.http.writeOk<{ connectionId: string }>(
      REFRESH,
      { connectionId: PLATFORM_ANTHROPIC },
      systemAdmin,
    );
    expect(refreshed.connectionId).toBe(PLATFORM_ANTHROPIC);

    const rows = await platformRowOf(PLATFORM_ANTHROPIC);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.tenantId).toBe(SYSTEM_TENANT_ID);
    expect(await catalogRowsOf({ tenantId: systemAdmin.tenantId })).toHaveLength(0);
  });

  test("a refresh appends an event only when the listing changed", async () => {
    const rowId = (await platformRowOf(PLATFORM_ANTHROPIC))[0]?.id;
    const eventCount = async () =>
      (await selectMany(stack.db, eventsTable, { aggregateId: rowId })).length;
    const refresh = () =>
      stack.http.writeOk(REFRESH, { connectionId: PLATFORM_ANTHROPIC }, systemAdmin);
    const before = await eventCount();

    await refresh();
    expect(await eventCount()).toBe(before);

    listedModels = [...LISTED_MODELS, { id: "listed-model-c" }];
    try {
      await refresh();
    } finally {
      listedModels = LISTED_MODELS;
    }
    expect(await eventCount()).toBe(before + 1);
    expect((await platformRowOf(PLATFORM_ANTHROPIC))[0]?.modelCount).toBe(3);

    await refresh();
    expect((await platformRowOf(PLATFORM_ANTHROPIC))[0]?.modelCount).toBe(LISTED_MODELS.length);
  });

  test("a change in a single field of one model is stored", async () => {
    const rowId = (await platformRowOf(PLATFORM_ANTHROPIC))[0]?.id;
    const eventCount = async () =>
      (await selectMany(stack.db, eventsTable, { aggregateId: rowId })).length;
    const refresh = () =>
      stack.http.writeOk(REFRESH, { connectionId: PLATFORM_ANTHROPIC }, systemAdmin);
    const before = await eventCount();

    listedModels = [{ id: "listed-model-a", contextLength: 1000 }, LISTED_MODELS[1] ?? { id: "x" }];
    try {
      await refresh();
    } finally {
      listedModels = LISTED_MODELS;
    }
    expect(await eventCount()).toBe(before + 1);

    await refresh();
    expect(await eventCount()).toBe(before + 2);
  });

  test("a TenantAdmin cannot refresh a platform connection and leaves no tenant row", async () => {
    const denied = await stack.http.writeErr(REFRESH, { connectionId: PLATFORM_ANTHROPIC }, adminA);
    expect(denied.httpStatus).toBe(403);
    expect(await catalogRowsOf({ tenantId: tenantA })).toHaveLength(0);
  });

  test("the per-tenant refresh job covers only own connections", async () => {
    activeTenants = [tenantA, tenantB];
    await runJob(JOB_TENANT);
    expect(await catalogRowsOf({ tenantId: tenantA })).toHaveLength(0);
    expect(await catalogRowsOf({ tenantId: tenantB })).toHaveLength(0);
    expect(await platformRowOf(PLATFORM_ANTHROPIC)).toHaveLength(1);
  });

  test("the boot cleanup removes old per-tenant platform rows and keeps the rest, idempotently", async () => {
    const own = await stack.http.writeOk<{ id: string }>(
      CREATE,
      { name: "B own", kind: "anthropic", apiKey: TENANT_KEY },
      adminB,
    );
    await stack.http.writeOk(REFRESH, { connectionId: own.id }, adminB);
    expect(await catalogRowsOf({ tenantId: tenantB, connectionId: own.id })).toHaveLength(1);

    const executor = createEventStoreExecutor(catalogTable(), aiModelCatalogEntity, {
      entityName: AI_MODEL_CATALOG_ENTITY,
    });
    const created = await executor.create(
      { connectionId: PLATFORM_ANTHROPIC, status: "unchecked" },
      createSystemUser(tenantA),
      createTenantDb({
        db: stack.db,
        tenantId: tenantA,
        mode: "system",
        reason: "test seeds a stale catalog row the cleanup job must remove",
      }),
    );
    if (!created.isSuccess) throw new Error("old catalog row was not created");
    expect(await catalogRowsOf({ tenantId: tenantA })).toHaveLength(1);

    activeTenants = [tenantA, tenantB, SYSTEM_TENANT_ID];
    await runJob(JOB_CLEANUP);
    await runJob(JOB_CLEANUP);

    expect(await catalogRowsOf({ tenantId: tenantA })).toHaveLength(0);
    expect(await catalogRowsOf({ tenantId: tenantB, connectionId: own.id })).toHaveLength(1);
    const systemRows = await platformRowOf(PLATFORM_ANTHROPIC);
    expect(systemRows).toHaveLength(1);
    expect(systemRows[0]?.tenantId).toBe(SYSTEM_TENANT_ID);
  });
});
