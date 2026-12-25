// `createAiPipelineFeature(steps, { costs })` against the real stack: with "hidden" the dry-run
// answer and the trial runs carry no cost figure and their screens no cost column; by default
// they carry it.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { type AiCallsCosts, aiFoundationFeature } from "@cosmicdrift/kumiko-ai-foundation";
import {
  configValuesTable,
  createConfigAccessorFactory,
  createConfigResolver,
} from "@cosmicdrift/kumiko-bundled-features/config";
import { tenantSecretsTable } from "@cosmicdrift/kumiko-bundled-features/secrets";
import { tenantMembershipsTable, tenantTable } from "@cosmicdrift/kumiko-bundled-features/tenant";
import { userTable } from "@cosmicdrift/kumiko-bundled-features/user";
import { setupAppTestStack } from "@cosmicdrift/kumiko-dev-server/testing";
import { buildEntityTable } from "@cosmicdrift/kumiko-framework/db";
import type { FeatureDefinition } from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser } from "@cosmicdrift/kumiko-framework/seeding";
import { promptStoreFeature, promptTemplateVersionEntity } from "@cosmicdrift/kumiko-prompt-store";
import { composeFeatures } from "@cosmicdrift/kumiko-server-runtime/compose-features";
import { type TestStack, unsafePushTables } from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import {
  aiGoldenEntity,
  aiStepPolicyRevisionEntity,
  aiTrialRunEntity,
  createAiPipelineFeature,
  defineAiStep,
} from "../index.ts";

const PRICED_MODEL = "claude-sonnet-4-6";
// 1M in + 1M out on claude-sonnet-4-6 is $3 + $15.
const PRICED_COST_USD = 18;

const pricedStep = defineAiStep({
  stepKey: "costs:priced",
  exactOutput: false,
  paramsSchema: z.object({}),
  defaults: { enabled: true, params: {} },
  promptKey: "costs:priced",
  promptFallbackSettings: {},
  dryRun: async () => ({
    output: {},
    usage: { inputTokens: 1_000_000, outputTokens: 1_000_000 },
    respondedModel: PRICED_MODEL,
  }),
});

const tenantAdmin = createTestUser({ roles: ["TenantAdmin"] });

type Setup = { readonly stack: TestStack; readonly pipeline: FeatureDefinition };

async function startStack(costs: AiCallsCosts | undefined): Promise<Setup> {
  const pipeline: FeatureDefinition = createAiPipelineFeature([pricedStep], {
    dryRunAccess: { roles: ["TenantAdmin", "SystemAdmin"] },
    ...(costs !== undefined && { costs }),
  });
  const features = composeFeatures([pipeline, aiFoundationFeature, promptStoreFeature], {
    includeBundled: true,
  });
  const stack = await setupAppTestStack(features, {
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
    ai_step_policy_revisions: buildEntityTable(aiStepPolicyRevisionEntity),
    ai_goldens: buildEntityTable(aiGoldenEntity),
    ai_trial_runs: buildEntityTable(aiTrialRunEntity),
    ai_prompt_template_versions: buildEntityTable(promptTemplateVersionEntity),
  });
  return { stack, pipeline };
}

type Measured = {
  readonly dryRun: Record<string, unknown>;
  readonly trialRun: Record<string, unknown>;
  readonly trialRunListRow: Record<string, unknown>;
};

async function measure(stack: TestStack): Promise<Measured> {
  const golden = await stack.http.writeOk<{ readonly id: string }>(
    "ai-pipeline:write:create-golden",
    { stepKey: pricedStep.stepKey, input: "hello", expectedOutput: {} },
    tenantAdmin,
  );
  const dryRun = await stack.http.queryOk<Record<string, unknown>>(
    "ai-pipeline:query:dry-run",
    { goldenId: golden.id },
    tenantAdmin,
  );
  const started = await stack.http.writeOk<{ readonly id: string }>(
    "ai-pipeline:write:start-dry-run",
    { stepKey: pricedStep.stepKey, goldenId: golden.id, variant: "live" },
    tenantAdmin,
  );
  const trialRun = await stack.http.queryOk<Record<string, unknown>>(
    "ai-pipeline:query:ai-trial-run:detail",
    { id: started.id },
    tenantAdmin,
  );
  const trialRunList = await stack.http.queryOk<{
    readonly rows: readonly (Record<string, unknown> & { readonly id: string })[];
  }>("ai-pipeline:query:ai-trial-run:list", {}, tenantAdmin);
  const trialRunListRow = trialRunList.rows.find((row) => row.id === started.id);
  if (trialRunListRow === undefined) throw new Error("trial run not listed");

  return { dryRun, trialRun, trialRunListRow };
}

const allScreenText = (setup: Setup): string => JSON.stringify(setup.pipeline.screens);

describe("ai-pipeline costs option", () => {
  let shown: Setup;
  let hidden: Setup;

  beforeAll(async () => {
    shown = await startStack(undefined);
    hidden = await startStack("hidden");
  });

  afterAll(async () => {
    await shown?.stack.cleanup();
    await hidden?.stack.cleanup();
  });

  test("default: dry-run and trial run carry the cost", async () => {
    const measured = await measure(shown.stack);
    expect(measured.dryRun["cost"]).toMatchObject({ totalCost: PRICED_COST_USD });
    expect(measured.trialRun["costUsd"]).toBe(PRICED_COST_USD);
    expect(measured.trialRunListRow["costUsd"]).toBe(PRICED_COST_USD);
    expect(allScreenText(shown)).toContain("costUsd");
  });

  test("hidden: no cost key anywhere, tokens stay, no screen mentions costUsd", async () => {
    const measured = await measure(hidden.stack);
    expect(measured.dryRun).not.toHaveProperty("cost");
    expect(measured.dryRun["usage"]).toBeDefined();
    expect(measured.trialRun).not.toHaveProperty("costUsd");
    expect(measured.trialRunListRow).not.toHaveProperty("costUsd");
    expect(measured.trialRun["tokens"]).toBe(2_000_000);
    expect(allScreenText(hidden)).not.toContain("costUsd");
  });
});
