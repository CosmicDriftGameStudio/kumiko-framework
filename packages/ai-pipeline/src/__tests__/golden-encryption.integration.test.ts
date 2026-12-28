// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
// Golden and trial-run payloads and the run's example label are tenant personal data: stored as
// ciphertext in the event and the row, decrypted by the queries. Runs against the real stack with an in-memory subject KMS.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import {
  aiFoundationTenantDataFeature,
  createAiFoundationFeature,
  createMockProvider,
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
import { createDataRetentionFeature } from "@cosmicdrift/kumiko-bundled-features/data-retention";
import { createJobsFeature } from "@cosmicdrift/kumiko-bundled-features/jobs";
import {
  createSecretsContext,
  createSecretsFeature,
} from "@cosmicdrift/kumiko-bundled-features/secrets";
import { userSessionTable } from "@cosmicdrift/kumiko-bundled-features/sessions";
import { createTenantFeature } from "@cosmicdrift/kumiko-bundled-features/tenant";
import { createTenantLifecycleFeature } from "@cosmicdrift/kumiko-bundled-features/tenant-lifecycle";
import { createUserFeature } from "@cosmicdrift/kumiko-bundled-features/user";
import { seedTenant } from "@cosmicdrift/kumiko-dev-server/testing";
import { configurePiiSubjectKms, InMemoryKmsAdapter } from "@cosmicdrift/kumiko-framework/crypto";
import { asRawClient, buildEntityTable, selectMany } from "@cosmicdrift/kumiko-framework/db";
import { defineFeature, type SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { rebuildProjection } from "@cosmicdrift/kumiko-framework/pipeline";
import { createEnvMasterKeyProvider } from "@cosmicdrift/kumiko-framework/secrets";
import { promptStoreFeature } from "@cosmicdrift/kumiko-prompt-store";
import { resetPiiSubjectKmsForTests } from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import { aiTrialRunEntity, createAiPipelineFeature, defineAiStep } from "../index.ts";
import { aiPipelineTenantDataFeature } from "../tenant-data-feature.ts";

const MARKER = "PII-MARKER-434";
const GOLDEN_CIPHERTEXT_PREFIX = "kumiko-pii:v3:";
// Text fields carry the string envelope, the jsonb golden columns the newer one.
const LABEL_CIPHERTEXT_PREFIX = "kumiko-pii:v2:";
const CREATE_GOLDEN_QN = "ai-pipeline:write:create-golden";
const ADD_GOLDEN_QN = "ai-pipeline:write:add-golden";
const PII_KMS = new InMemoryKmsAdapter();

const providerFeature = defineFeature("test-golden-encryption-llm-mock", (r) => {
  r.requires({ features: ["ai-foundation"] });
  r.applyExtension({
    name: "llmProvider",
    entity: "mock",
    ...singleModelPlugin(createMockProvider()),
  });
});

const echoStep = defineAiStep({
  stepKey: "encryption:echo",
  exactOutput: true,
  paramsSchema: z.object({}),
  defaults: { enabled: true, params: {} },
  promptKey: "encryption:prompt",
  promptFallbackSettings: { providerId: "mock" },
  dryRun: async (_ctx: unknown, _tenantId: string, input: unknown) => ({
    output: { reply: (input as { text: string }).text },
  }),
});

const RECORD_LABEL = `${MARKER} Request from Jane Doe`;
const recordStep = defineAiStep({
  stepKey: "encryption:record",
  exactOutput: true,
  paramsSchema: z.object({}),
  defaults: { enabled: true, params: {} },
  promptFallbackSettings: { providerId: "mock" },
  trialInput: {
    listRecords: async () => [{ value: "rec-1", label: RECORD_LABEL }],
    resolveInput: async () => ({ input: { text: "from the record" }, label: RECORD_LABEL }),
  },
  dryRun: async () => ({ output: { reply: "done" } }),
});

const GOLDEN_INPUT = { text: `${MARKER} golden input` };
const GOLDEN_OUTPUT = { reply: `${MARKER} golden input` };

let stack: TestStack;

beforeAll(async () => {
  configurePiiSubjectKms(PII_KMS);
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
      createDataRetentionFeature(),
      createAiFoundationFeature(),
      aiFoundationTenantDataFeature,
      promptStoreFeature,
      createAiPipelineFeature([echoStep, recordStep], {
        dryRunAccess: { roles: ["TenantAdmin", "SystemAdmin"] },
      }),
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
      };
    },
  });
  await unsafePushTables(stack.db, { configValuesTable, userSessionTable });
});

