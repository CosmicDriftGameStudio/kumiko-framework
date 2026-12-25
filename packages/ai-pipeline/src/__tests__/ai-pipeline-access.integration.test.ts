// `createAiPipelineFeature(steps, { access })` against the real stack: the given rule admits its
// role to the policy write and read paths and the default admin roles no longer get in. The AI trial run
// stays SystemAdmin without `dryRunAccess`.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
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
import { buildEntityTable } from "@cosmicdrift/kumiko-framework/db";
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
  type StepPolicyListEntry,
} from "../index.ts";

const step = defineAiStep({
  stepKey: "access:gate",
  paramsSchema: z.object({}),
  defaults: { enabled: true, params: {} },
});

let dryRunCalls = 0;
const dryRunStep = defineAiStep({
  stepKey: "access:dry-run",
  paramsSchema: z.object({}),
  defaults: { enabled: true, params: {} },
  dryRun: async () => {
    dryRunCalls++;
    return { output: "ok" };
  },
});

const operator = createTestUser({ id: 11, roles: ["AiOperator"] });
const tenantAdmin = createTestUser({ id: 12, roles: ["TenantAdmin"] });
const systemAdmin = createTestUser({ id: 13, tenantId: operator.tenantId, roles: ["SystemAdmin"] });

let stack: TestStack;

beforeAll(async () => {
  const pipeline = createAiPipelineFeature([step, dryRunStep], {
    access: { roles: ["AiOperator"] },
  });
  const features = composeFeatures([pipeline, aiFoundationFeature, promptStoreFeature], {
    includeBundled: true,
  });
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
    ai_step_policy_revisions: buildEntityTable(aiStepPolicyRevisionEntity),
    ai_goldens: buildEntityTable(aiGoldenEntity),
    ai_trial_runs: buildEntityTable(aiTrialRunEntity),
    ai_prompt_template_versions: buildEntityTable(promptTemplateVersionEntity),
  });
});

afterAll(async () => {
  await stack.cleanup();
});

describe("ai-pipeline with a custom access rule", () => {
  test("the configured role saves a policy and reads it back", async () => {
    await stack.http.writeOk(
      "ai-pipeline:write:set-policy",
      { stepKey: step.stepKey, enabled: false },
      operator,
    );
    const { steps } = await stack.http.queryOk<{ readonly steps: StepPolicyListEntry[] }>(
      "ai-pipeline:query:policies",
      {},
      operator,
    );
    expect(steps.find((entry) => entry.stepKey === step.stepKey)?.policy.enabled).toBe(false);
  });

  test("TenantAdmin is denied on write and read once the rule names other roles", async () => {
    const writeErr = await stack.http.writeErr(
      "ai-pipeline:write:set-policy",
      { stepKey: step.stepKey, enabled: true },
      tenantAdmin,
    );
    expect(writeErr.httpStatus).toBe(403);
    const readErr = await stack.http.queryErr("ai-pipeline:query:policies", {}, tenantAdmin);
    expect(readErr.httpStatus).toBe(403);
  });
});

describe("ai-pipeline KI-Probelauf access", () => {
  let goldenId: string;

  beforeAll(async () => {
    const created = await stack.http.writeOk<{ readonly id: string }>(
      "ai-pipeline:write:create-golden",
      { stepKey: dryRunStep.stepKey, input: "x", expectedOutput: "ok" },
      operator,
    );
    goldenId = created.id;
  });

  test("the feature access role and TenantAdmin are denied dry-run, start-dry-run and the trial-run list, and no runner runs", async () => {
    const callsBefore = dryRunCalls;
    for (const user of [operator, tenantAdmin]) {
      const errors = [
        await stack.http.queryErr("ai-pipeline:query:dry-run", { goldenId }, user),
        await stack.http.writeErr(
          "ai-pipeline:write:start-dry-run",
          { stepKey: dryRunStep.stepKey, goldenId, variant: "live" },
          user,
        ),
        await stack.http.queryErr("ai-pipeline:query:ai-trial-run:list", {}, user),
      ];
      for (const error of errors) expect(error.httpStatus).toBe(403);
    }
    expect(dryRunCalls).toBe(callsBefore);
  });

  test("a SystemAdmin runs the dry-run", async () => {
    const callsBefore = dryRunCalls;
    const result = await stack.http.queryOk("ai-pipeline:query:dry-run", { goldenId }, systemAdmin);
    expect(result).toMatchObject({ output: "ok", matches: true });
    expect(dryRunCalls).toBe(callsBefore + 1);
  });

  test("a SystemAdmin outside the feature access rule picks the example in the KI-Probelauf form", async () => {
    const options = await stack.http.queryOk<{
      readonly rows: readonly { readonly value: string }[];
    }>("ai-pipeline:query:trial-example-options", { stepKey: dryRunStep.stepKey }, systemAdmin);
    expect(options.rows.map((row) => row.value)).toEqual([goldenId]);
  });
});
