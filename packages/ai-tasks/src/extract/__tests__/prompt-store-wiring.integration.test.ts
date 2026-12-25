// ai-extract × prompt-store wiring (full-stack): proves the extractQuery
// queryHandler resolves its system-prompt from the prompt-store's active
// revision, falling back to the config-key/code default when the store has
// none — same contract as ai-triage's, and the same test shape
// (triage/__tests__/prompt-store-wiring.integration.test.ts). Also
// proves the optional-field payload spread (document/maxTokens) in
// feature.ts actually reaches the provider request. Real Postgres + Redis,
// real dispatcher, MockProvider via the ai-foundation extension-point; we
// assert what reached the provider (mockProvider.requests).

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import {
  aiFoundationFeature,
  createMockProvider,
  type LLMProviderPlugin,
  type MockProvider,
  singleModelPlugin,
} from "@cosmicdrift/kumiko-ai-foundation";
import { createConfigAndSecretsTestContext } from "@cosmicdrift/kumiko-ai-foundation/testing";
import {
  ConfigHandlers,
  configValuesTable,
  createConfigFeature,
} from "@cosmicdrift/kumiko-bundled-features/config";
import {
  createSecretsFeature,
  tenantSecretsTable,
} from "@cosmicdrift/kumiko-bundled-features/secrets";
import { createTenantFeature, tenantEntity } from "@cosmicdrift/kumiko-bundled-features/tenant";
import { setupAppTestStack } from "@cosmicdrift/kumiko-dev-server/testing";
import { buildEntityTable, type DbConnection } from "@cosmicdrift/kumiko-framework/db";
import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { streamAllEventsByType } from "@cosmicdrift/kumiko-framework/event-store";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { promptStoreFeature, promptTemplateVersionEntity } from "@cosmicdrift/kumiko-prompt-store";
import {
  type TestStack,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import { AI_EXTRACT, aiExtractFeature } from "../feature.ts";
import { EXTRACT_SYSTEM_DEFAULT } from "../handler.ts";

const mockProvider: MockProvider = createMockProvider();

const mockProviderFeature = defineFeature("test-llm-mock", (r) => {
  r.requires({ features: ["ai-foundation"] });
  const plugin: LLMProviderPlugin = singleModelPlugin(mockProvider);
  r.applyExtension({ name: "llmProvider", entity: "mock", ...plugin });
});

const EXTRACTED = { invoiceNumber: "INV-1", totalCents: 4200 };

function scriptExtract() {
  mockProvider.scriptToolCall("extract_data", EXTRACTED);
}

const EXTRACT_INPUT = {
  outputSchema: {
    type: "object",
    properties: { invoiceNumber: { type: "string" }, totalCents: { type: "number" } },
  },
  instructions: "Extract the invoice number and total.",
  text: "Invoice INV-1, total 42.00 EUR.",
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
      aiExtractFeature,
      mockProviderFeature,
    ],
    createConfigAndSecretsTestContext().stackOptions,
  );
  db = stack.db;

  await unsafeCreateEntityTable(db, tenantEntity);
  await unsafePushTables(db, {
    configValuesTable,
    tenant_secrets: tenantSecretsTable,
    ai_prompt_template_versions: buildEntityTable(promptTemplateVersionEntity),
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

async function selectMockProvider(user: ReturnType<typeof admin>) {
  await stack.http.writeOk(
    ConfigHandlers.set,
    { key: "ai-foundation:config:text-connection", value: "mock" },
    user,
  );
}

describe("ai-extract resolves its system-prompt from prompt-store/config/default", () => {
  test("no store revision and no config override → uses the shipped default prompt", async () => {
    const user = admin(931);
    await selectMockProvider(user);
    scriptExtract();

    await stack.http.queryOk(AI_EXTRACT.qualifiedName, EXTRACT_INPUT, user);

    expect(mockProvider.requests).toHaveLength(1);
    expect(mockProvider.requests[0]?.cacheable[0]?.content).toBe(EXTRACT_SYSTEM_DEFAULT);
  });

  test("the extract call carries the HTTP request's abort signal", async () => {
    const user = admin(995);
    await selectMockProvider(user);
    scriptExtract();

    await stack.http.queryOk(AI_EXTRACT.qualifiedName, EXTRACT_INPUT, user);

    expect(mockProvider.requests.at(-1)?.signal).toBeInstanceOf(AbortSignal);
  });

  test("no store revision but a tenant config value → config wins over the code default", async () => {
    const user = admin(932);
    await selectMockProvider(user);
    await stack.http.writeOk(
      ConfigHandlers.set,
      { key: "ai-extract:config:extract-system-prompt", value: "CONFIG-TUNED EXTRACT PROMPT" },
      user,
    );
    scriptExtract();

    await stack.http.queryOk(AI_EXTRACT.qualifiedName, EXTRACT_INPUT, user);

    expect(mockProvider.requests).toHaveLength(1);
    expect(mockProvider.requests[0]?.cacheable[0]?.content).toBe("CONFIG-TUNED EXTRACT PROMPT");
  });

  test("an active prompt-store revision → wins over the config-key value", async () => {
    const user = admin(933);
    await selectMockProvider(user);
    await stack.http.writeOk(
      ConfigHandlers.set,
      { key: "ai-extract:config:extract-system-prompt", value: "CONFIG-TUNED EXTRACT PROMPT" },
      user,
    );
    await stack.http.writeOk(
      "prompt-store:write:edit",
      { promptKey: "ai-extract:system", content: "STORE-TUNED EXTRACT PROMPT" },
      user,
    );
    scriptExtract();

    await stack.http.queryOk(AI_EXTRACT.qualifiedName, EXTRACT_INPUT, user);

    expect(mockProvider.requests).toHaveLength(1);
    expect(mockProvider.requests[0]?.cacheable[0]?.content).toBe("STORE-TUNED EXTRACT PROMPT");
  });

  test("the result carries the prompt revision used", async () => {
    const user = admin(934);
    await selectMockProvider(user);
    await stack.http.writeOk(
      "prompt-store:write:edit",
      { promptKey: "ai-extract:system", content: "REVISED EXTRACT PROMPT" },
      user,
    );
    scriptExtract();

    const result = await stack.http.queryOk<{ promptRevision?: number }>(
      AI_EXTRACT.qualifiedName,
      EXTRACT_INPUT,
      user,
    );

    expect(result.promptRevision).toBe(1);
  });

  test("no store revision → no promptRevision on the result", async () => {
    const user = admin(935);
    await selectMockProvider(user);
    scriptExtract();

    const result = await stack.http.queryOk<{ promptRevision?: number }>(
      AI_EXTRACT.qualifiedName,
      EXTRACT_INPUT,
      user,
    );

    expect(result.promptRevision).toBeUndefined();
  });

  test("a truncated answer is an error result that still carries the call ids", async () => {
    const user = admin(936);
    await selectMockProvider(user);
    mockProvider.scriptError("max_tokens");

    const result = await stack.http.queryOk<{ type: string; callId?: string; runId?: string }>(
      AI_EXTRACT.qualifiedName,
      EXTRACT_INPUT,
      user,
    );

    const events = await Array.fromAsync(streamAllEventsByType(db, "ai-call"));
    const callEvent = events.find((e) => e.tenantId === user.tenantId);
    expect(result.type).toBe("error");
    expect(result.callId).toEqual(expect.any(String));
    expect(result.callId).toBe(callEvent?.aggregateId);
    expect(result.runId).toBe(result.callId);
  });
});

describe("ai-extract applies the model settings of its prompt revision", () => {
  test("revision maxTokens and effort overrule the payload maxTokens the provider sees", async () => {
    const user = admin(943);
    await selectMockProvider(user);
    await stack.http.writeOk(
      "prompt-store:write:edit",
      {
        promptKey: "ai-extract:system",
        content: "SETTINGS PROMPT",
        providerId: "mock",
        model: "mock",
        effort: "low",
        maxTokens: 321,
      },
      user,
    );
    scriptExtract();

    await stack.http.queryOk(AI_EXTRACT.qualifiedName, { ...EXTRACT_INPUT, maxTokens: 999 }, user);

    expect(mockProvider.requests).toHaveLength(1);
    expect(mockProvider.requests[0]?.maxTokens).toBe(321);
    expect(mockProvider.requests[0]?.effort).toBe("low");
  });

  test("no revision → the payload maxTokens stays the request value", async () => {
    const user = admin(953);
    await selectMockProvider(user);
    scriptExtract();

    await stack.http.queryOk(AI_EXTRACT.qualifiedName, { ...EXTRACT_INPUT, maxTokens: 999 }, user);

    expect(mockProvider.requests[0]?.maxTokens).toBe(999);
  });
});

describe("ai-extract feature contract (dispatcher-level)", () => {
  test("forwards the optional document and maxTokens fields to the provider request", async () => {
    const user = admin(934);
    await selectMockProvider(user);
    scriptExtract();

    await stack.http.queryOk(
      AI_EXTRACT.qualifiedName,
      {
        ...EXTRACT_INPUT,
        document: { data: "JVBERi0=", mimeType: "application/pdf" },
        maxTokens: 256,
      },
      user,
    );

    expect(mockProvider.requests).toHaveLength(1);
    const request = mockProvider.requests[0];
    expect(request?.maxTokens).toBe(256);
    const content = request?.messages[0]?.content;
    expect(Array.isArray(content) && content.map((block) => block.type)).toEqual([
      "document",
      "text",
      "text",
    ]);
  });

  test("plain user without admin role → access denied", async () => {
    const user = createTestUser({ id: 935, tenantId: testTenantId(935), roles: ["User"] });
    const res = await stack.http.query(AI_EXTRACT.qualifiedName, EXTRACT_INPUT, user);
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.status).toBeLessThan(500);
    expect(mockProvider.requests).toHaveLength(0);
  });

  test("invalid payload → schema rejection before any provider call", async () => {
    const user = admin(936);
    await selectMockProvider(user);
    const res = await stack.http.query(AI_EXTRACT.qualifiedName, { bogus: true }, user);
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(mockProvider.requests).toHaveLength(0);
  });

  // Cost-amplification cap on maxTokens (an authenticated caller shouldn't be
  // able to drive unbounded provider spend per call) — proves the schema
  // actually rejects, not just that the field has a `.max()` in source. The
  // sibling `document.data` cap can't be proven this way: the framework's
  // default 1 MiB HTTP body limit rejects a request that size before it
  // reaches this schema, so it's unit-tested directly against `extractInput`
  // instead (feature.test.ts).
  test("maxTokens over the cap → schema rejection before any provider call", async () => {
    const user = admin(938);
    await selectMockProvider(user);
    const err = await stack.http.queryErr(
      AI_EXTRACT.qualifiedName,
      { ...EXTRACT_INPUT, maxTokens: 32_001 },
      user,
    );
    expect(err.code).toBe("validation_error");
    expect(mockProvider.requests).toHaveLength(0);
  });
});
