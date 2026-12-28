// kumiko-lint-ignore-file test-length one full-stack suite kept in one file for its shared setup
// Full-stack proof for the ai-triage sample: real Postgres + Redis, real
// dispatcher, MockProvider via the ai-foundation extension-point. Covers the
// whole result union (triage stored / clarify returned / provider error),
// the catalogue handed to the model, the per-tenant system-prompt tuning
// through the prompt-store, and the access gate.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import {
  aiFoundationFeature,
  createMockProvider,
  type LLMProviderPlugin,
  type MockProvider,
  singleModelPlugin,
} from "@cosmicdrift/kumiko-ai-foundation";
import { createConfigAndSecretsTestContext } from "@cosmicdrift/kumiko-ai-foundation/testing";
import { aiTriageFeature } from "@cosmicdrift/kumiko-ai-tasks/triage";
import {
  ConfigHandlers,
  configValuesTable,
  createConfigFeature,
} from "@cosmicdrift/kumiko-bundled-features/config";
import {
  createSecretsFeature,
  tenantSecretsTable,
} from "@cosmicdrift/kumiko-bundled-features/secrets";
import { createTenantFeature } from "@cosmicdrift/kumiko-bundled-features/tenant";
import { setupAppTestStack } from "@cosmicdrift/kumiko-dev-server/testing";
import { buildEntityTable, type DbConnection } from "@cosmicdrift/kumiko-framework/db";
import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { promptStoreFeature, promptTemplateVersionEntity } from "@cosmicdrift/kumiko-prompt-store";
import { type TestStack, unsafePushTables } from "@cosmicdrift/kumiko-testing/stack";
import { requestEntity, ticketTriageFeature } from "../feature.ts";

const TRIAGE_REQUEST_QN = "ticket-triage:write:triage-request";
const CREATE_QN = "ticket-triage:write:support-ticket:create";
const DETAIL_QN = "ticket-triage:query:support-ticket:detail";

const mockProvider: MockProvider = createMockProvider();
const mockProviderFeature = defineFeature("test-llm-mock", (r) => {
  r.requires({ features: ["ai-foundation"] });
  const plugin: LLMProviderPlugin = singleModelPlugin(mockProvider);
  r.applyExtension({ name: "llmProvider", entity: "mock", ...plugin });
});

const REQUEST = {
  subject: "Cannot reach the staging cluster",
  from: "dev@example.com",
  body: "Since this morning every deploy to staging times out at the ingress.",
};

let stack: TestStack;
let db: DbConnection;

beforeAll(async () => {
  stack = await setupAppTestStack(
    [
      createConfigFeature(),
      createTenantFeature(),
      createSecretsFeature(),
      aiFoundationFeature,
      promptStoreFeature,
      aiTriageFeature,
      ticketTriageFeature,
      mockProviderFeature,
    ],
    createConfigAndSecretsTestContext().stackOptions,
  );
  db = stack.db;
  await unsafePushTables(db, {
    configValuesTable,
    tenant_secrets: tenantSecretsTable,
    ai_prompt_template_versions: buildEntityTable(promptTemplateVersionEntity),
    read_sample_support_tickets: buildEntityTable(requestEntity),
  });
});

afterAll(async () => {
  await stack.cleanup();
});

beforeEach(() => {
  mockProvider.reset();
});

function admin(tenantNumber: number) {
  return createTestUser({
    id: tenantNumber,
    tenantId: testTenantId(tenantNumber),
    roles: ["TenantAdmin", "SystemAdmin"],
  });
}

function editor(tenantNumber: number) {
  return createTestUser({
    id: tenantNumber + 5000,
    tenantId: testTenantId(tenantNumber),
    roles: ["Editor"],
  });
}

async function selectMockProvider(user: ReturnType<typeof admin>) {
  await stack.http.writeOk(
    ConfigHandlers.set,
    { key: "ai-foundation:config:text-connection", value: "mock" },
    user,
  );
}

async function createRequest(user: ReturnType<typeof admin>): Promise<string> {
  const created = await stack.http.writeOk(CREATE_QN, REQUEST, user);
  return created["id"] as string; // boundary: writeOk returns the executor's untyped envelope
}

