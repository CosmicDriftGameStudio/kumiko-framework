// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
// ai-pipeline full-stack integration: set/draft/activate/rollback a step
// policy via real HTTP write → read it back through resolveStepPolicy (real
// Postgres + Redis, real dispatcher). Also covers goldens + dry-run.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import {
  aiFoundationFeature,
  type LLMProvider,
  type LLMProviderPlugin,
  type ModelSettings,
  resolveProviderForModelSettings,
  singleModelPlugin,
} from "@cosmicdrift/kumiko-ai-foundation";
import {
  configValuesTable,
  createConfigAccessorFactory,
  createConfigResolver,
} from "@cosmicdrift/kumiko-bundled-features/config";
import { tenantSecretsTable } from "@cosmicdrift/kumiko-bundled-features/secrets";
import { tenantMembershipsTable, tenantTable } from "@cosmicdrift/kumiko-bundled-features/tenant";
import { userTable } from "@cosmicdrift/kumiko-bundled-features/user";
import { setupAppTestStack } from "@cosmicdrift/kumiko-dev-server/testing";
import { buildEntityTable, selectMany } from "@cosmicdrift/kumiko-framework/db";
import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser } from "@cosmicdrift/kumiko-framework/seeding";
import {
  promptStoreFeature,
  promptTemplateVersionEntity,
  resolveActivePromptWithRevision,
} from "@cosmicdrift/kumiko-prompt-store";
import { composeFeatures } from "@cosmicdrift/kumiko-server-runtime/compose-features";
import { clearTables, createTenantDb } from "@cosmicdrift/kumiko-testing/helpers";
import { type TestStack, unsafePushTables } from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import { TRIAL_PROMPT_OVERRIDE_MAX_CHARS } from "../entity.ts";
import {
  type AiStepSpec,
  aiGoldenEntity,
  aiStepPolicyRevisionEntity,
  createAiPipelineFeature,
  defineAiStep,
  GoldenHandlers,
  GoldenQueries,
  type GoldensQueryResult,
  type PolicyRevisionListEntry,
  resolvePromptKey,
  resolveStepPolicy,
  type StepPolicyListEntry,
} from "../index.ts";

// Two llm-provider plugins so the write path has a real catalog to validate
// against: "alpha" declares no models (open set), "beta" a closed one.
const BETA_MODELS = ["beta-mini", "beta-max"] as const;
const echoProvider = (
  id: string,
  respondedModel?: string,
  usage: { readonly inputTokens: number; readonly outputTokens: number } = {
    inputTokens: 0,
    outputTokens: 0,
  },
): LLMProvider => ({
  id,
  displayName: id,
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
    usage,
    stopReason: "end_turn",
    ...(respondedModel !== undefined && { respondedModel }),
  }),
});

const providerFeature = (
  id: string,
  models?: readonly string[],
  respondedModel?: string,
  usage?: { readonly inputTokens: number; readonly outputTokens: number },
) =>
  defineFeature(`test-llm-${id}`, (r) => {
    r.requires({ features: ["ai-foundation"] });
    const provider = echoProvider(id, respondedModel, usage);
    const plugin: LLMProviderPlugin =
      models === undefined
        ? singleModelPlugin(provider)
        : {
            build: async () => provider,
            capabilitiesFor: async (_ctx, _tenantId, model) =>
              models.includes(model) ? provider.capabilities : undefined,
            modelsFor: async () => [...models],
            defaultModel: models[0] ?? id,
          };
    r.applyExtension({ name: "llmProvider", entity: id, ...plugin });
  });

// Test-only probe: drives resolveProviderForModelSettings through a real handler ctx
// (query, write, config, … all present) rather than a hand-assembled
// partial — resolveProviderForModelSettings's HandlerContext parameter is the same
// full context every production handler gets, so a partial stub would
// typecheck-fail and mask what the editor UI's write actually changes.
const providerProbeFeature = (steps: readonly AiStepSpec[]) =>
  defineFeature("test-provider-probe", (r) => {
    r.requires({ features: ["ai-pipeline"] });
    r.requires({ features: ["ai-foundation"] });
    r.requires({ features: ["prompt-store"] });
    r.queryHandler({
      name: "provider-for-step",
      schema: z.object({ stepKey: z.string() }),
      access: { roles: ["TenantAdmin", "SystemAdmin"] },
      handler: async (event, ctx) => {
        const spec = steps.find((s) => s.stepKey === event.payload.stepKey);
        if (!spec) throw new Error(`no step "${event.payload.stepKey}"`);
        if (spec.promptKey === undefined)
          throw new Error(`step "${spec.stepKey}" has no promptKey`);
        const { modelSettings } = await resolveActivePromptWithRevision(
          ctx,
          ctx.user.tenantId,
          resolvePromptKey(spec.promptKey, { locale: ctx.locale }),
          {
            fallback: "",
            ...(spec.promptFallbackSettings !== undefined && {
              fallbackSettings: spec.promptFallbackSettings,
            }),
          },
        );
        const provider = await resolveProviderForModelSettings(
          ctx,
          ctx.user.tenantId,
          modelSettings,
          "test-provider-probe:query:provider-for-step",
        );
        return { id: provider.id };
      },
    });
  });

