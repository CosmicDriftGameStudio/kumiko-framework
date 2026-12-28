// ai-triage × prompt-store wiring (full-stack): proves the triage queryHandler
// resolves its system-prompt from the prompt-store's active revision, falling
// back to the code default when the store has none. Real Postgres +
// Redis, real dispatcher, MockProvider via the ai-foundation extension-point;
// we assert what reached the provider (mockProvider.requests).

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
import * as z from "zod";
import { AI_TRIAGE, aiTriageFeature, createAiTriageFeature } from "../feature.ts";
import { TRIAGE_SYSTEM_DEFAULT } from "../handler.ts";

const mockProvider: MockProvider = createMockProvider();

const mockProviderFeature = defineFeature("test-llm-mock", (r) => {
  r.requires({ features: ["ai-foundation"] });
  const plugin: LLMProviderPlugin = singleModelPlugin(mockProvider);
  r.applyExtension({ name: "llmProvider", entity: "mock", ...plugin });
});

function scriptTriage() {
  mockProvider.script({
    text: "",
    toolCalls: [
      {
        name: "triage_message",
        input: { category: "maintenance", confidence: 0.9, proposedActions: [] },
      },
    ],
    usage: { inputTokens: 50, outputTokens: 10 },
    stopReason: "tool_use",
  });
}

const TRIAGE_INPUT = {
  message: { subject: "Heating broken", from: "tenant@example.com", body: "No heat in unit 3." },
  availableActions: [{ type: "create-ticket", description: "Open a maintenance ticket." }],
};

let stack: TestStack;
let db: DbConnection;

async function setupTriageStack(triage: typeof aiTriageFeature): Promise<TestStack> {
  const triageStack = await setupAppTestStack(
    [
      createConfigFeature(),
      createTenantFeature(),
      createSecretsFeature(),
      aiFoundationFeature,
      promptStoreFeature,
      triage,
      mockProviderFeature,
    ],
    createConfigAndSecretsTestContext().stackOptions,
  );
  await unsafeCreateEntityTable(triageStack.db, tenantEntity);
  await unsafePushTables(triageStack.db, {
    configValuesTable,
    tenant_secrets: tenantSecretsTable,
    ai_prompt_template_versions: buildEntityTable(promptTemplateVersionEntity),
  });
  return triageStack;
}

