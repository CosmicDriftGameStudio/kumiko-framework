// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
// AI trial run: step names and the "used in" text are i18n keys, translated per request locale
// on the list, detail and picker answers. stepLabel is not stored, so a run saved before it was
// dropped (its created event still carries the text) shows the current translation too.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
import { createAiFoundationFeature } from "@cosmicdrift/kumiko-ai-foundation";
import {
  configValuesTable,
  createConfigAccessorFactory,
  createConfigResolver,
} from "@cosmicdrift/kumiko-bundled-features/config";
import {
  createSecretsContext,
  tenantSecretsTable,
} from "@cosmicdrift/kumiko-bundled-features/secrets";
import { tenantMembershipsTable, tenantTable } from "@cosmicdrift/kumiko-bundled-features/tenant";
import { userTable } from "@cosmicdrift/kumiko-bundled-features/user";
import { setupAppTestStack } from "@cosmicdrift/kumiko-dev-server/testing";
import { buildEntityTable } from "@cosmicdrift/kumiko-framework/db";
import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { append } from "@cosmicdrift/kumiko-framework/event-store";
import { rebuildProjection } from "@cosmicdrift/kumiko-framework/pipeline";
import { createEnvMasterKeyProvider } from "@cosmicdrift/kumiko-framework/secrets";
import { createTestUser } from "@cosmicdrift/kumiko-framework/seeding";
import { promptStoreFeature, promptTemplateVersionEntity } from "@cosmicdrift/kumiko-prompt-store";
import { composeFeatures } from "@cosmicdrift/kumiko-server-runtime/compose-features";
import { type TestStack, unsafePushTables } from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import {
  type AiStepSpec,
  aiGoldenEntity,
  aiStepPolicyRevisionEntity,
  aiTrialRunEntity,
  createAiPipelineFeature,
  defineAiStep,
} from "../index.ts";

const TRIAL_RUN_PROJECTION = "ai-pipeline:projection:ai-trial-run-entity";
const RUN_ID = randomUUID().slice(0, 8);
const LABEL_KEY = `test-trial-labels:step.${RUN_ID}`;
const USED_IN_KEY = `test-trial-labels:used-in.${RUN_ID}`;

const translationsFeature = defineFeature("test-trial-labels", (r) => {
  r.translations({
    keys: {
      [LABEL_KEY]: { de: "Kanaltext schreiben", en: "Write channel text", es: "Escribir texto" },
      [USED_IN_KEY]: { de: "Kanäle › Texte", en: "Channels › Texts", es: "Canales › Textos" },
    },
  });
});

const labelledStep = defineAiStep({
  stepKey: `trial:labelled:${RUN_ID}`,
  paramsSchema: z.object({}),
  defaults: { enabled: true, params: {} },
  label: LABEL_KEY,
  usedIn: USED_IN_KEY,
  dryRun: async () => ({ output: {}, usage: { inputTokens: 1, outputTokens: 1 } }),
});
const untranslatedStep = defineAiStep({
  stepKey: `trial:untranslated:${RUN_ID}`,
  paramsSchema: z.object({}),
  defaults: { enabled: true, params: {} },
  label: `test-trial-labels:missing.${RUN_ID}`,
  usedIn: `test-trial-labels:missing-used-in.${RUN_ID}`,
  dryRun: async () => ({ output: {}, usage: { inputTokens: 1, outputTokens: 1 } }),
});
const removedStepKey = `trial:removed:${RUN_ID}`;

const features = composeFeatures(
  [
    createAiPipelineFeature([labelledStep, untranslatedStep], {
      dryRunAccess: { roles: ["TenantAdmin", "SystemAdmin"] },
    }),
    createAiFoundationFeature({ tenantConfigurable: false }),
    promptStoreFeature,
    translationsFeature,
  ] as unknown as Parameters<typeof composeFeatures>[0],
  { includeBundled: true },
);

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
  });
});

afterAll(async () => stack?.cleanup());

type OptionRow = { readonly value: string; readonly label: string; readonly description?: string };
type RunRow = { readonly id: string; readonly stepKey: string; readonly stepLabel: string };

async function queryAs<T>(type: string, payload: unknown, locale: string): Promise<T> {
  const response = await stack.http.queryWithHeaders(type, payload, tenantAdmin, {
    "X-Locale": locale,
  });
  const body = (await response.json()) as { readonly data: T };
  return body.data;
}

const runDetail = (id: string, locale: string) =>
  queryAs<RunRow>("ai-pipeline:query:ai-trial-run:detail", { id }, locale);
const runList = (locale: string) =>
  queryAs<{ readonly rows: readonly RunRow[] }>("ai-pipeline:query:ai-trial-run:list", {}, locale);

