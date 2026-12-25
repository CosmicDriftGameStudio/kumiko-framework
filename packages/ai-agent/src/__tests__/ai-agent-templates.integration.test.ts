// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
// The assistant edits mail templates through the framework's template-resolver
// tools. Everything runs through the real stack: HTTP, the SSE turn stream, the write pipeline and the
// mock LLM provider; the template-resolver, renderer, delivery and document-designer are the real
// features.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
import {
  AGENT_REASONS,
  type AgentTurn,
  type AgentTurnPayload,
  AI_AGENT_MODE_CONFIG_KEY,
  APPROVE_QN,
  aiAgentTurnAggregateId,
  createAiAgentFeature,
  SET_PERMISSION_QN,
  TURN_LIST_QN,
  TURN_STREAM_QN,
} from "@cosmicdrift/kumiko-ai-agent";
import { aiFoundationFeature } from "@cosmicdrift/kumiko-ai-foundation";
import { aiProviderMockFeature, getMockProvider } from "@cosmicdrift/kumiko-ai-foundation/testing";
import { toolNameForQn } from "@cosmicdrift/kumiko-bundled-features/agent-tools";
import { createCapCounterFeature } from "@cosmicdrift/kumiko-bundled-features/cap-counter";
import {
  createChannelEmailFeature,
  createInMemoryTransport,
} from "@cosmicdrift/kumiko-bundled-features/channel-email";
import {
  ConfigHandlers,
  configValuesTable,
  createConfigAccessorFactory,
  createConfigFeature,
  createConfigResolver,
} from "@cosmicdrift/kumiko-bundled-features/config";
import {
  createDeliveryFeature,
  createDeliveryTestContext,
  deliveryAttemptsTable,
  notificationPreferencesTable,
} from "@cosmicdrift/kumiko-bundled-features/delivery";
import { createRendererFoundationFeature } from "@cosmicdrift/kumiko-bundled-features/renderer-foundation";
import { createRendererMailHtmlFeature } from "@cosmicdrift/kumiko-bundled-features/renderer-mail-html";
import {
  createSecretsContext,
  createSecretsFeature,
  tenantSecretsTable,
} from "@cosmicdrift/kumiko-bundled-features/secrets";
import {
  createTemplateResolverFeature,
  TemplateResolverHandlers,
  TemplateResolverQueries,
  type TemplateResourceRow,
  templateResourcesTable,
} from "@cosmicdrift/kumiko-bundled-features/template-resolver";
import {
  createTenantFeature,
  tenantMembershipsTable,
} from "@cosmicdrift/kumiko-bundled-features/tenant";
import { setupAppTestStack } from "@cosmicdrift/kumiko-dev-server/testing";
import { createDocumentDesignerFeature } from "@cosmicdrift/kumiko-document-designer";
import { generateToken } from "@cosmicdrift/kumiko-framework/api";
import { fetchOne } from "@cosmicdrift/kumiko-framework/db";
import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import {
  createFilesFeature,
  createInMemoryFileProvider,
} from "@cosmicdrift/kumiko-framework/files";
import { createEnvMasterKeyProvider } from "@cosmicdrift/kumiko-framework/secrets";
import { createTestUser, TestUsers, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { promptStoreFeature } from "@cosmicdrift/kumiko-prompt-store";
import { createLiveDispatcher } from "@cosmicdrift/kumiko-renderer/live";
import {
  buildMultipartBody,
  createMutableMasterKeyProvider,
  createTestEnvelopeCipher,
  patchFileInstanceofForBunTest,
} from "@cosmicdrift/kumiko-testing/helpers";
import { type TestStack, unsafePushTables } from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import { createAiAgentEditFeature } from "../edit/index.ts";
import { TemplateImportDraftQueries } from "../template-import/constants.ts";
import { type AgentStreamFrame, isAgentTurnFrame } from "../types.ts";

const LOCALE = "de";
const FREE_BODY =
  '<p>Hallo <span data-variable="name"></span></p><p>Zweiter Absatz</p><p>Dritter Absatz</p>';
const PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

const PATCH_TOOL = toolNameForQn(TemplateResolverHandlers.patchDraft);
const PUBLISH_TOOL = toolNameForQn(TemplateResolverHandlers.publish);
const SEND_TEST_TOOL = toolNameForQn(TemplateResolverHandlers.sendTest);

// An app resolver that answers only for its own handler: the built-in template notes must still apply to
// the template tools next to it.
const PROBE_QN = "notes-probe:write:probe:run";
const PROBE_TOOL = toolNameForQn(PROBE_QN);
let probeRuns = 0;

const probeFeature = defineFeature("notes-probe", (r) => {
  r.writeHandler({
    name: "probe:run",
    schema: z.object({}),
    access: { roles: ["TenantAdmin"] },
    description: "Runs the probe once.",
    handler: async () => {
      probeRuns += 1;
      return { isSuccess: true as const, data: {} };
    },
  });
});

const emailTransport = createInMemoryTransport();
const addressOf = (userId: string): string => `${userId}@preview.test`;

async function buildStack(): Promise<TestStack> {
  const encryption = createTestEnvelopeCipher(randomBytes(32).toString("base64"));
  const resolver = createConfigResolver({ cipher: encryption });
  const providerRef = createMutableMasterKeyProvider(
    createEnvMasterKeyProvider({
      env: {
        KUMIKO_SECRETS_MASTER_KEY_V1: randomBytes(32).toString("base64"),
        KUMIKO_SECRETS_MASTER_KEY_CURRENT_VERSION: "1",
      },
    }),
  );
  const built = await setupAppTestStack(
    [
      createFilesFeature(),
      createConfigFeature(),
      createTenantFeature(),
      createSecretsFeature(),
      createCapCounterFeature(),
      // A tenant row is served (and so rendered by send-test) only for a template listed here.
      createTemplateResolverFeature({
        tenantEditable: [
          { kind: "mail", slug: "agent-test-mail", access: { roles: ["SystemAdmin"] } },
        ],
      }),
      createRendererFoundationFeature(),
      createRendererMailHtmlFeature(),
      createDeliveryFeature(),
      createChannelEmailFeature({
        transport: emailTransport,
        resolveEmail: async (userId) => addressOf(userId),
      }),
      createDocumentDesignerFeature(),
      aiFoundationFeature,
      aiProviderMockFeature,
      promptStoreFeature,
      createAiAgentFeature({
        editEnabled: true,
        resolveToolCallNotes: (_ctx, _user, call) =>
          call.handlerQn === PROBE_QN ? { preview: { rows: [] } } : undefined,
      }),
      createAiAgentEditFeature(),
      probeFeature,
    ],
    {
      includeBundled: false,
      files: { storageProvider: createInMemoryFileProvider() },
      masterKeyProvider: providerRef,
      presets: ["template-resolver"],
      extraContext: (deps) => ({
        ...createDeliveryTestContext(deps),
        configResolver: resolver,
        configEncryption: encryption,
        configAccessorFactory: createConfigAccessorFactory(deps.registry, resolver),
        secrets: createSecretsContext({
          db: deps.db,
          registry: deps.registry,
          masterKeyProvider: providerRef,
        }),
      }),
    },
  );
  await unsafePushTables(built.db, {
    configValuesTable,
    tenant_secrets: tenantSecretsTable,
    tenant_memberships: tenantMembershipsTable,
    notificationPreferencesTable,
    deliveryAttemptsTable,
  });
  await built.http.writeOk(
    TemplateResolverHandlers.upsertSystem,
    {
      slug: "default",
      kind: "mail-layout",
      locale: LOCALE,
      content:
        "<mjml><mj-body><mj-section><mj-column><mj-text>SYSTEM_LAYOUT_MARKER</mj-text><mj-raw>{{{content}}}</mj-raw></mj-column></mj-section></mj-body></mjml>",
      contentFormat: "mjml",
      meta: {},
      variableSchema: {},
      linkedResources: {},
    },
    TestUsers.systemAdmin,
  );
  return built;
}

let stack: TestStack;

beforeAll(async () => {
  patchFileInstanceofForBunTest();
  stack = await buildStack();
});

afterAll(async () => {
  await stack.cleanup();
});

beforeEach(() => {
  emailTransport.sent.length = 0;
  probeRuns = 0;
});

type Admin = ReturnType<typeof adminOf>;

// German callers, so the preview rows read as the German editor shows them.
function adminOf(tenantNumber: number) {
  return createTestUser({
    id: tenantNumber,
    tenantId: testTenantId(tenantNumber),
    roles: ["User", "TenantAdmin"],
    locale: "de",
  });
}

// Template writes are SystemAdmin-only unless the app lists the template in tenantEditable.
function systemAdminOf(tenantNumber: number) {
  return createTestUser({
    id: tenantNumber,
    tenantId: testTenantId(tenantNumber),
    roles: ["User", "SystemAdmin"],
    locale: "de",
  });
}

const mockFor = (user: Admin) => getMockProvider(user.tenantId);

async function prepareAgent(user: Admin, mode: "approval" | "edit" = "approval") {
  mockFor(user).reset();
  await stack.http.writeOk(
    ConfigHandlers.set,
    { key: "ai-foundation:config:text-connection", value: "mock" },
    user,
  );
  await stack.http.writeOk(
    ConfigHandlers.set,
    { key: AI_AGENT_MODE_CONFIG_KEY, value: mode },
    user,
  );
}

type Blocks = {
  base: { scope: string; version: number };
  status: string;
  blocks: { id: string; type: string; text?: string; resource?: string }[];
  meta: Record<string, unknown>;
};

const blocksOf = (slug: string, user: Admin) =>
  stack.http.queryOk<Blocks>(
    TemplateResolverQueries.documentBlocks,
    { slug, kind: "mail", locale: LOCALE },
    user,
  );

async function seedTemplate(user: Admin, slug: string): Promise<string> {
  const created = await stack.http.writeOk<{ id: string }>(
    TemplateResolverHandlers.upsertTenant,
    {
      slug,
      kind: "mail",
      locale: LOCALE,
      content: FREE_BODY,
      contentFormat: "html",
      meta: { subject: "Hallo {{name}}" },
      variableSchema: { name: { type: "text", required: true, example: "Anna" } },
      status: "active",
    },
    user,
  );
  return created.id;
}

async function uploadLogo(user: Admin, templateId: string): Promise<void> {
  const token = await stack.jwt.sign(user);
  const form = new FormData();
  form.append(
    "file",
    new File([Buffer.from(PNG_BASE64, "base64")], "logo.png", { type: "image/png" }),
  );
  const { body, contentType } = await buildMultipartBody(form);
  const res = await stack.app.request("/api/files", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": contentType },
    body,
  });
  expect(res.status).toBe(201);
  const file = (await res.json()) as { id: string };
  await stack.http.writeOk(
    TemplateResolverHandlers.resourceUpload,
    { sourceFileRefId: file.id, templateId, key: "logo" },
    user,
  );
}

