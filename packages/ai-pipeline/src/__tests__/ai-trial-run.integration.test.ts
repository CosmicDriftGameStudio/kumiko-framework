// AI trial run: start-dry-run runs a step against a golden over real HTTP and keeps the result.
// Under an app-wide AI lock only a SystemAdmin may override the model; the platform tier
// allow-list applies to the override; a step's promptKey may depend on the request locale.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
import {
  createAiFoundationFeature,
  type LLMProvider,
  resolveProviderForModelSettings,
  singleModelPlugin,
} from "@cosmicdrift/kumiko-ai-foundation";
import {
  ConfigHandlers,
  configValuesTable,
  createConfigAccessorFactory,
  createConfigResolver,
} from "@cosmicdrift/kumiko-bundled-features/config";
import {
  runStreamRetention,
  tenantRetentionOverrideEntity,
} from "@cosmicdrift/kumiko-bundled-features/data-retention";
import {
  createSecretsContext,
  tenantSecretsTable,
} from "@cosmicdrift/kumiko-bundled-features/secrets";
import { tenantMembershipsTable, tenantTable } from "@cosmicdrift/kumiko-bundled-features/tenant";
import { userTable } from "@cosmicdrift/kumiko-bundled-features/user";
import { setupAppTestStack } from "@cosmicdrift/kumiko-dev-server/testing";
import { buildEntityTable, selectMany } from "@cosmicdrift/kumiko-framework/db";
import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { createEnvMasterKeyProvider } from "@cosmicdrift/kumiko-framework/secrets";
import { createTestUser, TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import { promptStoreFeature, promptTemplateVersionEntity } from "@cosmicdrift/kumiko-prompt-store";
import { composeFeatures } from "@cosmicdrift/kumiko-server-runtime/compose-features";
import { type TestStack, unsafePushTables } from "@cosmicdrift/kumiko-testing/stack";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import * as z from "zod";
import {
  type AiStepSpec,
  aiGoldenEntity,
  aiStepPolicyRevisionEntity,
  aiTrialRunEntity,
  createAiPipelineFeature,
  defineAiStep,
  resolvePromptKey,
} from "../index.ts";
import { AiPipelineReasons } from "../reasons.ts";

const echoProvider = (id: string): LLMProvider => ({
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
    usage: { inputTokens: 3, outputTokens: 4 },
    stopReason: "end_turn",
  }),
});

const providerFeature = (id: string, model?: string) =>
  defineFeature(`test-trial-llm-${id}`, (r) => {
    r.requires({ features: ["ai-foundation"] });
    r.applyExtension({
      name: "llmProvider",
      entity: id,
      ...singleModelPlugin(echoProvider(id), model === undefined ? {} : { model }),
    });
  });

const RUN_ID = randomUUID().slice(0, 8);
const trialStep = (
  stepKey: string,
  promptKey: AiStepSpec["promptKey"],
  exactOutput = true,
): AiStepSpec =>
  defineAiStep({
    stepKey,
    exactOutput,
    paramsSchema: z.object({}),
    defaults: { enabled: true, params: {} },
    promptKey,
    usedIn: "Tickets › Ticket bearbeiten",
    promptFallbackSettings: { providerId: "alpha" },
    dryRun: async (ctx, tenantId, _input, _policy, modelSettings) => {
      const provider = await resolveProviderForModelSettings(
        ctx,
        tenantId,
        modelSettings,
        "test:trial-run",
      );
      return { output: { providerId: provider.id }, usage: { inputTokens: 3, outputTokens: 4 } };
    },
  });

const plainStep = trialStep("trial:plain", `trial-run:${RUN_ID}:plain`);
const RECORD_LABEL = "Sample item · Example Marketplace";
const recordStep = defineAiStep({
  stepKey: "trial:record",
  exactOutput: true,
  paramsSchema: z.object({}),
  defaults: { enabled: true, params: {} },
  promptFallbackSettings: { providerId: "alpha" },
  trialInput: {
    listRecords: async () => [{ value: "rec-1", label: RECORD_LABEL }],
    resolveInput: async (_ctx, recordId) =>
      recordId === "rec-1" ? { input: { built: "on the server" }, label: RECORD_LABEL } : undefined,
  },
  dryRun: async (_ctx, _tenantId, input) => ({
    output: { echoed: input },
    usage: { inputTokens: 1, outputTokens: 2 },
  }),
});
const freeTextStep = trialStep("trial:free-text", `trial-run:${RUN_ID}:free`, false);
const localizedStep = trialStep(
  "trial:localized",
  ({ locale }) => `trial-run:${RUN_ID}:localized:${locale}`,
);

let platformAllowList: readonly string[] | undefined;