// Each test writes to its OWN stepKey: beforeEach clears the projection but the
// event store persists, so reusing a key would hit the same deterministic
// aggregate stream on the next create → version_conflict (same reason
// prompt-store's tests use unique prompt keys).
// Prompt keys carry a per-run suffix for the same reason: prompt revisions
// persist in the event store across runs.
const RUN_ID = randomUUID().slice(0, 8);
const promptKeyFor = (stepKey: string) => `ai-pipeline-test:${RUN_ID}:${stepKey}`;

const stepSpec = (stepKey: string, providerId = "alpha"): AiStepSpec =>
  defineAiStep({
    stepKey,
    paramsSchema: z.object({ temperature: z.number().min(0).max(1), retries: z.number().int() }),
    defaults: {
      enabled: true,
      params: { temperature: 0.2, retries: 1 },
    },
    promptKey: promptKeyFor(stepKey),
    promptFallbackSettings: { providerId },
  });

// A dry-run-capable step: real resolveProviderForModelSettings + a real (echo)
// provider call through HandlerContext, no domain persist anywhere — proves
// the dry-run mechanism fires end-to-end, not just that it typechecks.
const dryRunStepSpec = (stepKey: string, providerId = "alpha"): AiStepSpec =>
  defineAiStep({
    stepKey,
    paramsSchema: z.object({}),
    defaults: { enabled: true, params: {} },
    promptKey: promptKeyFor(stepKey),
    promptFallbackSettings: { providerId },
    dryRun: async (ctx, tenantId, input, _policy, modelSettings, promptOverride) => {
      const provider = await resolveProviderForModelSettings(
        ctx,
        tenantId,
        modelSettings,
        "test:dry-run",
      );
      const response = await provider.chat({
        cacheable: [],
        messages: [{ role: "user", content: promptOverride ?? String(input) }],
      });
      return {
        output: {
          text: response.text,
          providerId: provider.id,
          modelSettings,
          promptUsed: promptOverride ?? null,
        },
        usage: response.usage,
        ...(response.respondedModel !== undefined && { respondedModel: response.respondedModel }),
      };
    },
  });

// Stands in for an app update that narrows a step's paramsSchema after revisions were stored.
let narrowableTemperatureMax = 1;

const steps = {
  narrowed: defineAiStep({
    stepKey: "dd:narrowed",
    paramsSchema: z.object({
      temperature: z.number().refine((value) => value <= narrowableTemperatureMax),
    }),
    defaults: { enabled: true, params: { temperature: 0.2 } },
  }),
  untouched: stepSpec("dd:untouched"),
  override: stepSpec("dd:override"),
  legacyFields: stepSpec("dd:legacy-fields"),
  twice: stepSpec("dd:twice"),
  clear: stepSpec("dd:clear"),
  badParams: stepSpec("dd:bad-params"),
  gate: stepSpec("dd:gate"),
  queryOverride: stepSpec("dd:query-override"),
  providerSwitch: stepSpec("dd:provider-switch", "alpha"),
  partialUpdate: stepSpec("dd:partial-update"),
  unknownParams: stepSpec("dd:unknown-params"),
  draftGate: stepSpec("dd:draft-gate"),
  rollbackFlow: stepSpec("dd:rollback-flow"),
  draftInvisible: stepSpec("dd:draft-invisible"),
  dryRunOk: dryRunStepSpec("dd:dry-run-ok"),
  dryRunDiff: dryRunStepSpec("dd:dry-run-diff"),
  dryRunOverride: dryRunStepSpec("dd:dry-run-override"),
  dryRunPersist: dryRunStepSpec("dd:dry-run-persist"),
  dryRunPromptSettings: dryRunStepSpec("dd:dry-run-prompt-settings"),
  dryRunBadSettings: dryRunStepSpec("dd:dry-run-bad-settings"),
  // "gamma" pins no model in its policy either — the provider is scripted
  // to respond with one, proving cost resolution prices on that, not $0/null.
  dryRunPriced: dryRunStepSpec("dd:dry-run-priced", "gamma"),
  dryRunUndefinedField: defineAiStep({
    stepKey: "dd:dry-run-undefined-field",
    paramsSchema: z.object({}),
    defaults: { enabled: true, params: {} },
    // Runner output carries an `undefined` key that a jsonb golden never has.
    dryRun: async () => ({ output: { text: "x", note: undefined } }),
  }),
  noDryRun: stepSpec("dd:no-dry-run"),
  freeFormParams: defineAiStep({
    stepKey: "dd:free-form-params",
    paramsSchema: z.record(z.string(), z.unknown()),
    defaults: { enabled: true, params: {} },
    promptKey: promptKeyFor("dd:free-form-params"),
    promptFallbackSettings: { providerId: "alpha" },
  }),
};