async function streamTurns(
  user: Admin,
  payload: Readonly<Record<string, unknown>>,
): Promise<readonly AgentTurn[]> {
  const authJwt = await stack.jwt.sign(user);
  const csrfToken = generateToken();
  const cookieHeader = `kumiko_auth=${authJwt}; kumiko_csrf=${csrfToken}`;
  const fetchImpl = (async (url: unknown, init?: RequestInit) =>
    stack.app.request(String(url), {
      ...(init ?? {}),
      headers: { ...(init?.headers ?? {}), Cookie: cookieHeader },
    })) as unknown as typeof fetch;
  const dispatcher = createLiveDispatcher({ fetch: fetchImpl, readCsrf: () => csrfToken });
  const turns: AgentTurn[] = [];
  for await (const turn of dispatcher.stream<AgentStreamFrame>(TURN_STREAM_QN, payload)) {
    if (isAgentTurnFrame(turn)) turns.push(turn);
  }
  return turns;
}

function payloadOf<K extends AgentTurnPayload["kind"]>(
  turn: AgentTurn | undefined,
  kind: K,
): Extract<AgentTurnPayload, { kind: K }> | undefined {
  if (turn?.payload.kind !== kind) return undefined;
  return turn.payload as Extract<AgentTurnPayload, { kind: K }>;
}

