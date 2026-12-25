// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
// Tenant destroy through the REAL tenant-lifecycle pipeline: the target tenant's saved trial runs,
// goldens and step policy revisions are gone, the control tenant's stay.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import {
  aiFoundationTenantDataFeature,
  createAiFoundationFeature,
  type LLMProvider,
  singleModelPlugin,
} from "@cosmicdrift/kumiko-ai-foundation";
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
import { createTenantFeature, tenantTable } from "@cosmicdrift/kumiko-bundled-features/tenant";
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
import { createTestUser } from "@cosmicdrift/kumiko-framework/seeding";
import { getTemporal } from "@cosmicdrift/kumiko-framework/time";
import { promptStoreFeature } from "@cosmicdrift/kumiko-prompt-store";
import { createManualClock } from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import {
  aiGoldenEntity,
  aiStepPolicyRevisionEntity,
  aiTrialRunEntity,
  createAiPipelineFeature,
  defineAiStep,
} from "../index.ts";
import { aiPipelineTenantDataFeature } from "../tenant-data-feature.ts";

const provider: LLMProvider = {
  id: "alpha",
  displayName: "alpha",
  capabilities: {
    efforts: [],
    maxOutputTokens: 64_000,
    maxNonStreamingOutputTokens: 64_000,
    inputMimeTypes: [],
    toolUse: false,
    forcedToolChoice: false,
    streaming: false,
  },
  chat: async () => ({
    text: "",
    toolCalls: [],
    usage: { inputTokens: 1, outputTokens: 1 },
    stopReason: "end_turn",
  }),
};

const providerFeature = defineFeature("test-destroy-llm-alpha", (r) => {
  r.requires({ features: ["ai-foundation"] });
  r.applyExtension({ name: "llmProvider", entity: "alpha", ...singleModelPlugin(provider) });
});

const step = defineAiStep({
  stepKey: "destroy:step",
  exactOutput: true,
  paramsSchema: z.object({}),
  defaults: { enabled: true, params: {} },
  promptKey: "tenant-destroy:step",
  usedIn: "Tickets › Ticket bearbeiten",
  promptFallbackSettings: { providerId: "alpha" },
  dryRun: async () => ({ output: { ok: true }, usage: { inputTokens: 1, outputTokens: 1 } }),
});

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
      createTenantLifecycleFeature(),
      createAiFoundationFeature(),
      aiFoundationTenantDataFeature,
      promptStoreFeature,
      createAiPipelineFeature([step]),
      aiPipelineTenantDataFeature,
      providerFeature,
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

async function seedTenantWithTrialRun(name: string): Promise<{
  tenantId: TenantId;
  admin: SessionUser;
}> {
  const tenant = await seedTenant(stack, { persist: true, name });
  const admin = (await tenant.addUser(["Admin"])).session;
  await stack.http.writeOk(SET_PROFILE, { profileKey: "eu-dsgvo" }, admin);
  const systemAdmin = createTestUser({ id: 9001, tenantId: tenant.id, roles: ["SystemAdmin"] });
  await stack.http.writeOk(
    "ai-pipeline:write:set-policy",
    { stepKey: step.stepKey, enabled: true, params: {} },
    tenant.admin.session,
  );
  const golden = await stack.http.writeOk<{ id: string }>(
    "ai-pipeline:write:create-golden",
    { stepKey: step.stepKey, input: "hello", expectedOutput: { ok: true } },
    tenant.admin.session,
  );
  await stack.http.writeOk(
    "ai-pipeline:write:start-dry-run",
    { stepKey: step.stepKey, goldenId: golden.id },
    systemAdmin,
  );
  return { tenantId: tenant.id, admin };
}

const rowsOf = (
  tenantId: TenantId,
  entityName: string,
  entity: Parameters<typeof entityTableFromRegistry>[2],
) =>
  selectMany(stack.db, entityTableFromRegistry(stack.registry, entityName, entity), { tenantId });

const trialRuns = (tenantId: TenantId) => rowsOf(tenantId, "ai-trial-run", aiTrialRunEntity);
const goldens = (tenantId: TenantId) => rowsOf(tenantId, "ai-golden", aiGoldenEntity);
const revisions = (tenantId: TenantId) =>
  rowsOf(tenantId, "ai-step-policy-revision", aiStepPolicyRevisionEntity);

async function tenantStatus(tenantId: TenantId): Promise<string | undefined> {
  const rows = await selectMany<{ status: string }>(stack.db, tenantTable, { id: tenantId });
  return rows[0]?.status;
}

async function requestDueDestruction(target: {
  tenantId: TenantId;
  admin: SessionUser;
}): Promise<void> {
  await stack.http.writeOk(TenantLifecycleHandlers.requestDestruction, {}, target.admin);
  // The destruction sweep judges "due" by the injected clock; a decade clears any grace period.
  clock.advance({ hours: 24 * 3650 });
}

async function destroyTenant(target: { tenantId: TenantId; admin: SessionUser }): Promise<void> {
  await requestDueDestruction(target);

  let status = await tenantStatus(target.tenantId);
  for (let i = 0; i < 20 && status !== "destroyed" && status !== "destroyFailed"; i++) {
    await stack.jobRunner?.dispatch(RUN_SWEEP_JOB_QN, {});
    await stack.drainJobs();
    status = await tenantStatus(target.tenantId);
  }
  expect(status).toBe("destroyed");
}

describe("ai-pipeline tenant destroy: real pipeline", () => {
  test("erases the target tenant's trial runs, goldens and policy revisions, leaves the control tenant's untouched", async () => {
    const target = await seedTenantWithTrialRun("pipeline-destroy-target");
    const control = await seedTenantWithTrialRun("pipeline-destroy-control");

    expect(await trialRuns(target.tenantId)).toHaveLength(1);
    expect(await goldens(target.tenantId)).toHaveLength(1);
    expect(await revisions(target.tenantId)).toHaveLength(1);

    await destroyTenant(target);

    expect(await trialRuns(target.tenantId)).toHaveLength(0);
    expect(await goldens(target.tenantId)).toHaveLength(0);
    expect(await revisions(target.tenantId)).toHaveLength(0);

    expect(await trialRuns(control.tenantId)).toHaveLength(1);
    expect(await goldens(control.tenantId)).toHaveLength(1);
    expect(await revisions(control.tenantId)).toHaveLength(1);
    expect(await tenantStatus(control.tenantId)).toBe("active");
  });
});
