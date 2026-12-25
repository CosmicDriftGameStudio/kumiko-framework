// Beispiele screens: add-golden takes JSON as text from the form, the list and detail queries
// read the same goldens back, delete-golden removes them, and everything stays per tenant.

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
import { buildAppSchema, projectAppSchemaForRoles } from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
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
import { AiPipelineReasons } from "../reasons.ts";

const step = defineAiStep({
  stepKey: "golden-screens:step",
  paramsSchema: z.object({}),
  defaults: { enabled: true, params: {} },
});

const features = composeFeatures(
  [
    createAiPipelineFeature([step]),
    aiFoundationFeature,
    promptStoreFeature,
  ] as unknown as Parameters<typeof composeFeatures>[0],
  { includeBundled: true },
);

let stack: TestStack;
const tenantAdmin = createTestUser({ id: 1, tenantId: testTenantId(1), roles: ["TenantAdmin"] });
const otherTenantAdmin = createTestUser({
  id: 2,
  tenantId: testTenantId(2),
  roles: ["TenantAdmin"],
});
const plainUser = createTestUser({ id: 3, tenantId: testTenantId(1), roles: ["User"] });

type GoldenRow = {
  readonly id: string;
  readonly stepKey: string;
  readonly description: string | null;
  readonly input: unknown;
  readonly expectedOutput: unknown;
};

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
    ai_step_policy_revisions: buildEntityTable(aiStepPolicyRevisionEntity),
    ai_goldens: buildEntityTable(aiGoldenEntity),
    ai_trial_runs: buildEntityTable(aiTrialRunEntity),
    ai_prompt_template_versions: buildEntityTable(promptTemplateVersionEntity),
  });
});

afterAll(async () => stack?.cleanup());

const addGolden = (payload: Record<string, unknown>, user = tenantAdmin) =>
  stack.http.writeOk<{ readonly id: string }>("ai-pipeline:write:add-golden", payload, user);
const addGoldenErr = (payload: Record<string, unknown>, user = tenantAdmin) =>
  stack.http.writeErr("ai-pipeline:write:add-golden", payload, user);
const detail = (id: string, user = tenantAdmin) =>
  stack.http.queryOk<GoldenRow>("ai-pipeline:query:ai-golden:detail", { id }, user);
const listIds = async (user = tenantAdmin) => {
  const list = await stack.http.queryOk<{ readonly rows: readonly GoldenRow[] }>(
    "ai-pipeline:query:ai-golden:list",
    {},
    user,
  );
  return list.rows.map((row) => row.id);
};

describe("ai-pipeline golden screens", () => {
  test("add-golden parses the JSON texts; list and detail show the example", async () => {
    const { id } = await addGolden({
      stepKey: step.stepKey,
      description: "Rechnung",
      inputJson: '{"text":"hello","n":2}',
      expectedOutputJson: '{"label":"invoice"}',
    });
    expect(await listIds()).toContain(id);
    expect(await detail(id)).toMatchObject({
      stepKey: step.stepKey,
      description: "Rechnung",
      input: { text: "hello", n: 2 },
      expectedOutput: { label: "invoice" },
    });
  });

  test("empty text and a JSON null are rejected like invalid JSON", async () => {
    for (const expectedOutputJson of ["", "  ", "null"]) {
      const err = await addGoldenErr({
        stepKey: step.stepKey,
        inputJson: "{}",
        expectedOutputJson,
      });
      expect(err.httpStatus).toBe(422);
      expect(err.details).toMatchObject({ field: "expectedOutputJson" });
    }
  });

  test("invalid JSON is a 422 that names the field", async () => {
    const badInput = await addGoldenErr({
      stepKey: step.stepKey,
      inputJson: "{nope",
      expectedOutputJson: "{}",
    });
    expect(badInput.httpStatus).toBe(422);
    expect(badInput.details).toMatchObject({
      reason: AiPipelineReasons.goldenJsonInvalid,
      field: "inputJson",
    });
    const badExpected = await addGoldenErr({
      stepKey: step.stepKey,
      inputJson: "{}",
      expectedOutputJson: "[1,",
    });
    expect(badExpected.httpStatus).toBe(422);
    expect(badExpected.details).toMatchObject({
      reason: AiPipelineReasons.goldenJsonInvalid,
      field: "expectedOutputJson",
    });
  });

  test("an unknown step is a 422", async () => {
    const err = await addGoldenErr({
      stepKey: "golden-screens:unknown",
      inputJson: "{}",
      expectedOutputJson: "{}",
    });
    expect(err.httpStatus).toBe(422);
  });

  test("delete-golden removes the example from the list", async () => {
    const { id } = await addGolden({
      stepKey: step.stepKey,
      inputJson: "1",
      expectedOutputJson: "2",
    });
    expect(await listIds()).toContain(id);
    await stack.http.writeOk("ai-pipeline:write:delete-golden", { id }, tenantAdmin);
    expect(await listIds()).not.toContain(id);
  });

  test("a plain user may not add an example", async () => {
    const err = await addGoldenErr(
      { stepKey: step.stepKey, inputJson: "{}", expectedOutputJson: "{}" },
      plainUser,
    );
    expect(err.httpStatus).toBe(403);
  });

  test("a tenant does not see another tenant's examples", async () => {
    const { id } = await addGolden({
      stepKey: step.stepKey,
      inputJson: '"tenant A"',
      expectedOutputJson: '"x"',
    });
    expect(await listIds(tenantAdmin)).toContain(id);
    expect(await listIds(otherTenantAdmin)).not.toContain(id);
  });
});

const systemAdmin = createTestUser({ id: 4, tenantId: testTenantId(1), roles: ["SystemAdmin"] });

function goldenDetailActionIds(roles: readonly string[]): readonly string[] {
  const schema = projectAppSchemaForRoles(buildAppSchema(stack.registry), roles);
  const screen = schema.features
    .find((feature) => feature.featureName === "ai-pipeline")
    ?.screens.find((candidate) => candidate.id === "golden-detail");
  if (screen?.type !== "projectionDetail") throw new Error("golden-detail is not in the schema");
  return (screen.actions ?? []).map((action) => action.id);
}

describe("ai-pipeline golden form for a TenantAdmin without the KI-Probelauf", () => {
  test("the step choice of the Beispiele form loads", async () => {
    const goldenForm = createAiPipelineFeature([step]).screens["golden-form"];
    const optionsQuery = JSON.stringify(goldenForm).match(/"optionsQuery":"([^"]+)"/)?.[1] ?? "";

    const options = await stack.http.queryOk<{
      readonly rows: readonly { readonly value: string }[];
    }>(optionsQuery, {}, tenantAdmin);
    expect(options.rows.map((row) => row.value)).toEqual([step.stepKey]);
  });

  test("the golden detail offers no link into the KI-Probelauf, which has its own access rule", () => {
    expect(goldenDetailActionIds(tenantAdmin.roles)).toEqual(["delete"]);
    expect(goldenDetailActionIds(systemAdmin.roles)).toEqual(["delete"]);
  });
});