async function ask(user: Admin, conversationId: string, prompt: string) {
  const turns = await streamTurns(user, {
    conversationId,
    prompt,
    context: { workspaceId: "ws-1", locale: "de" },
  });
  const proposalTurn = turns.find((turn) => turn.payload.kind === "proposal");
  return {
    turns,
    proposalTurn,
    proposal: payloadOf(proposalTurn, "proposal"),
    proposalTurnId: aiAgentTurnAggregateId(user.tenantId, conversationId, proposalTurn?.seq ?? -1),
  };
}

type ApproveResult = { readonly results: readonly { toolCallId: string; ok: boolean }[] };

const approve = (user: Admin, conversationId: string, proposalTurnId: string) =>
  stack.http.writeOk<ApproveResult>(APPROVE_QN, { conversationId, proposalTurnId }, user);

// The persisted tool turn of an approved call, read back the way the history shows it.
async function toolTurnPayload(user: Admin, conversationId: string, handlerQn: string) {
  const result = await stack.http.queryOk<{
    rows: readonly { conversationId: string; kind: string; payload: string }[];
  }>(TURN_LIST_QN, {}, user);
  const payloads = result.rows
    .filter((row) => row.conversationId === conversationId && row.kind === "tool")
    // Parse boundary: this JSON is our own persisted AgentTurnPayload.
    .map((row) => JSON.parse(row.payload) as AgentTurnPayload)
    .flatMap((payload) =>
      payload.kind === "tool" && payload.handlerQn === handlerQn ? [payload] : [],
    );
  return payloads.at(-1);
}