const features = composeFeatures(
  [
    createAiPipelineFeature(Object.values(steps), {
      dryRunAccess: { roles: ["TenantAdmin", "SystemAdmin"] },
    }),
    aiFoundationFeature,
    promptStoreFeature,
    providerFeature("alpha"),
    providerFeature("beta", BETA_MODELS),
    providerFeature("gamma", ["claude-haiku-4-5", "claude-sonnet-4-6"], "claude-sonnet-4-6", {
      inputTokens: 1_000_000,
      outputTokens: 1_000_000,
    }),
    providerProbeFeature(Object.values(steps)),
  ] as unknown as Parameters<typeof composeFeatures>[0],
  { includeBundled: true },
);

let stack: TestStack;
const tenantAdmin = createTestUser({ roles: ["TenantAdmin"] });
const policyTable = buildEntityTable(aiStepPolicyRevisionEntity);
const goldenTable = buildEntityTable(aiGoldenEntity);

function readCtx() {
  return {
    db: createTenantDb({
      db: stack.db,
      tenantId: tenantAdmin.tenantId,
      mode: "system",
      reason: "test reads step policies and goldens outside a dispatch",
    }),
    registry: stack.registry,
  };
}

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
    ai_goldens: goldenTable,
    ai_prompt_template_versions: buildEntityTable(promptTemplateVersionEntity),
  });
});

afterAll(async () => stack?.cleanup());

beforeEach(async () => {
  await clearTables(stack.db, [policyTable, goldenTable]);
});

describe("ai-pipeline — resolve", () => {
  test("no stored policy → the author defaults", async () => {
    const policy = await resolveStepPolicy(readCtx(), tenantAdmin.tenantId, steps.untouched);
    expect(policy).toEqual({
      enabled: true,
      params: { temperature: 0.2, retries: 1 },
    });
  });

  test("set-policy overrides the defaults; unset params keep theirs", async () => {
    await stack.http.writeOk(
      "ai-pipeline:write:set-policy",
      {
        stepKey: steps.override.stepKey,
        enabled: false,
        params: { temperature: 0.9 },
      },
      tenantAdmin,
    );

    const policy = await resolveStepPolicy(readCtx(), tenantAdmin.tenantId, steps.override);
    expect(policy).toEqual({
      enabled: false,
      // temperature overridden, retries merged from the author defaults
      params: { temperature: 0.9, retries: 1 },
    });
  });

  test("providerId/model in a set-policy payload are ignored, not persisted or validated", async () => {
    await stack.http.writeOk(
      "ai-pipeline:write:set-policy",
      {
        stepKey: steps.legacyFields.stepKey,
        enabled: true,
        providerId: "ghost",
        model: "no-such-model",
      },
      tenantAdmin,
    );
    const policy = await resolveStepPolicy(readCtx(), tenantAdmin.tenantId, steps.legacyFields);
    expect(policy).toEqual({ enabled: true, params: { temperature: 0.2, retries: 1 } });
    const rows = await selectMany<Record<string, unknown>>(
      stack.db,
      policyTable,
      { stepKey: steps.legacyFields.stepKey },
      {},
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).not.toHaveProperty("providerId");
    expect(rows[0]).not.toHaveProperty("model");
  });
});