async function startRun(step: AiStepSpec): Promise<{ id: string; goldenId: string }> {
  const created = await stack.http.writeOk<{ readonly id: string }>(
    "ai-pipeline:write:create-golden",
    { stepKey: step.stepKey, input: "hello", description: "Beispiel", expectedOutput: {} },
    tenantAdmin,
  );
  const run = await stack.http.writeOk<{ readonly id: string }>(
    "ai-pipeline:write:start-dry-run",
    { stepKey: step.stepKey, goldenId: created.id },
    systemAdmin,
  );
  return { id: run.id, goldenId: created.id };
}

async function appendLegacyRun(stepKey: string): Promise<string> {
  const id = randomUUID();
  await append(stack.db, {
    aggregateId: id,
    aggregateType: "ai-trial-run",
    tenantId: tenantAdmin.tenantId,
    expectedVersion: 0,
    type: "ai-trial-run.created",
    payload: {
      id,
      ranAt: "2026-01-01T10:00:00Z",
      stepKey,
      stepLabel: "Gespeicherter deutscher Text",
      goldenId: randomUUID(),
      exampleLabel: "Altes Beispiel",
      variant: "live",
      input: "in",
      output: {},
      expectedOutput: {},
      verdict: "readonly",
      tokens: 2,
    },
    metadata: { userId: tenantAdmin.id },
  });
  return id;
}

describe("ai-pipeline — KI-Probelauf step names follow the request locale", () => {
  test("detail and list show the translated name, per locale, for a run started now", async () => {
    const { id } = await startRun(labelledStep);

    expect((await runDetail(id, "en")).stepLabel).toBe("Write channel text");
    expect((await runDetail(id, "de")).stepLabel).toBe("Kanaltext schreiben");
    for (const [locale, name] of [
      ["en", "Write channel text"],
      ["de", "Kanaltext schreiben"],
    ] as const) {
      const listed = (await runList(locale)).rows.find((row) => row.id === id);
      expect(listed?.stepLabel).toBe(name);
    }
  });

  test("the step picker translates the name and the used-in description", async () => {
    const options = (locale: string) =>
      queryAs<{ readonly rows: readonly OptionRow[] }>(
        "ai-pipeline:query:trial-step-options",
        {},
        locale,
      ).then(({ rows }) => rows);

    const en = (await options("en")).find((row) => row.value === labelledStep.stepKey);
    expect(en).toMatchObject({
      label: "Write channel text",
      description: "Used in: Channels › Texts",
    });
    const de = (await options("de")).find((row) => row.value === labelledStep.stepKey);
    expect(de).toMatchObject({
      label: "Kanaltext schreiben",
      description: "Genutzt in: Kanäle › Texte",
    });
    const untranslated = (await options("en")).find(
      (row) => row.value === untranslatedStep.stepKey,
    );
    expect(untranslated).toEqual({
      value: untranslatedStep.stepKey,
      label: untranslatedStep.stepKey,
    });
  });

  test("the example picker prefixes the translated step name", async () => {
    const { goldenId } = await startRun(labelledStep);
    const label = async (locale: string) =>
      (
        await queryAs<{ readonly rows: readonly OptionRow[] }>(
          "ai-pipeline:query:trial-example-options",
          { stepKey: labelledStep.stepKey },
          locale,
        )
      ).rows.find((row) => row.value === goldenId)?.label;

    expect(await label("en")).toBe("Write channel text · Beispiel");
    expect(await label("de")).toBe("Kanaltext schreiben · Beispiel");
  });

  test("a run saved with a stepLabel text shows the current translation; a removed step shows its key", async () => {
    const legacyId = await appendLegacyRun(labelledStep.stepKey);
    const orphanId = await appendLegacyRun(removedStepKey);
    const result = await rebuildProjection(TRIAL_RUN_PROJECTION, {
      db: stack.db,
      registry: stack.registry,
    });
    expect(result.eventsSkipped).toBe(0);

    expect((await runDetail(legacyId, "en")).stepLabel).toBe("Write channel text");
    expect((await runDetail(legacyId, "de")).stepLabel).toBe("Kanaltext schreiben");
    expect((await runDetail(orphanId, "en")).stepLabel).toBe(removedStepKey);
    const listed = (await runList("en")).rows.find((row) => row.id === orphanId);
    expect(listed?.stepLabel).toBe(removedStepKey);
  });
});

describe("ai-foundation — emptyLabel of the connection and model selects", () => {
  const emptyRow = async (query: string, emptyLabel: string, locale: string) => {
    const { rows } = await queryAs<{ readonly rows: readonly OptionRow[] }>(
      `ai-foundation:query:${query}`,
      { capability: "text", emptyLabel },
      locale,
    );
    return rows.find((row) => row.value === "")?.label;
  };

  test("an i18n key is translated with the request locale, plain text stays", async () => {
    for (const query of ["connection-options", "model-options"]) {
      expect(await emptyRow(query, "ai-pipeline:trial.noPick", "en")).toBe("Like the prompt");
      expect(await emptyRow(query, "ai-pipeline:trial.noPick", "de")).toBe("Wie der Prompt");
      expect(await emptyRow(query, "Standard verwenden", "en")).toBe("Standard verwenden");
    }
  });
});