afterAll(async () => {
  await stack?.cleanup();
  resetPiiSubjectKmsForTests();
});

type GoldenRead = {
  readonly id: string;
  readonly stepKey: string;
  readonly input: unknown;
  readonly expectedOutput: unknown;
};

const rawGoldenRow = async (id: string) => {
  const rows = await asRawClient(stack.db).unsafe("SELECT * FROM ai_goldens WHERE id = $1", [id]);
  return rows[0] as Record<string, unknown> | undefined;
};

async function expectEncryptedGolden(id: string) {
  const raw = await rawGoldenRow(id);
  for (const column of ["input", "expected_output"]) {
    expect(JSON.stringify(raw?.[column])).toContain(GOLDEN_CIPHERTEXT_PREFIX);
    expect(JSON.stringify(raw?.[column])).not.toContain(MARKER);
  }
}

async function startRecordRun(admin: SessionUser): Promise<string> {
  const { id } = await stack.http.writeOk<{ readonly id: string }>(
    "ai-pipeline:write:start-dry-run",
    { stepKey: recordStep.stepKey, source: "record", recordId: "rec-1" },
    admin,
  );
  return id;
}

// selectMany does not decrypt, so this is what the database holds.
async function storedTrialRun(id: string) {
  const rows = await selectMany<{ readonly exampleLabel: string }>(
    stack.db,
    buildEntityTable(aiTrialRunEntity),
    { id },
  );
  const events = await selectMany<{ readonly payload: { readonly exampleLabel?: string } }>(
    stack.db,
    eventsTable,
    { aggregateId: id },
  );
  return {
    row: rows.map((row) => row.exampleLabel).join(),
    events: events.map((event) => event.payload.exampleLabel).join(),
  };
}

async function expectReadableLabel(id: string, admin: SessionUser) {
  expect(
    await stack.http.queryOk("ai-pipeline:query:ai-trial-run:detail", { id }, admin),
  ).toMatchObject({ exampleLabel: RECORD_LABEL });
  const list = await stack.http.queryOk<{
    readonly rows: readonly { readonly id: string; readonly exampleLabel: string }[];
  }>("ai-pipeline:query:ai-trial-run:list", {}, admin);
  expect(list.rows.find((row) => row.id === id)?.exampleLabel).toBe(RECORD_LABEL);
}