beforeAll(async () => {
  stack = await setupTriageStack(aiTriageFeature);
  db = stack.db;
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

async function selectMockProvider(user: ReturnType<typeof admin>, target: TestStack = stack) {
  await target.http.writeOk(
    ConfigHandlers.set,
    { key: "ai-foundation:config:text-connection", value: "mock" },
    user,
  );
}

describe("ai-triage resolves its system-prompt from prompt-store", () => {
  test("store has an active revision → triage uses it (over the default)", async () => {
    const user = admin(901);
    await selectMockProvider(user);
    await stack.http.writeOk(
      "prompt-store:write:edit",
      { promptKey: "ai-triage:system", content: "STORE-TUNED TRIAGE PROMPT" },
      user,
    );
    scriptTriage();

    await stack.http.queryOk(AI_TRIAGE.qualifiedName, TRIAGE_INPUT, user);

    expect(mockProvider.requests).toHaveLength(1);
    expect(mockProvider.requests[0]?.cacheable[0]?.content).toBe("STORE-TUNED TRIAGE PROMPT");
  });

  test("the triage call carries the HTTP request's abort signal", async () => {
    const user = admin(995);
    await selectMockProvider(user);
    scriptTriage();

    await stack.http.queryOk(AI_TRIAGE.qualifiedName, TRIAGE_INPUT, user);

    expect(mockProvider.requests.at(-1)?.signal).toBeInstanceOf(AbortSignal);
  });

  test("the result carries the provenance ids of the call and the prompt revision used", async () => {
    const user = admin(930);
    await selectMockProvider(user);
    await stack.http.writeOk(
      "prompt-store:write:edit",
      { promptKey: "ai-triage:system", content: "REVISED TRIAGE PROMPT" },
      user,
    );
    scriptTriage();

    const result = await stack.http.queryOk<{
      callId?: string;
      runId?: string;
      promptRevision?: number;
    }>(AI_TRIAGE.qualifiedName, TRIAGE_INPUT, user);

    const events = await Array.fromAsync(streamAllEventsByType(db, "ai-call"));
    const callEvent = events.find((e) => e.tenantId === user.tenantId);
    expect(result.callId).toEqual(expect.any(String));
    expect(result.callId).toBe(callEvent?.aggregateId);
    expect(result.runId).toBe(result.callId);
    expect(result.promptRevision).toBe(1);
  });

  test("no store revision → no promptRevision on the result", async () => {
    const user = admin(931);
    await selectMockProvider(user);
    scriptTriage();

    const result = await stack.http.queryOk<{ callId?: string; promptRevision?: number }>(
      AI_TRIAGE.qualifiedName,
      TRIAGE_INPUT,
      user,
    );

    expect(result.callId).toEqual(expect.any(String));
    expect(result.promptRevision).toBeUndefined();
  });

  test("store empty for the tenant → falls back to the code default", async () => {
    const user = admin(902);
    await selectMockProvider(user);
    scriptTriage();

    await stack.http.queryOk(AI_TRIAGE.qualifiedName, TRIAGE_INPUT, user);

    expect(mockProvider.requests).toHaveLength(1);
    expect(mockProvider.requests[0]?.cacheable[0]?.content).toBe(TRIAGE_SYSTEM_DEFAULT);
  });
});

describe("an app sets its own default triage prompt", () => {
  test("a tenant without a revision gets the app's prompt, a revision still wins", async () => {
    const appStack = await setupTriageStack(
      createAiTriageFeature({ defaultSystemPrompt: "APP DEFAULT PROMPT" }),
    );
    try {
      const user = admin(903);
      await selectMockProvider(user, appStack);
      scriptTriage();
      await appStack.http.queryOk(AI_TRIAGE.qualifiedName, TRIAGE_INPUT, user);
      expect(mockProvider.requests.at(-1)?.cacheable[0]?.content).toBe("APP DEFAULT PROMPT");

      await appStack.http.writeOk(
        "prompt-store:write:edit",
        { promptKey: "ai-triage:system", content: "TENANT PROMPT" },
        user,
      );
      scriptTriage();
      await appStack.http.queryOk(AI_TRIAGE.qualifiedName, TRIAGE_INPUT, user);
      expect(mockProvider.requests.at(-1)?.cacheable[0]?.content).toBe("TENANT PROMPT");
    } finally {
      await appStack.cleanup();
    }
  });
});

describe("ai-triage registers its prompt", () => {
  test("the system prompt is listed for editing before any revision exists", async () => {
    const user = admin(913);

    const { rows } = await stack.http.queryOk<{
      rows: readonly { promptKey: string; revision: number }[];
    }>("prompt-store:query:keys", {}, user);

    expect(rows).toContainEqual(
      expect.objectContaining({ promptKey: "ai-triage:system", revision: 0 }),
    );
  });
});

describe("ai-triage applies the model settings of its prompt revision", () => {
  test("revision maxTokens and effort overrule the payload maxTokens the provider sees", async () => {
    const user = admin(942);
    await selectMockProvider(user);
    await stack.http.writeOk(
      "prompt-store:write:edit",
      {
        promptKey: "ai-triage:system",
        content: "SETTINGS PROMPT",
        providerId: "mock",
        model: "mock",
        effort: "low",
        maxTokens: 321,
      },
      user,
    );
    scriptTriage();

    await stack.http.queryOk(AI_TRIAGE.qualifiedName, { ...TRIAGE_INPUT, maxTokens: 999 }, user);

    expect(mockProvider.requests).toHaveLength(1);
    expect(mockProvider.requests[0]?.maxTokens).toBe(321);
    expect(mockProvider.requests[0]?.effort).toBe("low");
  });

  test("no revision → the payload maxTokens stays the request value", async () => {
    const user = admin(952);
    await selectMockProvider(user);
    scriptTriage();

    await stack.http.queryOk(AI_TRIAGE.qualifiedName, { ...TRIAGE_INPUT, maxTokens: 999 }, user);

    expect(mockProvider.requests[0]?.maxTokens).toBe(999);
  });
});

describe("ai-triage feature contract (dispatcher-level)", () => {
  test("plain user without admin role → access denied", async () => {
    const user = createTestUser({ id: 914, tenantId: testTenantId(914), roles: ["User"] });
    const res = await stack.http.query(AI_TRIAGE.qualifiedName, TRIAGE_INPUT, user);
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.status).toBeLessThan(500);
    expect(mockProvider.requests).toHaveLength(0);
  });

  // The pure handler allows an empty catalogue; the dispatcher schema has to
  // agree, or the caller is back to losing the classification.
  test("empty catalogue passes the schema and still classifies", async () => {
    const user = admin(916);
    await selectMockProvider(user);
    scriptTriage();

    const result = await stack.http.queryOk<{ type: string; category?: string }>(
      AI_TRIAGE.qualifiedName,
      { ...TRIAGE_INPUT, availableActions: [] },
      user,
    );

    expect(result.type).toBe("triage");
    expect(mockProvider.requests).toHaveLength(1);
  });

  test("invalid payload → schema rejection before any provider call", async () => {
    const user = admin(915);
    await selectMockProvider(user);
    const res = await stack.http.query(AI_TRIAGE.qualifiedName, { bogus: true }, user);
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(mockProvider.requests).toHaveLength(0);
  });
});

describe("ai-triage vocabulary travels in the request, not in the prompt revision", () => {
  test("a tenant revision stays verbatim while the tool schema carries the caller's vocabulary", async () => {
    const user = admin(961);
    await selectMockProvider(user);
    await stack.http.writeOk(
      "prompt-store:write:edit",
      { promptKey: "ai-triage:system", content: "TENANT-OWN PROMPT" },
      user,
    );
    scriptTriage();

    await stack.http.queryOk(
      AI_TRIAGE.qualifiedName,
      {
        ...TRIAGE_INPUT,
        categories: [
          { value: "maintenance", description: "Something is broken." },
          { value: "billing", description: "Invoices and payments." },
        ],
      },
      user,
    );

    const request = mockProvider.requests.at(-1);
    expect(request?.cacheable[0]?.content).toBe("TENANT-OWN PROMPT");
    const properties = z
      .record(z.string(), z.record(z.string(), z.unknown()))
      .parse(request?.tools?.find((t) => t.name === "triage_message")?.inputSchema["properties"]);
    expect(properties["category"]?.["enum"]).toEqual(["maintenance", "billing"]);
    expect(properties["category"]?.["description"]).toContain("- billing: Invoices and payments.");
    expect(properties["sentiment"]?.["description"]).toContain("- angry: openly hostile");
    expect(properties["urgency"]?.["description"]).toContain("- high: a named deadline");
  });
});