describe("ai-pipeline — write path", () => {
  test("a second set-policy appends a new active revision; resolveStepPolicy reflects the latest", async () => {
    for (const temperature of [0.4, 0.6]) {
      await stack.http.writeOk(
        "ai-pipeline:write:set-policy",
        { stepKey: steps.twice.stepKey, enabled: true, params: { temperature } },
        tenantAdmin,
      );
    }

    // append-only: both writes persisted as separate revisions, never an
    // in-place update — the newest ("active") one wins at read time.
    const rows = await selectMany(stack.db, policyTable, { stepKey: steps.twice.stepKey }, {});
    expect(rows).toHaveLength(2);
    const policy = await resolveStepPolicy(readCtx(), tenantAdmin.tenantId, steps.twice);
    expect(policy.params).toEqual({ temperature: 0.6, retries: 1 });
  });

  test("a later set-policy omitting params resets them to the author defaults", async () => {
    await stack.http.writeOk(
      "ai-pipeline:write:set-policy",
      { stepKey: steps.clear.stepKey, enabled: true, params: { temperature: 0.9 } },
      tenantAdmin,
    );
    // Two further writes: proves each append computes its own next-revision
    // number correctly, not just the very first create.
    await stack.http.writeOk(
      "ai-pipeline:write:set-policy",
      { stepKey: steps.clear.stepKey, enabled: true, params: { temperature: 0.5 } },
      tenantAdmin,
    );
    await stack.http.writeOk(
      "ai-pipeline:write:set-policy",
      { stepKey: steps.clear.stepKey, enabled: true },
      tenantAdmin,
    );

    const policy = await resolveStepPolicy(readCtx(), tenantAdmin.tenantId, steps.clear);
    expect(policy.params).toEqual({ temperature: 0.2, retries: 1 });

    const rows = await selectMany(stack.db, policyTable, { stepKey: steps.clear.stepKey }, {});
    expect(rows).toHaveLength(3);
  });

  test("a param left out of a later set-policy returns to the author default", async () => {
    await stack.http.writeOk(
      "ai-pipeline:write:set-policy",
      {
        stepKey: steps.partialUpdate.stepKey,
        enabled: true,
        params: { temperature: 0.4, retries: 3 },
      },
      tenantAdmin,
    );
    await stack.http.writeOk(
      "ai-pipeline:write:set-policy",
      { stepKey: steps.partialUpdate.stepKey, enabled: true, params: { temperature: 0.9 } },
      tenantAdmin,
    );

    const policy = await resolveStepPolicy(readCtx(), tenantAdmin.tenantId, steps.partialUpdate);
    expect(policy.params).toEqual({ temperature: 0.9, retries: 1 });
  });

  test("params carrying an undeclared key are stripped, not persisted", async () => {
    await stack.http.writeOk(
      "ai-pipeline:write:set-policy",
      {
        stepKey: steps.unknownParams.stepKey,
        enabled: true,
        params: { temperature: 0.5, retries: 1, injected: "x" },
      },
      tenantAdmin,
    );

    const policy = await resolveStepPolicy(readCtx(), tenantAdmin.tenantId, steps.unknownParams);
    expect(policy.params).toEqual({ temperature: 0.5, retries: 1 });
  });

  test("params violating the step schema → 422 (not 500)", async () => {
    const err = await stack.http.writeErr(
      "ai-pipeline:write:set-policy",
      { stepKey: steps.badParams.stepKey, enabled: true, params: { temperature: 7 } },
      tenantAdmin,
    );
    expect(err.httpStatus).toBe(422);
  });

  test("unknown stepKey → 422 (not 500)", async () => {
    const err = await stack.http.writeErr(
      "ai-pipeline:write:set-policy",
      { stepKey: "dd:not-declared", enabled: true },
      tenantAdmin,
    );
    expect(err.httpStatus).toBe(422);
  });

  test("plain User is denied", async () => {
    const plainUser = createTestUser({ id: 77, roles: ["User"] });
    const err = await stack.http.writeErr(
      "ai-pipeline:write:set-policy",
      { stepKey: steps.gate.stepKey, enabled: false },
      plainUser,
    );
    expect(err.httpStatus).toBe(403);
    const rows = await selectMany(stack.db, policyTable, { stepKey: steps.gate.stepKey }, {});
    expect(rows).toHaveLength(0);
  });
});

describe("ai-pipeline — draft/activate/rollback", () => {
  test("a draft has no effect on the live policy until activate", async () => {
    const stepKey = steps.draftGate.stepKey;
    await stack.http.writeOk(
      "ai-pipeline:write:draft",
      { stepKey, enabled: false, params: { temperature: 0.9 } },
      tenantAdmin,
    );

    // Still the author defaults — resolveStepPolicy never reads a draft.
    const beforeActivate = await resolveStepPolicy(
      readCtx(),
      tenantAdmin.tenantId,
      steps.draftGate,
    );
    expect(beforeActivate).toEqual({ enabled: true, params: { temperature: 0.2, retries: 1 } });

    const { items } = await stack.http.queryOk<{
      readonly items: readonly PolicyRevisionListEntry[];
      readonly activeRevision: number | null;
    }>("ai-pipeline:query:revisions", { stepKey }, tenantAdmin);
    expect(items).toHaveLength(1);
    expect(items[0]?.status).toBe("draft");

    await stack.http.writeOk(
      "ai-pipeline:write:activate",
      { stepKey, revision: items[0]?.revision },
      tenantAdmin,
    );

    const afterActivate = await resolveStepPolicy(readCtx(), tenantAdmin.tenantId, steps.draftGate);
    expect(afterActivate).toEqual({ enabled: false, params: { temperature: 0.9, retries: 1 } });

    // draft (revision 1) + its active copy (revision 2) — the draft row
    // itself is never mutated, only copied forward.
    const rows = await selectMany(stack.db, policyTable, { stepKey }, {});
    expect(rows).toHaveLength(2);
  });

  test("activate on an unknown revision → 422 (not 500)", async () => {
    const err = await stack.http.writeErr(
      "ai-pipeline:write:activate",
      { stepKey: steps.draftGate.stepKey, revision: 99 },
      tenantAdmin,
    );
    expect(err.httpStatus).toBe(422);
  });

  test("rollback restores a previous revision; full history stays intact", async () => {
    const stepKey = steps.rollbackFlow.stepKey;
    await stack.http.writeOk(
      "ai-pipeline:write:set-policy",
      { stepKey, enabled: true, params: { temperature: 0.3 } },
      tenantAdmin,
    );
    await stack.http.writeOk(
      "ai-pipeline:write:set-policy",
      { stepKey, enabled: true, params: { temperature: 0.6 } },
      tenantAdmin,
    );

    const beforeRollback = await resolveStepPolicy(
      readCtx(),
      tenantAdmin.tenantId,
      steps.rollbackFlow,
    );
    expect(beforeRollback.params).toEqual({ temperature: 0.6, retries: 1 });

    await stack.http.writeOk("ai-pipeline:write:rollback", { stepKey, toRevision: 1 }, tenantAdmin);

    const afterRollback = await resolveStepPolicy(
      readCtx(),
      tenantAdmin.tenantId,
      steps.rollbackFlow,
    );
    expect(afterRollback.params).toEqual({ temperature: 0.3, retries: 1 });

    const { items, activeRevision } = await stack.http.queryOk<{
      readonly items: readonly PolicyRevisionListEntry[];
      readonly activeRevision: number | null;
    }>("ai-pipeline:query:revisions", { stepKey }, tenantAdmin);
    // Rollback appended a THIRD revision copying the first — nothing was
    // deleted or mutated, "active" is just the newest matching row.
    expect(items.map((i) => i.revision)).toEqual([3, 2, 1]);
    expect(activeRevision).toBe(3);
    expect(items[0]?.params).toEqual({ temperature: 0.3, retries: 1 });
    expect(items[0]).not.toHaveProperty("providerId");
  });

  test("activate and rollback re-validate params against the step's current schema", async () => {
    const stepKey = steps.narrowed.stepKey;
    await stack.http.writeOk(
      "ai-pipeline:write:draft",
      { stepKey, enabled: true, params: { temperature: 0.9 } },
      tenantAdmin,
    );
    narrowableTemperatureMax = 0.5;
    try {
      for (const [handler, payload] of [
        ["ai-pipeline:write:activate", { stepKey, revision: 1 }],
        ["ai-pipeline:write:rollback", { stepKey, toRevision: 1 }],
      ] as const) {
        const err = await stack.http.writeErr(handler, payload, tenantAdmin);
        expect(err.httpStatus).toBe(422);
      }
      const rows = await selectMany(stack.db, policyTable, { stepKey }, {});
      expect(rows).toHaveLength(1);
    } finally {
      narrowableTemperatureMax = 1;
    }
  });

  test("rollback to a non-existent revision → 422 (not 500)", async () => {
    const err = await stack.http.writeErr(
      "ai-pipeline:write:rollback",
      { stepKey: steps.rollbackFlow.stepKey, toRevision: 99 },
      tenantAdmin,
    );
    expect(err.httpStatus).toBe(422);
  });

  test("a draft is invisible to the policies query (live editor data source)", async () => {
    const stepKey = steps.draftInvisible.stepKey;
    await stack.http.writeOk("ai-pipeline:write:draft", { stepKey, enabled: false }, tenantAdmin);
    const { steps: entries } = await stack.http.queryOk<{
      readonly steps: readonly StepPolicyListEntry[];
    }>("ai-pipeline:query:policies", {}, tenantAdmin);
    const entry = entries.find((e) => e.stepKey === stepKey);
    expect(entry?.policy.enabled).toBe(true);
  });
});