const features = composeFeatures(
  [
    createAiPipelineFeature([plainStep, freeTextStep, localizedStep, recordStep], {
      dryRunAccess: { roles: ["TenantAdmin", "SystemAdmin"] },
    }),
    createAiFoundationFeature({
      tenantConfigurable: false,
      resolvePlatformModels: () => platformAllowList,
    }),
    promptStoreFeature,
    providerFeature("alpha"),
    providerFeature("beta"),
    providerFeature("anthropic", "claude-test"),
  ] as unknown as Parameters<typeof composeFeatures>[0],
  { includeBundled: true },
);

const RATE_LIMIT_NOW_MS = Date.now();

let stack: TestStack;
const tenantAdmin = createTestUser({ roles: ["TenantAdmin"] });
const systemAdmin = createTestUser({
  id: 9001,
  tenantId: tenantAdmin.tenantId,
  roles: ["SystemAdmin"],
});

beforeAll(async () => {
  const masterKeyProvider = createEnvMasterKeyProvider({
    env: {
      KUMIKO_SECRETS_MASTER_KEY_V1: randomBytes(32).toString("base64"),
      KUMIKO_SECRETS_MASTER_KEY_CURRENT_VERSION: "1",
    },
  });
  stack = await setupAppTestStack(features, {
    includeBundled: false,
    rateLimitNowMs: () => RATE_LIMIT_NOW_MS,
    masterKeyProvider,
    extraContext: ({ db, registry }) => {
      const resolver = createConfigResolver();
      return {
        configResolver: resolver,
        configAccessorFactory: createConfigAccessorFactory(registry, resolver),
        secrets: createSecretsContext({ db, registry, masterKeyProvider }),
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
    tenant_retention_overrides: buildEntityTable(tenantRetentionOverrideEntity),
  });
  await stack.http.writeOk(
    ConfigHandlers.set,
    {
      key: "ai-foundation:config:platform-anthropic-api-key",
      value: "sk-test-platform-key",
      scope: "system",
    },
    TestUsers.systemAdmin,
  );
});

afterAll(async () => stack?.cleanup());

beforeEach(() => {
  platformAllowList = undefined;
});

type TrialRunRow = {
  readonly id: string;
  readonly stepKey: string;
  readonly variant: string;
  readonly verdict: string;
  readonly tokens: number;
  readonly model: string | null;
  readonly output: { readonly providerId: string };
  readonly exampleLabel: string;
  readonly input: unknown;
  readonly ranAt: unknown;
};

const golden = (step: AiStepSpec, expectedOutput: unknown) =>
  stack.http
    .writeOk<{ readonly id: string }>(
      "ai-pipeline:write:create-golden",
      { stepKey: step.stepKey, input: "hello", description: "Beispiel", expectedOutput },
      tenantAdmin,
    )
    .then((created) => created.id);

const start = (payload: Record<string, unknown>, user = systemAdmin) =>
  stack.http.writeOk<{ readonly id: string }>("ai-pipeline:write:start-dry-run", payload, user);
const startErr = (payload: Record<string, unknown>, user = systemAdmin) =>
  stack.http.writeErr("ai-pipeline:write:start-dry-run", payload, user);
const detail = (id: string) =>
  stack.http.queryOk<TrialRunRow>("ai-pipeline:query:ai-trial-run:detail", { id }, tenantAdmin);

describe("ai-pipeline — KI-Probelauf", () => {
  test("a run is saved with its output, tokens and verdict, and is readable by id", async () => {
    const goldenId = await golden(plainStep, { providerId: "alpha" });
    const { id } = await start({ stepKey: plainStep.stepKey, goldenId, variant: "live" });

    expect(await detail(id)).toMatchObject({
      stepKey: plainStep.stepKey,
      variant: "live",
      verdict: "match",
      tokens: 7,
      output: { providerId: "alpha" },
    });
  });

  test("a free-text step is only shown, and a differing exact step is flagged", async () => {
    const freeText = await golden(freeTextStep, { providerId: "alpha" });
    const readonly = await start({ stepKey: freeTextStep.stepKey, goldenId: freeText });
    expect((await detail(readonly.id)).verdict).toBe("readonly");

    const wrong = await golden(plainStep, { providerId: "beta" });
    const differs = await start({ stepKey: plainStep.stepKey, goldenId: wrong });
    expect((await detail(differs.id)).verdict).toBe("differs");
  });

  test("a golden of another step is rejected before anything runs", async () => {
    const goldenId = await golden(localizedStep, {});
    const err = await startErr({ stepKey: plainStep.stepKey, goldenId });
    expect(err.httpStatus).toBe(422);
  });

  test("a custom variant needs a prompt text", async () => {
    const goldenId = await golden(plainStep, {});
    const err = await startErr({ stepKey: plainStep.stepKey, goldenId, variant: "custom" });
    expect(err.httpStatus).toBe(422);
  });

  test("saved runs are listed newest first", async () => {
    const goldenId = await golden(plainStep, {});
    const first = await start({ stepKey: plainStep.stepKey, goldenId });
    const second = await start({ stepKey: plainStep.stepKey, goldenId });

    const list = await stack.http.queryOk<{ readonly rows: readonly TrialRunRow[] }>(
      "ai-pipeline:query:ai-trial-run:list",
      { sort: "ranAt", sortDirection: "desc" },
      tenantAdmin,
    );
    const ids = list.rows.map((row) => row.id);
    expect(ids.indexOf(second.id)).toBeGreaterThanOrEqual(0);
    expect(ids.indexOf(second.id)).toBeLessThan(ids.indexOf(first.id));
  });

  test("a custom prompt over the limit is rejected and no run is saved", async () => {
    const goldenId = await golden(plainStep, {});
    const runCount = async () =>
      (
        await stack.http.queryOk<{ readonly rows: readonly TrialRunRow[] }>(
          "ai-pipeline:query:ai-trial-run:list",
          { sort: "ranAt", sortDirection: "desc" },
          tenantAdmin,
        )
      ).rows.length;
    const before = await runCount();

    const err = await startErr({
      stepKey: plainStep.stepKey,
      goldenId,
      variant: "custom",
      promptOverride: "x".repeat(100_001),
    });

    expect(err.httpStatus).toBe(400);
    expect(await runCount()).toBe(before);
  });

  test("the 21st start within a minute is refused with 429", async () => {
    const rateLimitedAdmin = createTestUser({
      id: 9002,
      tenantId: tenantAdmin.tenantId,
      roles: ["SystemAdmin"],
    });
    const goldenId = await golden(plainStep, { providerId: "alpha" });
    for (let call = 0; call < 20; call++) {
      await start({ stepKey: plainStep.stepKey, goldenId }, rateLimitedAdmin);
    }

    const err = await startErr({ stepKey: plainStep.stepKey, goldenId }, rateLimitedAdmin);

    expect(err.httpStatus).toBe(429);
  });

  test("a model override is refused under the AI lock for a TenantAdmin, and not saved", async () => {
    const goldenId = await golden(plainStep, {});
    const err = await startErr(
      { stepKey: plainStep.stepKey, goldenId, connectionId: "beta" },
      tenantAdmin,
    );
    expect(err.details).toMatchObject({ reason: "prompt_store.model_settings_locked" });
  });

  test("a SystemAdmin's override runs on the chosen connection; an empty override is none", async () => {
    const goldenId = await golden(plainStep, {});
    const overridden = await start({ stepKey: plainStep.stepKey, goldenId, connectionId: "beta" });
    expect((await detail(overridden.id)).output.providerId).toBe("beta");

    const cleared = await start(
      { stepKey: plainStep.stepKey, goldenId, connectionId: "", model: "" },
      tenantAdmin,
    );
    expect((await detail(cleared.id)).output.providerId).toBe("alpha");
  });

  test("an unknown connection is a 422", async () => {
    const goldenId = await golden(plainStep, {});
    const err = await startErr({ stepKey: plainStep.stepKey, goldenId, connectionId: "nope" });
    expect(err.httpStatus).toBe(422);
  });

  test("the platform tier allow-list applies to the operator model a platform override runs on", async () => {
    const setSystem = (key: string, value: string) =>
      stack.http.writeOk(
        ConfigHandlers.set,
        { key, value, scope: "system" },
        TestUsers.systemAdmin,
      );
    await setSystem("ai-foundation:config:text-connection", "platform:anthropic");
    await setSystem("ai-foundation:config:text-model", "claude-test");
    try {
      const goldenId = await golden(plainStep, {});
      // A platform connection named by the override is ignored; the run uses the operator model.
      const override = {
        stepKey: plainStep.stepKey,
        goldenId,
        connectionId: "platform:anthropic",
        model: "claude-test",
      };
      // The named model is outside the platform catalog but ignored, so starting is not a 422.
      platformAllowList = ["claude-test"];
      await start({ ...override, model: "not-in-the-catalog" });

      platformAllowList = ["some-other-model"];
      const err = await startErr(override);
      expect(err.details).toMatchObject({
        reason: "ai_foundation.model_not_allowed_on_platform_key",
      });

      platformAllowList = ["claude-test"];
      const { id } = await start(override);
      expect((await detail(id)).output.providerId).toBe("anthropic");
    } finally {
      await setSystem("ai-foundation:config:text-connection", "");
      await setSystem("ai-foundation:config:text-model", "");
    }
  });
});

describe("ai-pipeline — promptKey as a function", () => {
  test("resolvePromptKey passes market and locale to the function and leaves a string alone", () => {
    const perScope = ({ market, locale }: { market?: string; locale?: string }) =>
      `k:${market ?? "-"}:${locale ?? "-"}`;
    expect(resolvePromptKey(perScope, { market: "de", locale: "de-DE" })).toBe("k:de:de-DE");
    expect(resolvePromptKey(perScope)).toBe("k:-:-");
    expect(resolvePromptKey("fixed", { locale: "de" })).toBe("fixed");
  });

  test("the request locale picks the prompt, and with it the prompt's model settings", async () => {
    const goldenId = await golden(localizedStep, {});
    await stack.http.writeOk(
      "prompt-store:write:edit",
      {
        promptKey: `trial-run:${RUN_ID}:localized:en`,
        content: "english prompt",
        providerId: "beta",
      },
      systemAdmin,
    );
    const run = (locale: string) =>
      stack.http
        .queryWithHeaders("ai-pipeline:query:dry-run", { goldenId }, tenantAdmin, {
          "X-Locale": locale,
        })
        .then(
          (response) =>
            response.json() as Promise<{
              readonly data: { readonly output: { providerId: string } };
            }>,
        );

    expect((await run("en")).data.output.providerId).toBe("beta");
    expect((await run("de")).data.output.providerId).toBe("alpha");
  });
});

describe("ai-pipeline — AI trial run on a record of the app", () => {
  test("a record run gets its input from the app and is shown, not judged", async () => {
    const { id } = await start({
      stepKey: recordStep.stepKey,
      source: "record",
      recordId: "rec-1",
    });

    expect(await detail(id)).toMatchObject({
      stepKey: recordStep.stepKey,
      verdict: "readonly",
      exampleLabel: RECORD_LABEL,
      input: { built: "on the server" },
      output: { echoed: { built: "on the server" } },
      tokens: 3,
    });
  });

  test("the record options come from the step", async () => {
    const offered = await stack.http.queryOk<{
      readonly rows: readonly { readonly value: string; readonly label: string }[];
    }>("ai-pipeline:query:trial-record-options", { stepKey: recordStep.stepKey }, systemAdmin);
    expect(offered.rows).toEqual([{ value: "rec-1", label: RECORD_LABEL }]);

    const none = await stack.http.queryOk<{ readonly rows: readonly unknown[] }>(
      "ai-pipeline:query:trial-record-options",
      { stepKey: plainStep.stepKey },
      systemAdmin,
    );
    expect(none.rows).toEqual([]);
  });

  test("a step without app records and an unknown record are 422 with their reason", async () => {
    const notOffered = await startErr({
      stepKey: plainStep.stepKey,
      source: "record",
      recordId: "rec-1",
    });
    expect(notOffered.httpStatus).toBe(422);
    expect(notOffered.details).toMatchObject({
      reason: AiPipelineReasons.trialRunRecordsNotOffered,
    });

    const unknown = await startErr({
      stepKey: recordStep.stepKey,
      source: "record",
      recordId: "nope",
    });
    expect(unknown.httpStatus).toBe(422);
    expect(unknown.details).toMatchObject({ reason: AiPipelineReasons.trialRunRecordUnknown });
  });

  test("a record source needs a record", async () => {
    const err = await startErr({ stepKey: recordStep.stepKey, source: "record" });
    expect(err.httpStatus).toBe(422);
    expect(err.details).toMatchObject({ reason: AiPipelineReasons.trialRunSourceMissing });
  });
});

describe("ai-pipeline — KI-Probelauf retention", () => {
  test("a run's whole stream and its row are pruned 30 days after it ran, not before", async () => {
    const { id } = await start({
      stepKey: recordStep.stepKey,
      source: "record",
      recordId: "rec-1",
    });
    await stack.eventDispatcher?.runOnce();
    const eventCount = async () =>
      (await selectMany(stack.db, eventsTable, { aggregateId: id })).length;
    const cleanupAt = (days: number) =>
      runStreamRetention({
        db: stack.db,
        registry: stack.registry,
        now: Temporal.Now.instant().add({ hours: days * 24 }),
      });
    const runIds = async () => {
      const list = await stack.http.queryOk<{ readonly rows: readonly { readonly id: string }[] }>(
        "ai-pipeline:query:ai-trial-run:list",
        {},
        tenantAdmin,
      );
      return list.rows.map((row) => row.id);
    };

    await cleanupAt(29);
    expect(await runIds()).toContain(id);
    expect(await eventCount()).toBeGreaterThan(0);
    await cleanupAt(31);
    expect(await runIds()).not.toContain(id);
    expect(await eventCount()).toBe(0);
  });
});
