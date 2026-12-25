// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
// Step-policy revisions written before provider/model moved to the prompt
// carry providerId/model in the event payload. The event log is immutable,
// so a projection rebuild must replay them: legacy fields are ignored, the
// rest lands in the row and resolveStepPolicy serves it.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { aiFoundationFeature } from "@cosmicdrift/kumiko-ai-foundation";
import {
  configValuesTable,
  createConfigAccessorFactory,
  createConfigResolver,
} from "@cosmicdrift/kumiko-bundled-features/config";
import { tenantSecretsTable } from "@cosmicdrift/kumiko-bundled-features/secrets";
import { tenantMembershipsTable, tenantTable } from "@cosmicdrift/kumiko-bundled-features/tenant";
import { userTable } from "@cosmicdrift/kumiko-bundled-features/user";
import { setupAppTestStack } from "@cosmicdrift/kumiko-dev-server/testing";
import {
  buildEntityTable,
  type DbConnection,
  type DbTx,
  selectMany,
} from "@cosmicdrift/kumiko-framework/db";
import { append } from "@cosmicdrift/kumiko-framework/event-store";
import { rebuildProjection } from "@cosmicdrift/kumiko-framework/pipeline";
import { createTestUser } from "@cosmicdrift/kumiko-framework/seeding";
import { promptStoreFeature, promptTemplateVersionEntity } from "@cosmicdrift/kumiko-prompt-store";
import { composeFeatures } from "@cosmicdrift/kumiko-server-runtime/compose-features";
import { createTenantDb } from "@cosmicdrift/kumiko-testing/helpers";
import { type TestStack, unsafePushTables } from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import {
  aiGoldenEntity,
  aiStepPolicyRevisionEntity,
  createAiPipelineFeature,
  defineAiStep,
  type PolicyRevisionListEntry,
  resolveStepPolicy,
  stepPolicyRevisionAggregateId,
} from "../index.ts";

const ENTITY_NAME = "ai-step-policy-revision";
const POLICY_PROJECTION = "ai-pipeline:projection:ai-step-policy-revision-entity";

// Unique per run: the event store persists across runs and the aggregate id
// is derived from (tenant, stepKey, revision).
const legacyStep = defineAiStep({
  stepKey: `legacy:replay:${randomUUID()}`,
  paramsSchema: z.object({ temperature: z.number().min(0).max(1), retries: z.number().int() }),
  defaults: { enabled: true, params: { temperature: 0.2, retries: 1 } },
});

const features = composeFeatures(
  [
    createAiPipelineFeature([legacyStep]),
    aiFoundationFeature,
    promptStoreFeature,
  ] as unknown as Parameters<typeof composeFeatures>[0],
  { includeBundled: true },
);

let stack: TestStack;
const tenantAdmin = createTestUser({ roles: ["TenantAdmin"] });
const policyTable = buildEntityTable(aiStepPolicyRevisionEntity);

beforeAll(async () => {
  stack = await setupAppTestStack(features, {
    includeBundled: false,
    extraContext: ({ registry }) => {
      const resolver = createConfigResolver();
      return {
        configResolver: resolver,
        configAccessorFactory: createConfigAccessorFactory(registry, resolver),
      };
    },
  });
  await unsafePushTables(stack.db, {
    config_values: configValuesTable,
    users: userTable,
    tenants: tenantTable,
    tenant_memberships: tenantMembershipsTable,
    tenant_secrets: tenantSecretsTable,
    ai_step_policy_revisions: policyTable,
    ai_goldens: buildEntityTable(aiGoldenEntity),
    ai_prompt_template_versions: buildEntityTable(promptTemplateVersionEntity),
  });
});

afterAll(async () => stack?.cleanup());

async function appendLegacyRevision(
  revision: number,
  payload: Record<string, unknown>,
): Promise<void> {
  const id = stepPolicyRevisionAggregateId(tenantAdmin.tenantId, legacyStep.stepKey, revision);
  await (stack.db as DbConnection).begin(async (tx: DbTx) => {
    await append(tx, {
      aggregateId: id,
      aggregateType: ENTITY_NAME,
      tenantId: tenantAdmin.tenantId,
      expectedVersion: 0,
      type: `${ENTITY_NAME}.created`,
      payload: { id, stepKey: legacyStep.stepKey, revision, ...payload },
      metadata: { userId: tenantAdmin.id },
    });
  });
}

describe("ai-pipeline — replaying step-policy events that still carry providerId/model", () => {
  test("a rebuild succeeds, ignores the legacy fields and serves the stored policy", async () => {
    await appendLegacyRevision(1, {
      status: "active",
      enabled: true,
      providerId: "anthropic",
      model: "claude-legacy",
      params: { temperature: 0.4, retries: 2 },
    });
    await appendLegacyRevision(2, {
      status: "active",
      enabled: false,
      providerId: "ghost-provider",
      model: "model-nobody-knows",
      params: { temperature: 0.9, retries: 3 },
      note: "legacy revision",
    });

    const result = await rebuildProjection(POLICY_PROJECTION, {
      db: stack.db,
      registry: stack.registry,
    });
    expect(result.eventsSkipped).toBe(0);

    const rows = await selectMany<Record<string, unknown>>(
      stack.db,
      policyTable,
      { stepKey: legacyStep.stepKey },
      { orderBy: { col: "revision", direction: "asc" } },
    );
    expect(rows.map((r) => [r["revision"], r["enabled"], r["params"]])).toEqual([
      [1, true, { temperature: 0.4, retries: 2 }],
      [2, false, { temperature: 0.9, retries: 3 }],
    ]);
    for (const row of rows) {
      expect(row).not.toHaveProperty("providerId");
      expect(row).not.toHaveProperty("model");
    }

    const policy = await resolveStepPolicy(
      {
        db: createTenantDb({
          db: stack.db,
          tenantId: tenantAdmin.tenantId,
          mode: "system",
          reason: "test reads step policies outside a dispatch",
        }),
        registry: stack.registry,
      },
      tenantAdmin.tenantId,
      legacyStep,
    );
    expect(policy).toEqual({ enabled: false, params: { temperature: 0.9, retries: 3 } });

    const { items, activeRevision } = await stack.http.queryOk<{
      readonly items: readonly PolicyRevisionListEntry[];
      readonly activeRevision: number | null;
    }>("ai-pipeline:query:revisions", { stepKey: legacyStep.stepKey }, tenantAdmin);
    expect(activeRevision).toBe(2);
    expect(items.map((i) => i.revision)).toEqual([2, 1]);
    for (const item of items) {
      expect(item).not.toHaveProperty("providerId");
      expect(item).not.toHaveProperty("model");
    }
  });
});