describe("ai-pipeline — policies query (editor UI data source)", () => {
  test("lists every declared step with its resolved policy and params schema", async () => {
    const { steps: entries } = await stack.http.queryOk<{
      readonly steps: readonly StepPolicyListEntry[];
    }>("ai-pipeline:query:policies", {}, tenantAdmin);

    const untouched = entries.find((e) => e.stepKey === steps.untouched.stepKey);
    expect(untouched?.policy).toEqual({
      enabled: true,
      params: { temperature: 0.2, retries: 1 },
    });
    expect(untouched?.paramsSchema).toEqual([
      { name: "temperature", kind: "number", required: true, min: 0, max: 1 },
      { name: "retries", kind: "number", required: true },
    ]);
  });

  test("a free-form params schema yields paramsSchema null instead of failing the query", async () => {
    const { steps: entries } = await stack.http.queryOk<{
      readonly steps: readonly StepPolicyListEntry[];
    }>("ai-pipeline:query:policies", {}, tenantAdmin);
    const entry = entries.find((e) => e.stepKey === steps.freeFormParams.stepKey);
    expect(entry?.paramsSchema).toBeNull();
  });

  test("reflects a stored override, not just the author default", async () => {
    await stack.http.writeOk(
      "ai-pipeline:write:set-policy",
      { stepKey: steps.queryOverride.stepKey, enabled: false },
      tenantAdmin,
    );
    const { steps: entries } = await stack.http.queryOk<{
      readonly steps: readonly StepPolicyListEntry[];
    }>("ai-pipeline:query:policies", {}, tenantAdmin);
    const entry = entries.find((e) => e.stepKey === steps.queryOverride.stepKey);
    expect(entry?.policy.enabled).toBe(false);
  });

  test("plain User is denied", async () => {
    const plainUser = createTestUser({ id: 78, roles: ["User"] });
    const res = await stack.http.query("ai-pipeline:query:policies", {}, plainUser);
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.status).toBeLessThan(500);
  });
});