describe("golden and trial-run encryption", () => {
  test("create-golden stores the golden encrypted, and the queries return plaintext", async () => {
    const tenant = await seedTenant(stack, { persist: true, name: "golden-create" });
    const admin = tenant.admin.session;
    const { id } = await stack.http.writeOk<{ readonly id: string }>(
      CREATE_GOLDEN_QN,
      { stepKey: echoStep.stepKey, input: GOLDEN_INPUT, expectedOutput: GOLDEN_OUTPUT },
      admin,
    );
    await expectEncryptedGolden(id);

    const detail = await stack.http.queryOk<GoldenRead>(
      "ai-pipeline:query:ai-golden:detail",
      { id },
      admin,
    );
    expect(detail).toMatchObject({ input: GOLDEN_INPUT, expectedOutput: GOLDEN_OUTPUT });
    const listed = await stack.http.queryOk<{ readonly items: readonly GoldenRead[] }>(
      "ai-pipeline:query:goldens",
      { stepKey: echoStep.stepKey },
      admin,
    );
    expect(listed.items.find((g) => g.id === id)).toMatchObject({
      input: GOLDEN_INPUT,
      expectedOutput: GOLDEN_OUTPUT,
    });
  });

  test("add-golden (the form handler) stores the golden encrypted", async () => {
    const tenant = await seedTenant(stack, { persist: true, name: "golden-form" });
    const admin = tenant.admin.session;
    const { id } = await stack.http.writeOk<{ readonly id: string }>(
      ADD_GOLDEN_QN,
      {
        stepKey: echoStep.stepKey,
        inputJson: JSON.stringify(GOLDEN_INPUT),
        expectedOutputJson: JSON.stringify(GOLDEN_OUTPUT),
      },
      admin,
    );
    await expectEncryptedGolden(id);
    expect(
      await stack.http.queryOk<GoldenRead>("ai-pipeline:query:ai-golden:detail", { id }, admin),
    ).toMatchObject({ input: GOLDEN_INPUT, expectedOutput: GOLDEN_OUTPUT });
  });

  test("dry-run and a saved trial run work against an encrypted golden", async () => {
    const tenant = await seedTenant(stack, { persist: true, name: "golden-trial" });
    const admin = tenant.admin.session;
    const { id: goldenId } = await stack.http.writeOk<{ readonly id: string }>(
      CREATE_GOLDEN_QN,
      { stepKey: echoStep.stepKey, input: GOLDEN_INPUT, expectedOutput: GOLDEN_OUTPUT },
      admin,
    );
    const dry = await stack.http.queryOk<{ readonly output: unknown; readonly matches: boolean }>(
      "ai-pipeline:query:dry-run",
      { goldenId },
      admin,
    );
    expect(dry).toMatchObject({ output: GOLDEN_OUTPUT, matches: true });

    const { id: trialId } = await stack.http.writeOk<{ readonly id: string }>(
      "ai-pipeline:write:start-dry-run",
      { stepKey: echoStep.stepKey, goldenId, variant: "live" },
      admin,
    );
    const rawTrial = (
      await asRawClient(stack.db).unsafe("SELECT * FROM ai_trial_runs WHERE id = $1", [trialId])
    )[0] as Record<string, unknown> | undefined;
    for (const column of ["input", "output", "expected_output"]) {
      expect(JSON.stringify(rawTrial?.[column])).toContain(GOLDEN_CIPHERTEXT_PREFIX);
      expect(JSON.stringify(rawTrial?.[column])).not.toContain(MARKER);
    }
    expect(
      await stack.http.queryOk("ai-pipeline:query:ai-trial-run:detail", { id: trialId }, admin),
    ).toMatchObject({
      input: GOLDEN_INPUT,
      output: GOLDEN_OUTPUT,
      expectedOutput: GOLDEN_OUTPUT,
      verdict: "match",
    });
  });

  test("a record run stores the app's label encrypted, and list and detail return it readable", async () => {
    const tenant = await seedTenant(stack, { persist: true, name: "record-label" });
    const admin = tenant.admin.session;
    const id = await startRecordRun(admin);

    const stored = await storedTrialRun(id);
    expect(stored.row).toContain(LABEL_CIPHERTEXT_PREFIX);
    expect(stored.row).not.toContain(MARKER);
    expect(stored.events).toContain(LABEL_CIPHERTEXT_PREFIX);
    expect(stored.events).not.toContain(MARKER);
    await expectReadableLabel(id, admin);
  });

  test("a run saved with a plaintext label stays readable, also after a projection rebuild", async () => {
    const tenant = await seedTenant(stack, { persist: true, name: "record-label-legacy" });
    const admin = tenant.admin.session;
    // Without a subject KMS the write path stores plaintext, like runs saved before the field was personal.
    resetPiiSubjectKmsForTests();
    let id: string;
    try {
      id = await startRecordRun(admin);
    } finally {
      configurePiiSubjectKms(PII_KMS);
    }
    const stored = await storedTrialRun(id);
    expect(stored.row).toContain(RECORD_LABEL);
    expect(stored.events).toContain(RECORD_LABEL);

    await expectReadableLabel(id, admin);
    await rebuildProjection("ai-pipeline:projection:ai-trial-run-entity", {
      db: stack.db,
      registry: stack.registry,
    });
    await expectReadableLabel(id, admin);
  });
});
