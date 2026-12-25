// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
// Tenant destroy through the REAL tenant-lifecycle pipeline (request-destruction write handler,
// then the destruction sweep job on the stack's worker-lane runner): the target tenant's AI
// connection (with its encrypted apiKey) and model catalog are gone, the control tenant's stay.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { createCapCounterFeature } from "@cosmicdrift/kumiko-bundled-features/cap-counter";
import { createComplianceProfilesFeature } from "@cosmicdrift/kumiko-bundled-features/compliance-profiles";
import {
  configValuesTable,
  createConfigAccessorFactory,
  createConfigFeature,
  createConfigResolver,
} from "@cosmicdrift/kumiko-bundled-features/config";
import { createJobsFeature } from "@cosmicdrift/kumiko-bundled-features/jobs";
import {
  createSecretsContext,
  createSecretsFeature,
} from "@cosmicdrift/kumiko-bundled-features/secrets";
import { userSessionTable } from "@cosmicdrift/kumiko-bundled-features/sessions";
import {
  createTenantFeature,
  tenantEntity,
  tenantTable,
} from "@cosmicdrift/kumiko-bundled-features/tenant";
import {
  createTenantLifecycleFeature,
  TenantLifecycleHandlers,
} from "@cosmicdrift/kumiko-bundled-features/tenant-lifecycle";
import { createUserFeature } from "@cosmicdrift/kumiko-bundled-features/user";
import { seedTenant } from "@cosmicdrift/kumiko-dev-server/testing";
import { entityTableFromRegistry, selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  defineFeature,
  type SessionUser,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { createEnvMasterKeyProvider } from "@cosmicdrift/kumiko-framework/secrets";
import { getTemporal } from "@cosmicdrift/kumiko-framework/time";
import { updateRowViaEventStore } from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import {
  AI_CONNECTION_ENTITY,
  AI_MODEL_CATALOG_ENTITY,
  aiConnectionEntity,
  aiModelCatalogEntity,
} from "../connections/entities.ts";
import type { LLMProviderPlugin } from "../connections/plugins.ts";
import { createAiFoundationFeature } from "../feature.ts";
import { aiFoundationTenantDataFeature } from "../tenant-data-feature.ts";

const listingProviderFeature = defineFeature("ai-provider-listing-test", (r) => {
  r.requires({ features: ["config"] });
  r.requires({ features: ["secrets"] });
  r.requires({ features: ["ai-foundation"] });
  const plugin: LLMProviderPlugin = {
    build: async () => {
      throw new Error("the destroy test never calls the model");
    },
    capabilitiesFor: async () => undefined,
    modelsFor: async () => [],
    defaultEndpoint: "https://provider.invalid/v1",
    listModels: async () => [{ id: "listed-model" }],
  };
  r.applyExtension({ name: "llmProvider", entity: "anthropic", ...plugin });
});

const CREATE = "ai-foundation:write:ai-connection:create";
const REFRESH = "ai-foundation:write:refresh-models";
const SET_PROFILE = "compliance-profiles:write:set-profile";
const RUN_SWEEP_JOB_QN = "tenant-lifecycle:job:run-tenant-destruction";
const SECRET_KEY = "sk-tenant-destroy-secret";

let stack: TestStack;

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
      createJobsFeature(),
      createUserFeature(),
      createTenantFeature(),
      createComplianceProfilesFeature(),
      createTenantLifecycleFeature(),
      createAiFoundationFeature(),
      aiFoundationTenantDataFeature,
      listingProviderFeature,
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
  // request-destruction revokes the tenant's sessions, so their table must exist.
  await unsafePushTables(stack.db, { configValuesTable, userSessionTable });
});

afterAll(async () => {
  await stack?.cleanup();
});

async function seedTenantWithConnection(
  name: string,
): Promise<{ tenantId: TenantId; admin: SessionUser; connectionId: string }> {
  const tenant = await seedTenant(stack, { persist: true, name });
  const admin = (await tenant.addUser(["Admin"])).session;
  await stack.http.writeOk(SET_PROFILE, { profileKey: "eu-dsgvo" }, admin);
  const connectionAdmin = tenant.admin.session;
  const created = await stack.http.writeOk<{ id: string }>(
    CREATE,
    { name: "Own connection", kind: "anthropic", apiKey: SECRET_KEY },
    connectionAdmin,
  );
  await stack.http.writeOk(REFRESH, { connectionId: created.id }, connectionAdmin);
  return { tenantId: tenant.id, admin, connectionId: created.id };
}

const connectionRows = (tenantId: TenantId) =>
  selectMany(
    stack.db,
    entityTableFromRegistry(stack.registry, AI_CONNECTION_ENTITY, aiConnectionEntity),
    { tenantId },
  );

const catalogRows = (tenantId: TenantId) =>
  selectMany(
    stack.db,
    entityTableFromRegistry(stack.registry, AI_MODEL_CATALOG_ENTITY, aiModelCatalogEntity),
    { tenantId },
  );

async function tenantStatus(tenantId: TenantId): Promise<string | undefined> {
  const rows = await selectMany<{ status: string }>(stack.db, tenantTable, { id: tenantId });
  return rows[0]?.status;
}

describe("ai-foundation tenant destroy: real pipeline", () => {
  test("erases the target tenant's connection and catalog, leaves the control tenant's untouched", async () => {
    const target = await seedTenantWithConnection("ai-destroy-target");
    const control = await seedTenantWithConnection("ai-destroy-control");
    const { tenantId: targetTenantId } = target;
    const { tenantId: controlTenantId } = control;

    expect((await connectionRows(targetTenantId)).map((r) => r["id"])).toEqual([
      target.connectionId,
    ]);
    expect(await catalogRows(targetTenantId)).toHaveLength(1);

    await stack.http.writeOk(TenantLifecycleHandlers.requestDestruction, {}, target.admin);
    expect(await tenantStatus(targetTenantId)).toBe("destroyRequested");

    // The job has no injectable clock, so the grace period is moved into the past directly.
    const past = getTemporal().Now.instant().subtract({ hours: 1 });
    await updateRowViaEventStore(
      stack.db,
      { table: tenantTable, entity: tenantEntity, entityName: "tenant" },
      { id: targetTenantId },
      { gracePeriodEnd: past },
      { tenantId: targetTenantId },
    );

    let status = await tenantStatus(targetTenantId);
    for (let i = 0; i < 20 && status !== "destroyed" && status !== "destroyFailed"; i++) {
      await stack.jobRunner?.dispatch(RUN_SWEEP_JOB_QN, {});
      await stack.drainJobs();
      status = await tenantStatus(targetTenantId);
    }
    expect(status).toBe("destroyed");

    expect(await connectionRows(targetTenantId)).toHaveLength(0);
    expect(await catalogRows(targetTenantId)).toHaveLength(0);

    const remaining = await connectionRows(controlTenantId);
    expect(remaining.map((r) => r["id"])).toEqual([control.connectionId]);
    expect(await catalogRows(controlTenantId)).toHaveLength(1);
    expect(await tenantStatus(controlTenantId)).toBe("active");
  });
});