describe("ai-pipeline — the prompt's model settings reach provider resolution", () => {
  test("a prompt revision naming another provider changes what resolveProviderForModelSettings returns", async () => {
    const before = await stack.http.queryOk<{ readonly id: string }>(
      "test-provider-probe:query:provider-for-step",
      { stepKey: steps.providerSwitch.stepKey },
      tenantAdmin,
    );
    expect(before.id).toBe("alpha");

    await stack.http.writeOk(
      "prompt-store:write:edit",
      {
        promptKey: promptKeyFor(steps.providerSwitch.stepKey),
        content: "switch",
        providerId: "beta",
        model: "beta-max",
      },
      tenantAdmin,
    );

    const after = await stack.http.queryOk<{ readonly id: string }>(
      "test-provider-probe:query:provider-for-step",
      { stepKey: steps.providerSwitch.stepKey },
      tenantAdmin,
    );
    expect(after.id).toBe("beta");
  });

  test("a step policy never carries provider or model", async () => {
    const policy = await resolveStepPolicy(readCtx(), tenantAdmin.tenantId, steps.providerSwitch);
    expect(policy).not.toHaveProperty("providerId");
    expect(policy).not.toHaveProperty("model");
  });
});

describe("ai-pipeline — goldens", () => {
  test("create-golden then goldens query lists it, scoped by stepKey", async () => {
    const stepKey = steps.dryRunOk.stepKey;
    await stack.http.writeOk(
      GoldenHandlers.create,
      { stepKey, input: "hello", expectedOutput: { text: "" }, description: "smoke" },
      tenantAdmin,
    );
    const { items } = await stack.http.queryOk<GoldensQueryResult>(
      GoldenQueries.list,
      { stepKey },
      tenantAdmin,
    );
    expect(items).toHaveLength(1);
    expect(items[0]?.input).toBe("hello");
  });

  test("create-golden for an unknown step → 422", async () => {
    const err = await stack.http.writeErr(
      GoldenHandlers.create,
      { stepKey: "dd:not-declared", input: "x", expectedOutput: "y" },
      tenantAdmin,
    );
    expect(err.httpStatus).toBe(422);
  });

  test("create-golden with a null input or expected output → 422 naming the field", async () => {
    const stepKey = steps.dryRunOk.stepKey;
    for (const [field, payload] of [
      ["input", { stepKey, input: null, expectedOutput: "y" }],
      ["expectedOutput", { stepKey, input: "x", expectedOutput: null }],
    ] as const) {
      const err = await stack.http.writeErr(GoldenHandlers.create, payload, tenantAdmin);
      expect(err.httpStatus).toBe(422);
      expect(err.details).toMatchObject({ reason: "ai_pipeline.golden_json_invalid", field });
    }
  });

  test("delete-golden removes it", async () => {
    const stepKey = steps.dryRunOk.stepKey;
    const created = await stack.http.writeOk<{ readonly id: string }>(
      GoldenHandlers.create,
      { stepKey, input: "to-delete", expectedOutput: "y" },
      tenantAdmin,
    );
    await stack.http.writeOk(GoldenHandlers.delete, { id: created.id }, tenantAdmin);
    const rows = await selectMany(stack.db, goldenTable, { id: created.id }, {});
    expect(rows).toHaveLength(0);
  });

  test("delete-golden for an unknown id → 422", async () => {
    const err = await stack.http.writeErr(
      GoldenHandlers.delete,
      { id: "00000000-0000-0000-0000-000000000000" },
      tenantAdmin,
    );
    expect(err.httpStatus).toBe(422);
  });
});

