import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { aiFoundationFeature } from "@cosmicdrift/kumiko-ai-foundation";
import {
  aiProviderMockFeature,
  createConfigAndSecretsTestContext,
  getMockProvider,
} from "@cosmicdrift/kumiko-ai-foundation/testing";
import { aiStepPolicyRevisionEntity } from "@cosmicdrift/kumiko-ai-pipeline";
import {
  configValuesTable,
  createConfigFeature,
} from "@cosmicdrift/kumiko-bundled-features/config";
import {
  createSecretsFeature,
  tenantSecretsTable,
} from "@cosmicdrift/kumiko-bundled-features/secrets";
import { createTenantFeature } from "@cosmicdrift/kumiko-bundled-features/tenant";
import { setupAppTestStack } from "@cosmicdrift/kumiko-dev-server/testing";
import { buildEntityTable } from "@cosmicdrift/kumiko-framework/db";
import { createTestUser } from "@cosmicdrift/kumiko-framework/seeding";
import { promptStoreFeature, promptTemplateVersionEntity } from "@cosmicdrift/kumiko-prompt-store";
import { type TestStack, unsafePushTables } from "@cosmicdrift/kumiko-testing/stack";
import { aiPipelineFeature, ticketsFeature } from "../feature";

const SUMMARIZE = "tickets:query:summarize";
const admin = createTestUser({ roles: ["TenantAdmin"] });
const provider = getMockProvider(admin.tenantId);

let stack: TestStack;

beforeAll(async () => {
  stack = await setupAppTestStack(
    [
      createConfigFeature(),
      createTenantFeature(),
      createSecretsFeature(),
      aiFoundationFeature,
      promptStoreFeature,
      aiProviderMockFeature,
      aiPipelineFeature,
      ticketsFeature,
    ],
    createConfigAndSecretsTestContext().stackOptions,
  );
  await unsafePushTables(stack.db, {
    configValuesTable,
    tenant_secrets: tenantSecretsTable,
    ai_step_policy_revisions: buildEntityTable(aiStepPolicyRevisionEntity),
    ai_prompt_template_versions: buildEntityTable(promptTemplateVersionEntity),
  });
});

afterAll(async () => stack?.cleanup());

describe("summarize step", () => {
  test("sends the prompt with the policy params and follows a tenant change", async () => {
    provider.reset();
    provider.script({
      text: "Deploys time out.",
      toolCalls: [],
      usage: { inputTokens: 10, outputTokens: 5 },
      stopReason: "end_turn",
    });
    expect(await stack.http.queryOk(SUMMARIZE, { text: "Every deploy fails." }, admin)).toEqual({
      summary: "Deploys time out.",
    });
    expect(provider.requests[0]?.cacheable[0]?.content).toContain("at most 2 sentences");

    await stack.http.writeOk(
      "ai-pipeline:write:set-policy",
      { stepKey: "tickets:summarize", enabled: false },
      admin,
    );
    expect(await stack.http.queryOk(SUMMARIZE, { text: "Again." }, admin)).toEqual({
      summary: null,
    });
    expect(provider.requests).toHaveLength(1);
  });
});
