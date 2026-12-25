// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
// Consumer-widened caller roles: `createAiAgentFeature({ additionalCallerRoles: ["Editor"] })`
// lets an Editor-only user use turns, conversations and their own permission rules over the real
// HTTP + SSE surface, while the tenant-wide rule scope stays admin-only.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
import {
  AGENT_REASONS,
  ATTACH_QN,
  ATTACHMENT_STATUS_QN,
  aiAgentAttachmentEntity,
  aiAgentConversationEntity,
  aiAgentPermissionEntity,
  aiAgentToolCallEntity,
  aiAgentTurnEntity,
  CONVERSATION_LIST_QN,
  createAiAgentAttachmentsFeature,
  createAiAgentFeature,
  PERMISSION_LIST_QN,
  SET_PERMISSION_QN,
  SPEECH_POLICY_QN,
  TRANSCRIBE_POLICY_QN,
  TURN_LIST_QN,
} from "@cosmicdrift/kumiko-ai-agent";
import {
  aiFoundationFeature,
  createMockProvider,
  type LLMProviderPlugin,
  type MockProvider,
  singleModelPlugin,
} from "@cosmicdrift/kumiko-ai-foundation";
import { createCapCounterFeature } from "@cosmicdrift/kumiko-bundled-features/cap-counter";
import {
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
import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { createInMemoryFileProvider } from "@cosmicdrift/kumiko-framework/files";
import { createEnvMasterKeyProvider } from "@cosmicdrift/kumiko-framework/secrets";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { promptStoreFeature, promptTemplateVersionEntity } from "@cosmicdrift/kumiko-prompt-store";
import {
  createMutableMasterKeyProvider,
  createTestEnvelopeCipher,
} from "@cosmicdrift/kumiko-testing/helpers";
import {
  type TestStack,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import { selectMockProviderOn, streamTurnsOn } from "./attachment-stack-helpers.ts";

const EDITOR = "Editor";
const AUDITOR = "Auditor";
const PINGTEST_FEATURE = "pingtest";
const PING_QN = `${PINGTEST_FEATURE}:query:ping`;

const pingtestFeature = defineFeature(PINGTEST_FEATURE, (r) => {
  r.queryHandler({
    name: "ping",
    schema: z.object({}),
    handler: async () => ({ ok: true }),
    access: { roles: ["User", "TenantAdmin", EDITOR, AUDITOR] },
    description: "Ping.",
  });
});

const mockProvider: MockProvider = createMockProvider();

const mockProviderFeature = defineFeature("test-llm-mock", (r) => {
  r.requires({ features: ["ai-foundation"] });
  const plugin: LLMProviderPlugin = singleModelPlugin(mockProvider);
  r.applyExtension({ name: "llmProvider", entity: "mock", ...plugin });
});

async function buildCallerRolesTestStack(): Promise<TestStack> {
  const encryption = createTestEnvelopeCipher(randomBytes(32).toString("base64"));
  const resolver = createConfigResolver({ cipher: encryption });

  const initialKp = createEnvMasterKeyProvider({
    env: {
      KUMIKO_SECRETS_MASTER_KEY_V1: randomBytes(32).toString("base64"),
      KUMIKO_SECRETS_MASTER_KEY_CURRENT_VERSION: "1",
    },
  });
  const providerRef = createMutableMasterKeyProvider(initialKp);

  const built = await setupAppTestStack(
    [
      createConfigFeature(),
      createTenantFeature(),
      createSecretsFeature(),
      createCapCounterFeature(),
      aiFoundationFeature,
      promptStoreFeature,
      createAiAgentFeature({ additionalCallerRoles: [EDITOR], additionalAdminRoles: [AUDITOR] }),
      createAiAgentAttachmentsFeature({ additionalCallerRoles: [EDITOR] }),
      pingtestFeature,
      mockProviderFeature,
    ],
    {
      includeBundled: false,
      masterKeyProvider: providerRef,
      files: { storageProvider: createInMemoryFileProvider() },
      extraContext: ({ db, registry }) => ({
        configResolver: resolver,
        configEncryption: encryption,
        configAccessorFactory: createConfigAccessorFactory(registry, resolver),
        secrets: createSecretsContext({ db, registry, masterKeyProvider: providerRef }),
      }),
    },
  );

  await unsafeCreateEntityTable(built.db, tenantEntity);
  await unsafeCreateEntityTable(built.db, aiAgentTurnEntity);
  await unsafeCreateEntityTable(built.db, aiAgentConversationEntity);
  await unsafeCreateEntityTable(built.db, aiAgentToolCallEntity);
  await unsafeCreateEntityTable(built.db, aiAgentPermissionEntity);
  await unsafeCreateEntityTable(built.db, aiAgentAttachmentEntity);
  await unsafeCreateEntityTable(built.db, promptTemplateVersionEntity, "prompt-template-version");
  await unsafePushTables(built.db, {
    configValuesTable,
    tenant_secrets: tenantSecretsTable,
  });
  return built;
}

let stack: TestStack;

beforeAll(async () => {
  stack = await buildCallerRolesTestStack();
});

afterAll(async () => {
  await stack.cleanup();
});

beforeEach(() => {
  mockProvider.reset();
});

function tenantUser(tenantNumber: number, userNumber: number, roles: readonly string[]) {
  return createTestUser({ id: userNumber, tenantId: testTenantId(tenantNumber), roles });
}

function tenantAdmin(tenantNumber: number) {
  return tenantUser(tenantNumber, 1, ["User", "TenantAdmin"]);
}

function editor(tenantNumber: number, userNumber: number) {
  return tenantUser(tenantNumber, userNumber, [EDITOR]);
}

function scriptAnswer(text: string) {
  mockProvider.script({
    text,
    toolCalls: [],
    usage: { inputTokens: 5, outputTokens: 5 },
    stopReason: "end_turn",
  });
}

describe("ai-agent additionalCallerRoles — an Editor-only user over real HTTP + SSE", () => {
  test("an Editor streams a turn and sees their own conversation, a second Editor does not", async () => {
    const TENANT = 48701;
    await selectMockProviderOn(stack, tenantAdmin(TENANT));
    const first = editor(TENANT, 11);
    const second = editor(TENANT, 12);
    const conversationId = randomUUID();
    scriptAnswer("Hello Editor.");

    const turns = await streamTurnsOn(stack, first, {
      conversationId,
      prompt: "Hi",
      context: { workspaceId: "ws-1", locale: "en" },
    });

    const answer = turns.at(-1)?.payload;
    expect(answer).toMatchObject({ kind: "text", text: "Hello Editor." });
    const ownList = await stack.http.queryOk<{ rows: readonly { readonly id: string }[] }>(
      CONVERSATION_LIST_QN,
      {},
      first,
    );
    expect(ownList.rows).toHaveLength(1);
    const foreignList = await stack.http.queryOk<{ rows: readonly { readonly id: string }[] }>(
      CONVERSATION_LIST_QN,
      {},
      second,
    );
    expect(foreignList.rows).toHaveLength(0);
  });

  test("an Editor sets a user-scoped rule and lists it, the tenant scope stays refused", async () => {
    const TENANT = 48702;
    const user = editor(TENANT, 13);

    await stack.http.writeOk(
      SET_PERMISSION_QN,
      { handlerQn: PING_QN, scope: "user", decision: "ask" },
      user,
    );

    const rules = await stack.http.queryOk<{
      readonly rows: readonly { readonly handlerQn: string; readonly scope: string }[];
    }>(PERMISSION_LIST_QN, {}, user);
    expect(rules.rows.map((row) => `${row.scope}:${row.handlerQn}`)).toEqual([`user:${PING_QN}`]);

    const rejection = await stack.http.writeErr(
      SET_PERMISSION_QN,
      { handlerQn: PING_QN, scope: "tenant", decision: "never" },
      user,
    );
    expect(rejection.details).toMatchObject({ reason: AGENT_REASONS.tenantScopeForbidden });
  });
});

describe("createAiAgentAttachmentsFeature additionalCallerRoles — an Editor-only user over real HTTP", () => {
  test("an Editor uploads a PDF, attaches it and reads its status; the policy queries answer for them", async () => {
    const TENANT = 48704;
    const user = editor(TENANT, 31);
    await selectMockProviderOn(stack, tenantAdmin(TENANT));
    const attachmentId = randomUUID();
    const conversationId = randomUUID();
    const formData = new FormData();
    formData.append(
      "file",
      new File([new Uint8Array(Buffer.from("%PDF-1.4\n%editor-fixture\n"))], "report.pdf", {
        type: "application/pdf",
      }),
    );
    formData.append("entityType", "ai-agent-attachment");
    formData.append("fieldName", "file");
    const upload = await stack.app.request("/api/files", {
      method: "POST",
      headers: { Authorization: `Bearer ${await stack.jwt.sign(user)}` },
      body: formData,
    });
    expect(upload.status).toBe(201);
    const { id: fileRefId } = z.object({ id: z.string() }).parse(await upload.json());

    await stack.http.writeOk(ATTACH_QN, { attachmentId, fileRefId, conversationId }, user);

    const status = await stack.http.queryOk<{
      readonly entries: readonly { readonly id: string }[];
    }>(ATTACHMENT_STATUS_QN, { attachmentIds: [attachmentId] }, user);
    expect(status.entries.map((entry) => entry.id)).toEqual([attachmentId]);
    expect(
      await stack.http.queryOk<{ enabled: boolean; streaming: boolean }>(
        TRANSCRIBE_POLICY_QN,
        {},
        user,
      ),
    ).toEqual({
      enabled: false,
      streaming: false,
    });
    expect(await stack.http.queryOk<{ enabled: boolean }>(SPEECH_POLICY_QN, {}, user)).toEqual({
      enabled: false,
    });
  });
});

describe("ai-agent additionalAdminRoles — an Auditor-only user over real HTTP", () => {
  test("an Auditor sets a tenant rule and sees other users' rules and turns, an Editor does not", async () => {
    const TENANT = 48703;
    await selectMockProviderOn(stack, tenantAdmin(TENANT));
    const owner = editor(TENANT, 21);
    const auditor = tenantUser(TENANT, 22, [AUDITOR]);
    await stack.http.writeOk(
      SET_PERMISSION_QN,
      { handlerQn: PING_QN, scope: "user", decision: "ask" },
      owner,
    );
    scriptAnswer("Hello.");
    await streamTurnsOn(stack, owner, {
      conversationId: randomUUID(),
      prompt: "Hi",
      context: { workspaceId: "ws-1", locale: "en" },
    });

    await stack.http.writeOk(
      SET_PERMISSION_QN,
      { handlerQn: PING_QN, scope: "tenant", decision: "never" },
      auditor,
    );
    const auditorRules = await stack.http.queryOk<{
      readonly rows: readonly { readonly handlerQn: string; readonly scope: string }[];
    }>(PERMISSION_LIST_QN, {}, auditor);
    expect(auditorRules.rows.map((row) => row.scope).sort()).toEqual(["tenant", "user"]);
    const auditorTurns = await stack.http.queryOk<{ readonly rows: readonly unknown[] }>(
      TURN_LIST_QN,
      {},
      auditor,
    );
    expect(auditorTurns.rows.length).toBeGreaterThan(0);

    const foreignEditor = editor(TENANT, 23);
    const editorRules = await stack.http.queryOk<{
      readonly rows: readonly { readonly scope: string }[];
    }>(PERMISSION_LIST_QN, {}, foreignEditor);
    expect(editorRules.rows.map((row) => row.scope)).toEqual(["tenant"]);
    const editorTurnsRejection = await stack.http.queryErr(TURN_LIST_QN, {}, foreignEditor);
    expect(editorTurnsRejection.httpStatus).toBe(403);
  });
});
