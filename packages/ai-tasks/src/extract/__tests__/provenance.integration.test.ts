// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
// An ai-call provenance event appears for BOTH a
// query-handler call (ai-tasks extract, which writes no events of its own) and a
// write-handler call, without either consumer wiring anything for it. The
// recording happens once, at ai-foundation's provider chokepoint
// (buildFromPlugin) — this test proves the wiring reaches every caller, not
// just the ones that were built after this feature existed.
//
// Real Postgres + real dispatcher (setupTestStack, HTTP-shaped calls) —
// same harness as ai-foundation.integration.test.ts, extended with
// prompt-store + ai-extract so the query-handler path is the real one, not
// a stand-in.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import {
  aiFoundationFeature,
  createLLMProviderForTenant,
  type LLMProviderPlugin,
  singleModelPlugin,
} from "@cosmicdrift/kumiko-ai-foundation";
import {
  ConfigHandlers,
  configValuesTable,
  createConfigAccessorFactory,
  createConfigFeature,
  createConfigResolver,
} from "@cosmicdrift/kumiko-bundled-features/config";
import {
  createSecretsContext,
  createSecretsFeature,
  tenantSecretsTable,
} from "@cosmicdrift/kumiko-bundled-features/secrets";
import { createTenantFeature, tenantEntity } from "@cosmicdrift/kumiko-bundled-features/tenant";
import { setupAppTestStack } from "@cosmicdrift/kumiko-dev-server/testing";
import {
  buildEntityTable,
  createEventStoreExecutor,
  selectMany,
} from "@cosmicdrift/kumiko-framework/db";
import {
  createEntity,
  createTextField,
  defineFeature,
  defineWriteHandler,
} from "@cosmicdrift/kumiko-framework/engine";
import { streamAllEventsByType } from "@cosmicdrift/kumiko-framework/event-store";
import { createEnvMasterKeyProvider } from "@cosmicdrift/kumiko-framework/secrets";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { promptStoreFeature, promptTemplateVersionEntity } from "@cosmicdrift/kumiko-prompt-store";
import {
  createMutableMasterKeyProvider,
  createTestEnvelopeCipher,
  type MutableMasterKeyProvider,
} from "@cosmicdrift/kumiko-testing/helpers";
import {
  type TestStack,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import { AI_EXTRACT, aiExtractFeature } from "../feature.ts";

const PROMPT_MARKER = "SECRET-PROMPT-TEXT-must-not-leak-into-provenance";
const AI_CALL_AGGREGATE_TYPE = "ai-call";
const SECOND_CONSUMER_QN = "test-provenance-consumer:write:call-llm";
const THROWING_CONSUMER_QN = "test-provenance-consumer:write:call-llm-then-throw";

// Business write the throwing handler makes via ctx.db (tx-bound) before it
// throws — proves the handler's own transaction actually rolled back, not
// just that some event happened to exist.
const throwProbeEntity = createEntity({
  name: "throw-probe",
  table: "test_provenance_throw_probe",
  fields: { marker: createTextField({ required: true, personal: false, reason: "test_fixture" }) },
});
const throwProbeTable = buildEntityTable(throwProbeEntity);

const mockLlmFeature = defineFeature("test-provenance-llm", (r) => {
  r.requires({ features: ["ai-foundation"] });
  const plugin: LLMProviderPlugin = singleModelPlugin({
    id: "mock",
    displayName: "Mock",
    capabilities: {
      efforts: [],
      maxOutputTokens: 64_000,
      maxNonStreamingOutputTokens: 64_000,
      inputMimeTypes: [],
      toolUse: true,
      forcedToolChoice: false,
      streaming: false,
    },
    chat: async () => ({
      text: "",
      toolCalls: [{ id: "toolu_1", name: "extract_data", input: { field: "value" } }],
      usage: { inputTokens: 12, outputTokens: 3 },
      stopReason: "tool_use" as const,
      respondedModel: "mock-model-v1",
    }),
  });
  r.applyExtension({ name: "llmProvider", entity: "mock", ...plugin });
});

// A second, deliberately unrelated consumer — proves the provenance wiring
// lives at the provider chokepoint, not something ai-extract itself does.
const secondConsumerFeature = defineFeature("test-provenance-consumer", (r) => {
  r.requires({ features: ["config"] });
  r.requires({ features: ["secrets"] });
  r.entity(throwProbeEntity);
  r.writeHandler(
    defineWriteHandler({
      name: "call-llm",
      schema: z.object({}),
      access: { roles: ["TenantAdmin", "SystemAdmin"] },
      handler: async (event, ctx) => {
        const provider = await createLLMProviderForTenant(
          ctx,
          event.user.tenantId,
          SECOND_CONSUMER_QN,
        );
        await provider.chat({ cacheable: [], messages: [] });
        return { isSuccess: true, data: {} };
      },
    }),
  );
  r.writeHandler(
    defineWriteHandler({
      name: "call-llm-then-throw",
      schema: z.object({}),
      access: { roles: ["TenantAdmin", "SystemAdmin"] },
      handler: async (event, ctx) => {
        const provider = await createLLMProviderForTenant(
          ctx,
          event.user.tenantId,
          THROWING_CONSUMER_QN,
        );
        await provider.chat({ cacheable: [], messages: [] });
        const crud = createEventStoreExecutor(throwProbeTable, throwProbeEntity, {
          entityName: "throw-probe",
        });
        // Positive control: one row via the same tx-bound ctx.db as the
        // event's old path, one via ctx.db.outsideTransaction — proves absence
        // means "rolled back", not "create() silently failed".
        await crud.create({ marker: "inside-tx" }, event.user, ctx.db);
        if (ctx.db.outsideTransaction === undefined)
          throw new Error("no ctx.db.outsideTransaction");
        await crud.create({ marker: "outside-tx" }, event.user, ctx.db.outsideTransaction);
        throw new Error("deliberate failure after the chat call");
      },
    }),
  );
});

let stack: TestStack;
let providerRef: MutableMasterKeyProvider;

const testEncryptionKey = randomBytes(32).toString("base64");

beforeAll(async () => {
  const encryption = createTestEnvelopeCipher(testEncryptionKey);
  const resolver = createConfigResolver({ cipher: encryption });

  const initialKp = createEnvMasterKeyProvider({
    env: {
      KUMIKO_SECRETS_MASTER_KEY_V1: randomBytes(32).toString("base64"),
      KUMIKO_SECRETS_MASTER_KEY_CURRENT_VERSION: "1",
    },
  });
  providerRef = createMutableMasterKeyProvider(initialKp);

  stack = await setupAppTestStack(
    [
      createConfigFeature(),
      createTenantFeature(),
      createSecretsFeature(),
      promptStoreFeature,
      aiFoundationFeature,
      mockLlmFeature,
      aiExtractFeature,
      secondConsumerFeature,
    ],
    {
      includeBundled: false,
      masterKeyProvider: providerRef,
      extraContext: ({ db, registry }) => ({
        configResolver: resolver,
        configEncryption: encryption,
        configAccessorFactory: createConfigAccessorFactory(registry, resolver),
        secrets: createSecretsContext({ db, registry, masterKeyProvider: providerRef }),
      }),
    },
  );

  await unsafeCreateEntityTable(stack.db, tenantEntity);
  await unsafeCreateEntityTable(stack.db, throwProbeEntity);
  await unsafePushTables(stack.db, {
    configValuesTable,
    tenant_secrets: tenantSecretsTable,
    ai_prompt_template_versions: buildEntityTable(promptTemplateVersionEntity),
  });
});

afterAll(async () => {
  await stack.cleanup();
});

function adminFor(tenantNumber: number) {
  return createTestUser({
    id: tenantNumber,
    tenantId: testTenantId(tenantNumber),
    roles: ["TenantAdmin", "SystemAdmin"],
  });
}

async function setConfig(admin: ReturnType<typeof adminFor>, key: string, value: unknown) {
  await stack.http.writeOk(ConfigHandlers.set, { key, value }, admin);
}

describe("ai-call provenance — zero consumer wiring", () => {
  test("a query-handler call (ai-extract) and a write-handler call both record an ai-call event", async () => {
    const admin = adminFor(901);
    await setConfig(admin, "ai-foundation:config:text-connection", "mock");

    const extracted = await stack.http.queryOk<{ callId?: string; runId?: string }>(
      AI_EXTRACT.qualifiedName,
      {
        outputSchema: { type: "object", properties: { field: { type: "string" } } },
        instructions: `Extract the field. Context marker: ${PROMPT_MARKER}`,
        text: "the document says field=value",
      },
      admin,
    );
    await stack.http.writeOk(SECOND_CONSUMER_QN, {}, admin);

    const events = await Array.fromAsync(streamAllEventsByType(stack.db, AI_CALL_AGGREGATE_TYPE));
    const tenantEvents = events.filter((e) => e.tenantId === admin.tenantId);

    expect(tenantEvents).toHaveLength(2);
    const extractEvent = tenantEvents.find(
      (e) => e.payload["handlerName"] === AI_EXTRACT.qualifiedName,
    );
    expect(extracted.callId).toEqual(expect.any(String));
    expect(extracted.callId).toBe(extractEvent?.aggregateId);
    // Outside a withAiRun scope a call is its own run.
    expect(extracted.runId).toBe(extracted.callId);
    const handlerNames = tenantEvents.map((e) => e.payload["handlerName"]);
    expect(handlerNames).toContain(AI_EXTRACT.qualifiedName);
    expect(handlerNames).toContain(SECOND_CONSUMER_QN);

    for (const event of tenantEvents) {
      expect(event.payload["providerId"]).toBe("mock");
      expect(event.payload["stopReason"]).toBe("tool_use");
    }

    // Content-free: the instructions text (carrying the secret marker) never
    // reaches the append-only event store, only hashes of it.
    expect(JSON.stringify(tenantEvents)).not.toContain(PROMPT_MARKER);
  });

  test("a write handler that throws after the chat call still records the provenance event, even though its own transactional write rolls back", async () => {
    const admin = adminFor(902);
    await setConfig(admin, "ai-foundation:config:text-connection", "mock");

    const res = await stack.http.write(THROWING_CONSUMER_QN, {}, admin);
    expect(res.status).toBeGreaterThanOrEqual(400);

    // The tx-bound probe row rolled back with the failed handler; the
    // outside-tx probe row (the same shape) survives — a broken/no-op
    // create() would leave both absent, so this proves rollback, not silence.
    const probeRows = await selectMany(stack.db, throwProbeTable);
    const markers = probeRows.map((row) => row.marker);
    expect(markers).toEqual(["outside-tx"]);

    // The provenance event, written via ctx.db.outsideTransaction, survives
    // that same rollback.
    const events = await Array.fromAsync(streamAllEventsByType(stack.db, AI_CALL_AGGREGATE_TYPE));
    const tenantEvents = events.filter((e) => e.tenantId === admin.tenantId);
    expect(tenantEvents).toHaveLength(1);
    expect(tenantEvents[0]?.payload["handlerName"]).toBe(THROWING_CONSUMER_QN);
  });
});
