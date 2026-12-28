// Tenant destroy through the real tenant-lifecycle pipeline: the destroyed tenant's model profiles
// are gone, the control tenant's stay.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import {
  aiFoundationTenantDataFeature,
  createAiFoundationFeature,
} from "@cosmicdrift/kumiko-ai-foundation";
import { createCapCounterFeature } from "@cosmicdrift/kumiko-bundled-features/cap-counter";
import { createComplianceProfilesFeature } from "@cosmicdrift/kumiko-bundled-features/compliance-profiles";
import {
  configValuesTable,
  createConfigAccessorFactory,
  createConfigFeature,
  createConfigResolver,
} from "@cosmicdrift/kumiko-bundled-features/config";
import { createDataRetentionFeature } from "@cosmicdrift/kumiko-bundled-features/data-retention";
import { createJobsFeature } from "@cosmicdrift/kumiko-bundled-features/jobs";
import {
  createSecretsContext,
  createSecretsFeature,
} from "@cosmicdrift/kumiko-bundled-features/secrets";
import { userSessionTable } from "@cosmicdrift/kumiko-bundled-features/sessions";
import { createTenantFeature, tenantTable } from "@cosmicdrift/kumiko-bundled-features/tenant";
import {
  createTenantLifecycleFeature,
  TenantLifecycleHandlers,
} from "@cosmicdrift/kumiko-bundled-features/tenant-lifecycle";
import { createUserFeature } from "@cosmicdrift/kumiko-bundled-features/user";
import { seedTenant } from "@cosmicdrift/kumiko-dev-server/testing";
import { entityTableFromRegistry, selectMany } from "@cosmicdrift/kumiko-framework/db";
import type { SessionUser, TenantId } from "@cosmicdrift/kumiko-framework/engine";
import { createEnvMasterKeyProvider } from "@cosmicdrift/kumiko-framework/secrets";
import { getTemporal } from "@cosmicdrift/kumiko-framework/time";
import { createManualClock } from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import {
  aiProviderOpenAICompatFeature,
  aiProviderOpenAICompatTenantDataFeature,
  MODEL_PROFILE_ENTITY_NAME,
  modelProfileEntity,
} from "../index.ts";

const SET_PROFILE = "compliance-profiles:write:set-profile";
const RUN_SWEEP_JOB_QN = "tenant-lifecycle:job:run-tenant-destruction";

const clock = createManualClock(getTemporal().Now.instant());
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
      createDataRetentionFeature(),
      createTenantLifecycleFeature(),
      createAiFoundationFeature(),
      aiFoundationTenantDataFeature,
      aiProviderOpenAICompatFeature,
      aiProviderOpenAICompatTenantDataFeature,
    ],
    jobs: { consumerLane: "worker", getActiveTenantIds: async () => [] },
    extraContext: ({ db, registry }) => {
      const resolver = createConfigResolver();
      return {
        configResolver: resolver,
        configAccessorFactory: createConfigAccessorFactory(registry, resolver),
        secrets: createSecretsContext({ db, registry, masterKeyProvider }),
        clock,
      };
    },
  });
  await unsafePushTables(stack.db, { configValuesTable, userSessionTable });
});

afterAll(async () => {
  await stack?.cleanup();
});

async function seedTenantWithProfile(name: string): Promise<{
  tenantId: TenantId;
  admin: SessionUser;
}> {
  const tenant = await seedTenant(stack, { persist: true, name });
  const admin = (await tenant.addUser(["Admin"])).session;
  await stack.http.writeOk(SET_PROFILE, { profileKey: "eu-dsgvo" }, admin);
  await stack.http.writeOk(
    "ai-provider-openai-compat:write:model-profile:create",
    {
      modality: "text",
      model: "local-llama",
      maxOutputTokens: 4000,
      reasoningApi: false,
      streaming: false,
    },
    tenant.admin.session,
  );
  return { tenantId: tenant.id, admin };
}

const profiles = (tenantId: TenantId) =>
  selectMany(
    stack.db,
    entityTableFromRegistry(stack.registry, MODEL_PROFILE_ENTITY_NAME, modelProfileEntity),
    { tenantId },
  );

async function tenantStatus(tenantId: TenantId): Promise<string | undefined> {
  const rows = await selectMany<{ status: string }>(stack.db, tenantTable, { id: tenantId });
  return rows[0]?.status;
}

async function destroyTenant(target: { tenantId: TenantId; admin: SessionUser }): Promise<void> {
  await stack.http.writeOk(TenantLifecycleHandlers.requestDestruction, {}, target.admin);
  // The destruction sweep judges "due" by the injected clock; a decade clears any grace period.
  clock.advance({ hours: 24 * 3650 });

  let status = await tenantStatus(target.tenantId);
  for (
    let i = 0;
    i < 20 && status !== "destroyed" && status !== "destroyFailed" && status !== "destroyHeld";
    i++
  ) {
    await stack.jobRunner?.dispatch(RUN_SWEEP_JOB_QN, {});
    await stack.drainJobs();
    status = await tenantStatus(target.tenantId);
  }
  expect(status).toBe("destroyed");
}

describe("ai-provider-openai-compat tenant destroy: real pipeline", () => {
  test("erases the destroyed tenant's model profiles and leaves the control tenant's", async () => {
    const target = await seedTenantWithProfile("profile-destroy-target");
    const control = await seedTenantWithProfile("profile-destroy-control");

    expect(await profiles(target.tenantId)).toHaveLength(1);

    await destroyTenant(target);

    expect(await profiles(target.tenantId)).toHaveLength(0);
    expect(await profiles(control.tenantId)).toHaveLength(1);
    expect(await tenantStatus(control.tenantId)).toBe("active");
  });
});