describe("ai-pipeline — dry-run", () => {
  test("runs the step's dryRun runner and reports a match, with usage — no domain persist", async () => {
    const stepKey = steps.dryRunOk.stepKey;
    const golden = await stack.http.writeOk<{ readonly id: string }>(
      GoldenHandlers.create,
      {
        stepKey,
        input: "hello",
        expectedOutput: {
          text: "",
          providerId: "alpha",
          modelSettings: { providerId: "alpha" },
          promptUsed: null,
        },
      },
      tenantAdmin,
    );

    const result = await stack.http.queryOk<{
      readonly output: unknown;
      readonly matches: boolean;
      readonly usage: { readonly inputTokens: number; readonly outputTokens: number } | null;
      readonly cost: unknown;
    }>("ai-pipeline:query:dry-run", { goldenId: golden.id }, tenantAdmin);

    expect(result.matches).toBe(true);
    expect(result.output).toEqual({
      text: "",
      providerId: "alpha",
      modelSettings: { providerId: "alpha" },
      promptUsed: null,
    });
    expect(result.usage).toEqual({ inputTokens: 0, outputTokens: 0 });
    // alpha's prompt settings carry no model, and the echo provider reports
    // no respondedModel either — cost.ts never falls back to $0 for an
    // unpriced/unpinned model, it reports cost as absent.
    expect(result.cost).toBeNull();

    const rows = await selectMany(stack.db, policyTable, { stepKey }, {});
    expect(rows).toHaveLength(0);
  });

  // "gamma" pins no model in its prompt settings, mirroring "alpha"
  // above — the difference is the provider itself reports a respondedModel,
  // which must price the run instead of leaving cost null.
  test("prices on the model the provider responded with when the prompt pins none", async () => {
    const stepKey = steps.dryRunPriced.stepKey;
    const golden = await stack.http.writeOk<{ readonly id: string }>(
      GoldenHandlers.create,
      {
        stepKey,
        input: "hello",
        expectedOutput: { text: "", providerId: "gamma", promptUsed: null },
      },
      tenantAdmin,
    );

    const result = await stack.http.queryOk<{
      readonly cost: { readonly totalCost: number; readonly model: string } | null;
    }>("ai-pipeline:query:dry-run", { goldenId: golden.id }, tenantAdmin);

    expect(result.cost).not.toBeNull();
    expect(result.cost?.model).toBe("claude-sonnet-4-6");
    // claude-sonnet-4-6 pricing: $3/$15 per 1M in/out tokens (cost.ts);
    // 1M in + 1M out tokens (providerFeature("gamma", ...)) → $3 + $15.
    expect(result.cost?.totalCost).toBe(18);
  });

  test("a pinned model loses to the model the provider actually responded with", async () => {
    const golden = await stack.http.writeOk<{ readonly id: string }>(
      GoldenHandlers.create,
      { stepKey: steps.dryRunPriced.stepKey, input: "hello", expectedOutput: {} },
      tenantAdmin,
    );

    const result = await stack.http.queryOk<{
      readonly cost: { readonly totalCost: number; readonly model: string } | null;
    }>(
      "ai-pipeline:query:dry-run",
      { goldenId: golden.id, modelSettings: { providerId: "gamma", model: "claude-haiku-4-5" } },
      tenantAdmin,
    );

    expect(result.cost?.model).toBe("claude-sonnet-4-6");
    expect(result.cost?.totalCost).toBe(18);
  });

  test("matches ignores undefined fields of the runner output that a stored golden cannot carry", async () => {
    const golden = await stack.http.writeOk<{ readonly id: string }>(
      GoldenHandlers.create,
      {
        stepKey: steps.dryRunUndefinedField.stepKey,
        input: "hello",
        expectedOutput: { text: "x" },
      },
      tenantAdmin,
    );

    const result = await stack.http.queryOk<{ readonly matches: boolean }>(
      "ai-pipeline:query:dry-run",
      { goldenId: golden.id },
      tenantAdmin,
    );

    expect(result.matches).toBe(true);
  });

  test("reports matches: false with the diff when the output doesn't match the golden", async () => {
    const stepKey = steps.dryRunDiff.stepKey;
    const golden = await stack.http.writeOk<{ readonly id: string }>(
      GoldenHandlers.create,
      { stepKey, input: "hello", expectedOutput: { text: "something else entirely" } },
      tenantAdmin,
    );

    const result = await stack.http.queryOk<{
      readonly output: unknown;
      readonly expectedOutput: unknown;
      readonly matches: boolean;
    }>("ai-pipeline:query:dry-run", { goldenId: golden.id }, tenantAdmin);

    expect(result.matches).toBe(false);
    expect(result.expectedOutput).toEqual({ text: "something else entirely" });
  });

  test("an ad-hoc policy/prompt override changes the output without persisting anything", async () => {
    const stepKey = steps.dryRunOverride.stepKey;
    const golden = await stack.http.writeOk<{ readonly id: string }>(
      GoldenHandlers.create,
      { stepKey, input: "hello", expectedOutput: {} },
      tenantAdmin,
    );

    const result = await stack.http.queryOk<{
      readonly output: {
        readonly promptUsed: string | null;
        readonly providerId: string;
        readonly modelSettings: ModelSettings;
      };
    }>(
      "ai-pipeline:query:dry-run",
      {
        goldenId: golden.id,
        modelSettings: { providerId: "beta", model: "beta-max" },
        promptOverride: "custom draft prompt",
      },
      tenantAdmin,
    );
    expect(result.output.promptUsed).toBe("custom draft prompt");
    expect(result.output.providerId).toBe("beta");
    expect(result.output.modelSettings).toEqual({ providerId: "beta", model: "beta-max" });

    // Neither the override policy nor the override prompt touched the
    // domain: no policy revision, no prompt-store revision.
    const policyRows = await selectMany(stack.db, policyTable, { stepKey }, {});
    expect(policyRows).toHaveLength(0);
    const policy = await resolveStepPolicy(readCtx(), tenantAdmin.tenantId, steps.dryRunOverride);
    expect(policy.enabled).toBe(true);
    const promptRevisions = await stack.http.queryOk<{ readonly rows: readonly unknown[] }>(
      "prompt-store:query:revisions",
      { promptKey: promptKeyFor(steps.dryRunOverride.stepKey) },
      tenantAdmin,
    );
    expect(promptRevisions.rows).toHaveLength(0);
  });

  test("ad-hoc settings merge over the active prompt's settings, field by field", async () => {
    const step = steps.dryRunPromptSettings;
    await stack.http.writeOk(
      "prompt-store:write:edit",
      {
        promptKey: promptKeyFor(step.stepKey),
        content: "p",
        providerId: "beta",
        model: "beta-mini",
        maxTokens: 500,
      },
      tenantAdmin,
    );
    const golden = await stack.http.writeOk<{ readonly id: string }>(
      GoldenHandlers.create,
      { stepKey: step.stepKey, input: "hello", expectedOutput: {} },
      tenantAdmin,
    );
    type DryRunResult = {
      readonly output: { readonly providerId: string; readonly modelSettings: ModelSettings };
    };

    const fromPrompt = await stack.http.queryOk<DryRunResult>(
      "ai-pipeline:query:dry-run",
      { goldenId: golden.id },
      tenantAdmin,
    );
    expect(fromPrompt.output.providerId).toBe("beta");
    expect(fromPrompt.output.modelSettings).toEqual({
      providerId: "beta",
      model: "beta-mini",
      maxTokens: 500,
    });

    const overridden = await stack.http.queryOk<DryRunResult>(
      "ai-pipeline:query:dry-run",
      { goldenId: golden.id, modelSettings: { providerId: "beta", model: "beta-max" } },
      tenantAdmin,
    );
    expect(overridden.output.modelSettings).toEqual({
      providerId: "beta",
      model: "beta-max",
      maxTokens: 500,
    });

    const otherProvider = await stack.http.queryOk<DryRunResult>(
      "ai-pipeline:query:dry-run",
      { goldenId: golden.id, modelSettings: { providerId: "alpha" } },
      tenantAdmin,
    );
    expect(otherProvider.output.providerId).toBe("alpha");
    expect(otherProvider.output.modelSettings.model).toBeUndefined();
  });

  test("ad-hoc settings naming an unknown model or a model without provider → 422", async () => {
    const stepKey = steps.dryRunBadSettings.stepKey;
    const golden = await stack.http.writeOk<{ readonly id: string }>(
      GoldenHandlers.create,
      { stepKey, input: "hello", expectedOutput: {} },
      tenantAdmin,
    );
    for (const { modelSettings, reason } of [
      {
        modelSettings: { providerId: "beta", model: "beta-xl" },
        reason: "ai_foundation.unknown_model",
      },
      {
        modelSettings: { model: "beta-max" },
        reason: "ai_foundation.model_requires_provider_id",
      },
      { modelSettings: { providerId: "ghost" }, reason: "ai_foundation.unknown_provider" },
    ]) {
      const err = await stack.http.queryErr(
        "ai-pipeline:query:dry-run",
        { goldenId: golden.id, modelSettings },
        tenantAdmin,
      );
      expect(err.httpStatus).toBe(422);
      expect(err.details).toMatchObject({ reason });
    }
  });

  test("dry-run against a step with no dryRun runner declared → 422", async () => {
    const stepKey = steps.noDryRun.stepKey;
    const golden = await stack.http.writeOk<{ readonly id: string }>(
      GoldenHandlers.create,
      { stepKey, input: "x", expectedOutput: "y" },
      tenantAdmin,
    );
    const err = await stack.http.queryErr(
      "ai-pipeline:query:dry-run",
      { goldenId: golden.id },
      tenantAdmin,
    );
    expect(err.httpStatus).toBe(422);
  });

  test("dry-run rejects a prompt override beyond the trial limit → 400", async () => {
    const err = await stack.http.queryErr(
      "ai-pipeline:query:dry-run",
      {
        goldenId: "00000000-0000-0000-0000-000000000000",
        promptOverride: "x".repeat(TRIAL_PROMPT_OVERRIDE_MAX_CHARS + 1),
      },
      tenantAdmin,
    );
    expect(err.httpStatus).toBe(400);
  });

  test("dry-run against an unknown golden → 422", async () => {
    const err = await stack.http.queryErr(
      "ai-pipeline:query:dry-run",
      { goldenId: "00000000-0000-0000-0000-000000000000" },
      tenantAdmin,
    );
    expect(err.httpStatus).toBe(422);
  });

  test("persists nothing in the domain, even across a full run", async () => {
    const stepKey = steps.dryRunPersist.stepKey;
    const golden = await stack.http.writeOk<{ readonly id: string }>(
      GoldenHandlers.create,
      { stepKey, input: "hello", expectedOutput: {} },
      tenantAdmin,
    );

    const beforePolicies = await selectMany(stack.db, policyTable, {}, {});
    const beforeGoldens = await selectMany(stack.db, goldenTable, {}, {});

    await stack.http.queryOk(
      "ai-pipeline:query:dry-run",
      { goldenId: golden.id, modelSettings: { providerId: "beta" }, enabled: false, params: {} },
      tenantAdmin,
    );

    const afterPolicies = await selectMany(stack.db, policyTable, {}, {});
    const afterGoldens = await selectMany(stack.db, goldenTable, {}, {});
    expect(afterPolicies).toHaveLength(beforePolicies.length);
    expect(afterGoldens).toHaveLength(beforeGoldens.length);
  });

  test("plain User is denied", async () => {
    const plainUser = createTestUser({ id: 79, roles: ["User"] });
    const golden = await stack.http.writeOk<{ readonly id: string }>(
      GoldenHandlers.create,
      { stepKey: steps.dryRunOk.stepKey, input: "x", expectedOutput: "y" },
      tenantAdmin,
    );
    const err = await stack.http.queryErr(
      "ai-pipeline:query:dry-run",
      { goldenId: golden.id },
      plainUser,
    );
    expect(err.httpStatus).toBeGreaterThanOrEqual(400);
    expect(err.httpStatus).toBeLessThan(500);
  });
});