const toolTurnsOf = (turns: readonly AgentTurn[], handlerQn: string) =>
  turns.flatMap((turn) =>
    turn.payload.kind === "tool" && turn.payload.handlerQn === handlerQn ? [turn.payload] : [],
  );

const patchInput = (slug: string, base: Blocks["base"], ops: readonly unknown[]) => ({
  slug,
  kind: "mail",
  locale: LOCALE,
  base,
  ops,
});

describe("ai-agent template tools: patch, publish, test mail", () => {
  test("a logo goes in as a draft right away, the active version stays", async () => {
    const user = systemAdminOf(76301);
    const slug = "agent-logo";
    await prepareAgent(user);
    const templateId = await seedTemplate(user, slug);
    await uploadLogo(user, templateId);
    const before = await blocksOf(slug, user);

    mockFor(user).scriptToolCall(
      PATCH_TOOL,
      patchInput(slug, before.base, [
        { op: "insertBlock", after: null, block: { type: "image", resource: "logo", alt: "Logo" } },
      ]),
    );
    const { turns, proposal } = await ask(user, randomUUID(), "Setz unser Logo oben ein");

    expect(proposal).toBeUndefined();
    const patched = toolTurnsOf(turns, TemplateResolverHandlers.patchDraft);
    expect(patched.map((turn) => turn.ok)).toEqual([true]);

    const after = await blocksOf(slug, user);
    expect(after.status).toBe("draft");
    expect(after.blocks[0]).toMatchObject({ type: "image", resource: "logo" });
    const stored = await fetchOne<TemplateResourceRow>(stack.db, templateResourcesTable, {
      id: templateId,
    });
    expect(stored?.status).toBe("active");
    expect(stored?.content).toBe(FREE_BODY);
    expect(stored?.draft).toContain("data-resource");
  });

  test("a new subject is a draft right away, publishing it needs its own confirmation with the rendered subject", async () => {
    const user = systemAdminOf(76302);
    const slug = "agent-subject";
    await prepareAgent(user);
    await seedTemplate(user, slug);
    const before = await blocksOf(slug, user);

    mockFor(user).scriptToolCall(
      PATCH_TOOL,
      patchInput(slug, before.base, [
        { op: "setMeta", meta: { subject: "Willkommen bei uns, {{name}}" } },
      ]),
    );
    const conversationId = randomUUID();
    const patch = await ask(user, conversationId, "Ändere den Betreff");
    expect(patch.proposal).toBeUndefined();

    // The id the publish call needs is the one the patch tool returned.
    const patched = await toolTurnPayload(
      user,
      conversationId,
      TemplateResolverHandlers.patchDraft,
    );
    expect(patched?.ok).toBe(true);
    const draftId = (patched?.data as { id?: string } | undefined)?.id;
    expect(typeof draftId).toBe("string");
    expect((await blocksOf(slug, user)).status).toBe("draft");
    const found = await stack.http.queryOk<{
      slug: string;
      locale: string;
      content: string;
      status: string;
    } | null>(TemplateImportDraftQueries.findTemplate, { id: draftId }, user);
    expect(found).toMatchObject({ slug, locale: LOCALE, status: "draft" });
    expect(typeof found?.content).toBe("string");

    mockFor(user).scriptToolCall(PUBLISH_TOOL, { id: draftId });
    const publish = await ask(user, conversationId, "Veröffentliche es");
    expect(publish.proposal?.calls).toHaveLength(1);
    const call = publish.proposal?.calls[0];
    expect(call?.handlerQn).toBe(TemplateResolverHandlers.publish);
    expect(call?.consequence?.kinds).toEqual(["irreversible"]);
    expect(call?.consequence?.edit).toEqual({
      label: "ai-agent:template.publish.edit",
      screenId: "mail-editor",
      params: { slug, locale: LOCALE },
    });
    expect(call?.preview?.rows[0]).toEqual({
      heading: "Betreff",
      body: "Willkommen bei uns, Anna",
    });
    expect((await blocksOf(slug, user)).status).toBe("draft");

    const approved = await approve(user, conversationId, publish.proposalTurnId);
    expect(approved.results.map((result) => result.ok)).toEqual([true]);
    const published = await blocksOf(slug, user);
    expect(published.status).toBe("active");
    expect(published.meta["subject"]).toBe("Willkommen bei uns, {{name}}");
  });

  test("a test mail goes to the caller's own address after approval", async () => {
    const user = systemAdminOf(76303);
    const slug = "agent-test-mail";
    await prepareAgent(user);
    await seedTemplate(user, slug);

    mockFor(user).scriptToolCall(SEND_TEST_TOOL, { slug, locale: LOCALE });
    const conversationId = randomUUID();
    const { proposal, proposalTurnId } = await ask(
      user,
      conversationId,
      "Schick mir eine Testmail",
    );
    expect(proposal?.calls[0]?.handlerQn).toBe(TemplateResolverHandlers.sendTest);
    expect(emailTransport.sent).toHaveLength(0);

    const approved = await approve(user, conversationId, proposalTurnId);
    expect(approved.results.map((result) => result.ok)).toEqual([true]);
    expect(emailTransport.sent.map((message) => message.to)).toEqual([addressOf(user.id)]);
  });

  test("a patch that removes a required placeholder fails in the tool turn and writes nothing", async () => {
    const user = systemAdminOf(76304);
    const slug = "agent-placeholder";
    await prepareAgent(user);
    await seedTemplate(user, slug);
    const before = await blocksOf(slug, user);

    mockFor(user).scriptToolCall(
      PATCH_TOOL,
      patchInput(slug, before.base, [
        { op: "removeBlock", blockId: "b0" },
        { op: "setMeta", meta: { subject: "Fest" } },
      ]),
    );
    const conversationId = randomUUID();
    const { turns, proposal } = await ask(user, conversationId, "Lösch den ersten Absatz");

    expect(proposal).toBeUndefined();
    const failed = toolTurnsOf(turns, TemplateResolverHandlers.patchDraft).at(-1);
    expect(failed?.ok).toBe(false);
    expect(failed?.errorCode).toBe("validation_error");
    expect(failed?.errorFieldCode).toBe("required_placeholder_removed");
    expect(failed?.errorI18nKey).toBe("templateResolver.errors.patch.requiredPlaceholderRemoved");
    expect(failed?.errorParams?.["names"]).toEqual(expect.any(String));
    const after = await blocksOf(slug, user);
    expect(after.status).toBe("active");
    expect(after.base.version).toBe(before.base.version);
  });

  test("a patch against an outdated base is a version conflict in the tool turn and writes nothing", async () => {
    const user = systemAdminOf(76305);
    const slug = "agent-conflict";
    await prepareAgent(user);
    await seedTemplate(user, slug);
    const stale = (await blocksOf(slug, user)).base;
    await stack.http.writeOk(
      TemplateResolverHandlers.patchDraft,
      patchInput(slug, stale, [
        { op: "replaceText", blockId: "b1", find: "Zweiter", replace: "Geänderter" },
      ]),
      user,
    );
    const afterOther = await blocksOf(slug, user);

    mockFor(user).scriptToolCall(
      PATCH_TOOL,
      patchInput(slug, stale, [{ op: "removeBlock", blockId: "b2" }]),
    );
    const conversationId = randomUUID();
    const { turns, proposal } = await ask(user, conversationId, "Lösch den dritten Absatz");
    expect(proposal).toBeUndefined();
    const failed = toolTurnsOf(turns, TemplateResolverHandlers.patchDraft).at(-1);
    expect(failed?.ok).toBe(false);
    expect(JSON.stringify(failed)).toContain("version_conflict");
    const after = await blocksOf(slug, user);
    expect(after.base.version).toBe(afterOther.base.version);
    expect(after.blocks).toHaveLength(3);
  });

  test("a step that runs at once takes the record id of an earlier step that ran at once", async () => {
    const user = systemAdminOf(76310);
    await prepareAgent(user);
    await seedTemplate(user, "agent-first");
    await seedTemplate(user, "agent-second");
    const firstBefore = await blocksOf("agent-first", user);
    const secondBefore = await blocksOf("agent-second", user);

    mockFor(user).script({
      text: "",
      toolCalls: [
        {
          id: "toolu_first",
          name: PATCH_TOOL,
          input: patchInput("agent-first", firstBefore.base, [
            { op: "setMeta", meta: { subject: "First {{name}}" } },
          ]),
        },
        {
          id: "toolu_second",
          name: PATCH_TOOL,
          input: patchInput("agent-second", secondBefore.base, [
            { op: "setMeta", meta: { subject: "$step1.id" } },
          ]),
        },
      ],
      usage: { inputTokens: 0, outputTokens: 0 },
      stopReason: "tool_use",
    });
    const { turns, proposal } = await ask(user, randomUUID(), "Patch both");

    expect(proposal).toBeUndefined();
    const patched = toolTurnsOf(turns, TemplateResolverHandlers.patchDraft);
    expect(patched.map((turn) => turn.ok)).toEqual([true, true]);
    const firstDraftId = (patched[0]?.data as { id?: string } | undefined)?.id;
    expect(typeof firstDraftId).toBe("string");
    expect((await blocksOf("agent-second", user)).meta["subject"]).toBe(firstDraftId);
  });

  test("a patch and the publish of its result in one answer: the patch runs at once, the proposal holds publish with the draft id", async () => {
    const user = systemAdminOf(76306);
    const slug = "agent-plan";
    await prepareAgent(user);
    await seedTemplate(user, slug);
    const before = await blocksOf(slug, user);

    mockFor(user).script({
      text: "",
      toolCalls: [
        {
          id: "toolu_plan_patch",
          name: PATCH_TOOL,
          input: patchInput(slug, before.base, [
            { op: "setMeta", meta: { subject: "Neu {{name}}" } },
          ]),
        },
        { id: "toolu_plan_publish", name: PUBLISH_TOOL, input: { id: "$step1.id" } },
      ],
      usage: { inputTokens: 0, outputTokens: 0 },
      stopReason: "tool_use",
    });
    const conversationId = randomUUID();
    const { turns, proposal, proposalTurnId } = await ask(
      user,
      conversationId,
      "Ändere den Betreff und veröffentliche",
    );

    const patched = toolTurnsOf(turns, TemplateResolverHandlers.patchDraft);
    expect(patched.map((turn) => turn.ok)).toEqual([true]);
    const draftId = (patched[0]?.data as { id?: string } | undefined)?.id;
    expect(typeof draftId).toBe("string");
    expect(proposal?.calls.map((call) => call.handlerQn)).toEqual([
      TemplateResolverHandlers.publish,
    ]);
    expect(proposal?.calls[0]?.input).toEqual({ id: draftId });
    expect(proposal?.calls[0]?.consequence?.kinds).toEqual(["irreversible"]);
    expect(proposal?.calls[0]?.preview?.rows[0]).toEqual({ heading: "Betreff", body: "Neu Anna" });
    expect((await blocksOf(slug, user)).status).toBe("draft");

    const approved = await approve(user, conversationId, proposalTurnId);
    expect(approved.results.map((result) => result.ok)).toEqual([true]);
    const published = await blocksOf(slug, user);
    expect(published.status).toBe("active");
    expect(published.meta["subject"]).toBe("Neu {{name}}");
  });

  test("a referenced patch that fails ends the turn with step_reference_invalid and no proposal", async () => {
    const user = systemAdminOf(76310);
    const slug = "agent-plan-conflict";
    await prepareAgent(user);
    await seedTemplate(user, slug);
    const stale = (await blocksOf(slug, user)).base;
    await stack.http.writeOk(
      TemplateResolverHandlers.patchDraft,
      patchInput(slug, stale, [
        { op: "replaceText", blockId: "b1", find: "Zweiter", replace: "Geänderter" },
      ]),
      user,
    );
    const afterOther = await blocksOf(slug, user);

    mockFor(user).script({
      text: "",
      toolCalls: [
        {
          id: "toolu_conflict_patch",
          name: PATCH_TOOL,
          input: patchInput(slug, stale, [{ op: "removeBlock", blockId: "b2" }]),
        },
        { id: "toolu_conflict_publish", name: PUBLISH_TOOL, input: { id: "$step1.id" } },
      ],
      usage: { inputTokens: 0, outputTokens: 0 },
      stopReason: "tool_use",
    });
    const { turns, proposal } = await ask(user, randomUUID(), "Ändere und veröffentliche");

    expect(proposal).toBeUndefined();
    expect(toolTurnsOf(turns, TemplateResolverHandlers.patchDraft).map((turn) => turn.ok)).toEqual([
      false,
    ]);
    expect(turns.map((turn) => turn.payload)).toContainEqual(
      expect.objectContaining({ kind: "error", reason: AGENT_REASONS.stepReferenceInvalid }),
    );
    const after = await blocksOf(slug, user);
    expect(after.base.version).toBe(afterOther.base.version);
    expect(after.status).toBe("draft");
  });
});