describe("triage-request stores the model's pick for review", () => {
  test("triage tool-call → category + top action persisted, full list in the response", async () => {
    const user = admin(811);
    await selectMockProvider(user);
    const requestId = await createRequest(user);

    mockProvider.scriptToolCall("triage_message", {
      category: "incident",
      confidence: 0.92,
      proposedActions: [
        {
          actionType: "escalate-network-team",
          confidence: 0.4,
          rationale: "Ingress timeouts may be network-side.",
        },
        {
          actionType: "create-incident",
          confidence: 0.9,
          rationale: "Staging is down for every deploy — incident-worthy.",
        },
      ],
    });
    const response = await stack.http.writeOk(TRIAGE_REQUEST_QN, { id: requestId }, user);

    // withResponseData: the ranked list rides on the write response only.
    const proposed = response["proposedActions"] as Array<Record<string, unknown>>;
    expect(proposed).toHaveLength(2);

    const detail = await stack.http.queryOk<Record<string, unknown>>(
      DETAIL_QN,
      { id: requestId },
      user,
    );
    expect(detail["triagedCategory"]).toBe("incident");
    expect(detail["suggestedAction"]).toBe("create-incident");
    expect(detail["suggestedActionRationale"]).toContain("incident-worthy");

    // The bridge forwarded the real request content AND our action catalogue.
    expect(mockProvider.requests).toHaveLength(1);
    const userMessage = mockProvider.requests[0]?.messages[0]?.content ?? "";
    expect(userMessage).toContain(REQUEST.subject);
    expect(userMessage).toContain(REQUEST.body);
    const wireFormat = JSON.stringify(mockProvider.requests[0]);
    expect(wireFormat).toContain("reset-password");
    expect(wireFormat).toContain("close-as-duplicate");
  });

  test("clarify tool-call → question returned to the caller, request untouched", async () => {
    const user = admin(812);
    await selectMockProvider(user);
    const requestId = await createRequest(user);

    mockProvider.scriptToolCall("clarify_request", {
      question: "Is staging the EU or the US cluster?",
      reason: "The message does not name the affected environment.",
    });
    const err = await stack.http.writeErr(TRIAGE_REQUEST_QN, { id: requestId }, user);
    expect(err.httpStatus).toBe(422);
    expect(err.details).toMatchObject({
      question: "Is staging the EU or the US cluster?",
    });

    const detail = await stack.http.queryOk<Record<string, unknown>>(
      DETAIL_QN,
      { id: requestId },
      user,
    );
    expect(detail["triagedCategory"]).toBeFalsy();
  });

  test("provider emits no tool-call → triage failed, nothing stored", async () => {
    const user = admin(813);
    await selectMockProvider(user);
    const requestId = await createRequest(user);

    mockProvider.script({
      text: "I cannot classify that.",
      toolCalls: [],
      usage: { inputTokens: 10, outputTokens: 5 },
      stopReason: "end_turn",
    });
    const err = await stack.http.writeErr(TRIAGE_REQUEST_QN, { id: requestId }, user);
    expect(err.httpStatus).toBe(422);

    const detail = await stack.http.queryOk<Record<string, unknown>>(
      DETAIL_QN,
      { id: requestId },
      user,
    );
    expect(detail["triagedCategory"]).toBeFalsy();
  });
});

describe("triaging the same request again", () => {
  test("a result without suggestions clears the stored one, and a long body is accepted", async () => {
    const user = admin(816);
    await selectMockProvider(user);
    const created = await stack.http.writeOk(
      CREATE_QN,
      { ...REQUEST, body: "x".repeat(2_000) },
      user,
    );
    const requestId = created["id"] as string; // boundary: writeOk returns the executor's untyped envelope

    mockProvider.scriptToolCall("triage_message", {
      category: "incident",
      confidence: 0.9,
      proposedActions: [{ actionType: "create-incident", confidence: 0.9, rationale: "Outage." }],
    });
    await stack.http.writeOk(TRIAGE_REQUEST_QN, { id: requestId }, user);
    mockProvider.scriptToolCall("triage_message", {
      category: "spam",
      confidence: 0.9,
      proposedActions: [],
    });
    await stack.http.writeOk(TRIAGE_REQUEST_QN, { id: requestId }, user);

    const detail = await stack.http.queryOk<Record<string, unknown>>(
      DETAIL_QN,
      { id: requestId },
      user,
    );
    expect(detail["triagedCategory"]).toBe("spam");
    expect(detail["suggestedAction"]).toBeFalsy();
    expect(detail["suggestedActionRationale"]).toBeFalsy();
  });
});

describe("per-tenant prompt tuning flows through the bridge", () => {
  test("a saved prompt-store revision reaches the provider as system prompt", async () => {
    const user = admin(814);
    await selectMockProvider(user);
    const requestId = await createRequest(user);

    await stack.http.writeOk(
      "prompt-store:write:edit",
      { promptKey: "ai-triage:system", content: "TENANT-TUNED TRIAGE PROMPT" },
      user,
    );
    mockProvider.scriptToolCall("triage_message", {
      category: "incident",
      confidence: 0.5,
      proposedActions: [],
    });
    await stack.http.writeOk(TRIAGE_REQUEST_QN, { id: requestId }, user);

    expect(mockProvider.requests[0]?.cacheable[0]?.content).toBe("TENANT-TUNED TRIAGE PROMPT");
  });
});

describe("access gate", () => {
  test("non-admin cannot triage — same gate as ai-triage itself", async () => {
    const adminUser = admin(815);
    await selectMockProvider(adminUser);
    const requestId = await createRequest(adminUser);

    const err = await stack.http.writeErr(TRIAGE_REQUEST_QN, { id: requestId }, editor(815));
    expect(err.httpStatus).toBe(403);
    expect(mockProvider.requests).toHaveLength(0);
  });
});
