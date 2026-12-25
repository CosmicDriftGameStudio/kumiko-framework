// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
// Golden and trial-run payloads are tenant personal data: stored as ciphertext in the event and the
// row, decrypted by the queries. Runs against the real stack with an in-memory subject KMS.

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
import { asRawClient } from "@cosmicdrift/kumiko-framework/db";
import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { createEnvMasterKeyProvider } from "@cosmicdrift/kumiko-framework/secrets";
import { promptStoreFeature } from "@cosmicdrift/kumiko-prompt-store";
import { resetPiiSubjectKmsForTests } from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import { createAiPipelineFeature, defineAiStep } from "../index.ts";
import { aiPipelineTenantDataFeature } from "../tenant-data-feature.ts";

const MARKER = "PII-MARKER-434";
const GOLDEN_CIPHERTEXT_PREFIX = "kumiko-pii:v3:";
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
      createAiPipelineFeature([echoStep], {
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
});