describe("ai-agent template tools without tenantEditable", () => {
  test("a TenantAdmin cannot edit templates through the assistant: the turn ends with a tool_not_allowed error and nothing is written", async () => {
    const tenantAdmin = adminOf(76309);
    const systemAdmin = systemAdminOf(76309);
    const slug = "agent-locked";
    await prepareAgent(tenantAdmin);
    await seedTemplate(systemAdmin, slug);
    const before = await blocksOf(slug, systemAdmin);

    mockFor(tenantAdmin).scriptToolCall(
      PATCH_TOOL,
      patchInput(slug, before.base, [{ op: "setMeta", meta: { subject: "Neu {{name}}" } }]),
    );
    const { turns, proposal } = await ask(tenantAdmin, randomUUID(), "Ändere den Betreff");

    expect(proposal).toBeUndefined();
    expect(turns.map((turn) => turn.payload)).toContainEqual(
      expect.objectContaining({ kind: "error", reason: AGENT_REASONS.toolNotAllowed }),
    );
    const after = await blocksOf(slug, systemAdmin);
    expect(after.status).toBe("active");
    expect(after.base.version).toBe(before.base.version);
  });
});

describe("ai-agent previews without a consequence", () => {
  test("an invalid preview on a call without a consequence blocks approval, the handler never runs", async () => {
    const user = adminOf(76307);
    await prepareAgent(user);

    mockFor(user).scriptToolCall(PROBE_TOOL, {});
    const conversationId = randomUUID();
    const { proposal, proposalTurnId } = await ask(user, conversationId, "Run the probe");
    const call = proposal?.calls[0];
    expect(call?.handlerQn).toBe(PROBE_QN);
    expect(call?.consequence).toBeUndefined();
    expect(call?.previewInvalid).toBe(true);

    const rejection = await stack.http.writeErr(
      APPROVE_QN,
      { conversationId, proposalTurnId },
      user,
    );
    expect(rejection.details).toMatchObject({ reason: AGENT_REASONS.previewInvalid });
    expect(probeRuns).toBe(0);
  });

  test("an always rule in edit mode does not run a call whose preview is invalid", async () => {
    const user = adminOf(76308);
    await prepareAgent(user, "edit");
    await stack.http.writeOk(
      SET_PERMISSION_QN,
      { handlerQn: PROBE_QN, scope: "user", decision: "always" },
      user,
    );

    mockFor(user).scriptToolCall(PROBE_TOOL, {});
    const { turns, proposal } = await ask(user, randomUUID(), "Run the probe");
    expect(proposal?.calls[0]?.previewInvalid).toBe(true);
    expect(turns.some((turn) => turn.payload.kind === "tool")).toBe(false);
    expect(probeRuns).toBe(0);
  });
});
