// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
// Attachment labels as tool input over the real HTTP + SSE surface: the model names an attachment
// as `attachment:N` in a file field, the proposal keeps the label, and only the approve copies the
// bytes into a fresh unattached fileRef that the target handler binds to its own record.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import {
  AGENT_REASONS,
  type AgentTurn,
  AI_AGENT_MODE_CONFIG_KEY,
  APPROVE_QN,
  type AppContextResolver,
  ATTACH_QN,
  aiAgentAttachmentEntity,
  aiAgentAttachmentsUserDataFeature,
  aiAgentConversationEntity,
  aiAgentPermissionEntity,
  aiAgentToolCallEntity,
  aiAgentTurnEntity,
  assertOwnFileRefs,
  CONVERSATION_TURNS_QN,
  createAiAgentAttachmentsFeature,
  createAiAgentFeature,
  kumikoFileField,
  SET_PERMISSION_QN,
  TURN_STREAM_QN,
} from "@cosmicdrift/kumiko-ai-agent";
import {
  aiFoundationFeature,
  createMockProvider,
  type MockProvider,
  singleModelPlugin,
} from "@cosmicdrift/kumiko-ai-foundation";
import { toolNameForQn } from "@cosmicdrift/kumiko-bundled-features/agent-tools";
import { createAuthFoundationFeature } from "@cosmicdrift/kumiko-bundled-features/auth-foundation";
import { createCapCounterFeature } from "@cosmicdrift/kumiko-bundled-features/cap-counter";
import { createComplianceProfilesFeature } from "@cosmicdrift/kumiko-bundled-features/compliance-profiles";
import {
  ConfigHandlers,
  createConfigAccessorFactory,
  createConfigFeature,
  createConfigResolver,
} from "@cosmicdrift/kumiko-bundled-features/config";
import {
  createDataRetentionFeature,
  tenantRetentionOverrideEntity,
} from "@cosmicdrift/kumiko-bundled-features/data-retention";
import { createFileFoundationFeature } from "@cosmicdrift/kumiko-bundled-features/file-foundation";
import {
  createSessionsFeature,
  userSessionEntity,
} from "@cosmicdrift/kumiko-bundled-features/sessions";
import {
  createTenantFeature,
  tenantEntity,
  tenantMembershipEntity,
} from "@cosmicdrift/kumiko-bundled-features/tenant";
import { seedTenantMembership } from "@cosmicdrift/kumiko-bundled-features/tenant/testing";
import {
  createUserFeature,
  USER_STATUS,
  userEntity,
  userTable,
} from "@cosmicdrift/kumiko-bundled-features/user";
import {
  createUserDataRightsFeature,
  runForgetCleanup,
} from "@cosmicdrift/kumiko-bundled-features/user-data-rights";
import { createUserDataRightsDefaultsFeature } from "@cosmicdrift/kumiko-bundled-features/user-data-rights-defaults";
import { setupAppTestStack } from "@cosmicdrift/kumiko-dev-server/testing";
import { generateToken } from "@cosmicdrift/kumiko-framework/api";
import {
  createEventStoreExecutor,
  type DbConnection,
  entityTableFromRegistry,
  selectMany,
} from "@cosmicdrift/kumiko-framework/db";
import {
  createEntity,
  createFileField,
  createImageField,
  createTextField,
  defineFeature,
  type Registry,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  createFilesFeature,
  createInMemoryFileProvider,
  fileRefEntity,
  fileRefsTable,
  type InMemoryFileProvider,
} from "@cosmicdrift/kumiko-framework/files";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { getTemporal } from "@cosmicdrift/kumiko-framework/time";
import { promptStoreFeature, promptTemplateVersionEntity } from "@cosmicdrift/kumiko-prompt-store";
import { createLiveDispatcher } from "@cosmicdrift/kumiko-renderer/live";
import { createTenantDb, seedRowViaEventStore } from "@cosmicdrift/kumiko-testing/helpers";
import { type TestStack, unsafeCreateEntityTable } from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import { createAiAgentEditFeature } from "../edit/index.ts";
import { type AgentStreamFrame, isAgentTurnFrame } from "../types.ts";
import { describeActionResponse, describedInputSchema, sentTurns } from "./sent-turns.ts";

const DOC_FEATURE = "attachtest";
const DOC_ENTITY = "doc";

const docEntity = createEntity({
  name: DOC_ENTITY,
  table: "attach_test_docs",
  fields: {
    title: createTextField({ required: true, personal: false, reason: "test_fixture" }),
    scan: createFileField({ accept: ["pdf"], personal: false, reason: "test_fixture" }),
    photo: createImageField({ accept: ["png"], personal: false, reason: "test_fixture" }),
  },
});

// A bare `create` name maps to the feature's single entity, which gives the tool a 3-segment QN
// and lets the catalog find the entity's file fields.
const DOC_CREATE_QN = `${DOC_FEATURE}:write:create`;
const DOC_CREATE_TOOL_NAME = toolNameForQn(DOC_CREATE_QN);

const docCreateSchema = z.object({
  title: z.string(),
  scan: z.uuid().optional(),
  photo: z.uuid().optional(),
});

const fileRefExecutor = createEventStoreExecutor(fileRefsTable, fileRefEntity, {
  entityName: "fileRef",
});

const DOC_PING_QN = `${DOC_FEATURE}:query:doc-ping`;
const DOC_PING_TOOL_NAME = toolNameForQn(DOC_PING_QN);

const PHOTOS_QN = `${DOC_FEATURE}:write:register-photos`;
const PHOTOS_TOOL_NAME = toolNameForQn(PHOTOS_QN);

// The photos field exists only in the handler schema, not on any entity.
const registerPhotosSchema = z.object({
  title: z.string(),
  photos: z
    .array(z.uuid())
    .meta(kumikoFileField({ kind: "images", accept: ["pdf"] }))
    .optional(),
});

const OWNED_PHOTOS_QN = `${DOC_FEATURE}:write:register-owned-photos`;

let receivedPhotoIds: readonly string[] = [];

const attachTestFeature = defineFeature(DOC_FEATURE, (r) => {
  r.entity(docEntity);
  r.writeHandler({
    name: "register-photos",
    schema: registerPhotosSchema,
    handler: async (event) => {
      receivedPhotoIds = event.payload.photos ?? [];
      return { isSuccess: true, data: { id: randomUUID() } };
    },
    access: { roles: ["User", "TenantAdmin"] },
    description: "Register photos.",
  });
  r.writeHandler({
    name: "register-owned-photos",
    schema: registerPhotosSchema,
    handler: async (event, ctx) => {
      const photos = event.payload.photos ?? [];
      const owned = await assertOwnFileRefs({ db: ctx.db, user: event.user }, photos);
      if (!owned.isSuccess) return owned;
      receivedPhotoIds = photos;
      return { isSuccess: true, data: { id: randomUUID() } };
    },
    access: { roles: ["User", "TenantAdmin"] },
    description: "Register photos the caller owns.",
    agent: { expose: false },
  });
  r.queryHandler({
    name: "doc-ping",
    schema: z.object({}),
    handler: async () => ({ pong: true }),
    access: { roles: ["User", "TenantAdmin"] },
    description: "Ping the documents.",
  });
  r.writeHandler({
    name: "create",
    schema: docCreateSchema,
    handler: async (event, ctx) => {
      const table = entityTableFromRegistry(ctx.registry, DOC_ENTITY, docEntity);
      const docExecutor = createEventStoreExecutor(table, docEntity, { entityName: DOC_ENTITY });
      const created = await docExecutor.create(event.payload, event.user, ctx.db);
      if (!created.isSuccess) return created;
      for (const [fieldName, fileRefId] of [
        ["scan", event.payload.scan],
        ["photo", event.payload.photo],
      ] as const) {
        if (fileRefId === undefined) continue;
        const bound = await fileRefExecutor.update(
          {
            id: fileRefId,
            changes: { entityType: DOC_ENTITY, entityId: created.data.id, fieldName },
          },
          event.user,
          ctx.db,
          { skipOptimisticLock: true, expect: { entityId: null } },
        );
        if (!bound.isSuccess) return bound;
      }
      return created;
    },
    access: { roles: ["User", "TenantAdmin"] },
    description: "Create a document.",
  });
});

const mockProvider: MockProvider = createMockProvider();

const mockProviderFeature = defineFeature("test-llm-mock", (r) => {
  r.requires({ features: ["ai-foundation"] });
  r.applyExtension({ name: "llmProvider", entity: "mock", ...singleModelPlugin(mockProvider) });
});

function configExtraContext({ registry }: { readonly registry: Registry }) {
  const resolver = createConfigResolver();
  return {
    configResolver: resolver,
    configAccessorFactory: createConfigAccessorFactory(registry, resolver),
  };
}

let appContextResolver: AppContextResolver = () => ({});

const PDF_BYTES = Buffer.from("%PDF-1.4\n%label-copy-fixture\n");

type TestUser = ReturnType<typeof createTestUser>;

function tenantUser(tenantNumber: number, userNumber: number, roles: readonly string[]) {
  return createTestUser({ id: userNumber, tenantId: testTenantId(tenantNumber), roles });
}

// Each caller gets its own user id: the approve and stream routes rate-limit per user.
let nextUserNumber = 100;

function admin(tenantNumber: number) {
  nextUserNumber += 1;
  return tenantUser(tenantNumber, nextUserNumber, ["User", "TenantAdmin"]);
}

type LabelStack = {
  readonly stack: TestStack;
  readonly files: InMemoryFileProvider;
  readonly db: DbConnection;
  /** Makes the next storage delete fail; the returned function disarms it if it never fired. */
  readonly failNextFileDelete: () => () => void;
};

async function createLabelStack(extra: { readonly forget: boolean }): Promise<LabelStack> {
  const storedFiles = createInMemoryFileProvider();
  let nextDeleteFails = false;
  const files: InMemoryFileProvider = {
    ...storedFiles,
    async delete(key) {
      if (nextDeleteFails) {
        nextDeleteFails = false;
        throw new Error("storage unavailable");
      }
      return storedFiles.delete(key);
    },
  };
  const failNextFileDelete = () => {
    nextDeleteFails = true;
    return () => {
      nextDeleteFails = false;
    };
  };
  const stack = await setupAppTestStack(
    [
      createConfigFeature(),
      createTenantFeature(),
      ...(extra.forget
        ? [
            createUserFeature(),
            createAuthFoundationFeature(),
            createSessionsFeature(),
            createFilesFeature(),
            createFileFoundationFeature(),
            createDataRetentionFeature(),
            createComplianceProfilesFeature(),
            createUserDataRightsFeature(),
            createUserDataRightsDefaultsFeature(),
          ]
        : []),
      createCapCounterFeature(),
      aiFoundationFeature,
      promptStoreFeature,
      createAiAgentFeature({
        editEnabled: true,
        resolveAppContext: (ctx, user) => appContextResolver(ctx, user),
      }),
      createAiAgentEditFeature(),
      createAiAgentAttachmentsFeature(),
      ...(extra.forget ? [aiAgentAttachmentsUserDataFeature] : []),
      attachTestFeature,
      mockProviderFeature,
    ],
    {
      includeBundled: false,
      files: { storageProvider: files },
      extraContext: configExtraContext,
    },
  );
  const db = stack.db;
  await unsafeCreateEntityTable(db, tenantEntity);
  if (extra.forget) {
    await unsafeCreateEntityTable(db, tenantMembershipEntity);
    await unsafeCreateEntityTable(db, userEntity);
    await unsafeCreateEntityTable(db, userSessionEntity);
    await unsafeCreateEntityTable(db, tenantRetentionOverrideEntity);
  }
  await unsafeCreateEntityTable(db, aiAgentTurnEntity);
  await unsafeCreateEntityTable(db, aiAgentConversationEntity);
  await unsafeCreateEntityTable(db, aiAgentToolCallEntity);
  await unsafeCreateEntityTable(db, aiAgentPermissionEntity);
  await unsafeCreateEntityTable(db, promptTemplateVersionEntity, "prompt-template-version");
  await unsafeCreateEntityTable(db, aiAgentAttachmentEntity);
  await unsafeCreateEntityTable(db, docEntity);
  return { stack, files, db, failNextFileDelete };
}

async function selectMockProvider(stack: TestStack, forUser: TestUser) {
  await stack.http.writeOk(
    ConfigHandlers.set,
    { key: "ai-foundation:config:text-connection", value: "mock" },
    forUser,
  );
}

async function setAgentMode(stack: TestStack, forUser: TestUser, mode: "approval" | "edit") {
  await stack.http.writeOk(
    ConfigHandlers.set,
    { key: AI_AGENT_MODE_CONFIG_KEY, value: mode },
    forUser,
  );
}

async function uploadAndAttach(
  stack: TestStack,
  user: TestUser,
  conversationId: string,
  options: { readonly fileName?: string; readonly mimeType?: string; readonly bytes?: Buffer } = {},
): Promise<{ readonly attachmentId: string; readonly fileRefId: string }> {
  const attachmentId = randomUUID();
  const token = await stack.jwt.sign(user);
  const formData = new FormData();
  formData.append(
    "file",
    new File([new Uint8Array(options.bytes ?? PDF_BYTES)], options.fileName ?? "report.pdf", {
      type: options.mimeType ?? "application/pdf",
    }),
  );
  formData.append("entityType", "ai-agent-attachment");
  formData.append("fieldName", "file");
  const res = await stack.app.request("/api/files", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
    body: formData,
  });
  expect(res.status).toBe(201);
  const body = (await res.json()) as { id: string };
  await stack.http.writeOk(ATTACH_QN, { attachmentId, fileRefId: body.id, conversationId }, user);
  return { attachmentId, fileRefId: body.id };
}

async function streamTurns(
  stack: TestStack,
  user: TestUser,
  payload: Readonly<Record<string, unknown>>,
): Promise<readonly AgentTurn[]> {
  const authJwt = await stack.jwt.sign(user);
  const csrfToken = generateToken();
  const cookieHeader = `kumiko_auth=${authJwt}; kumiko_csrf=${csrfToken}`;
  const fetchImpl = (async (url: unknown, init?: RequestInit) => {
    return stack.app.request(String(url), {
      ...(init ?? {}),
      headers: { ...(init?.headers ?? {}), Cookie: cookieHeader },
    });
  }) as unknown as typeof fetch;
  const dispatcher = createLiveDispatcher({ fetch: fetchImpl, readCsrf: () => csrfToken });
  const turns: AgentTurn[] = [];
  for await (const turn of dispatcher.stream<AgentStreamFrame>(TURN_STREAM_QN, payload)) {
    if (isAgentTurnFrame(turn)) turns.push(turn);
  }
  return turns;
}

function scriptCreateCall(callId: string, input: Readonly<Record<string, unknown>>) {
  mockProvider.script({
    text: "",
    toolCalls: [{ id: callId, name: DOC_CREATE_TOOL_NAME, input }],
    usage: { inputTokens: 0, outputTokens: 0 },
    stopReason: "tool_use",
    respondedModel: "mock-model-v1",
  });
}

function proposalOf(turns: readonly AgentTurn[]) {
  for (const turn of turns) {
    if (turn.payload.kind === "proposal") return { turnId: turn.id, payload: turn.payload };
  }
  throw new Error("expected a proposal turn");
}

async function fileRefIds(stack: LabelStack, tenantNumber: number): Promise<readonly string[]> {
  const tenantDb = createTenantDb({
    db: stack.db,
    tenantId: testTenantId(tenantNumber),
    mode: "system",
    reason: "test inspects stored file refs of the tenant",
  });
  const rows = await selectMany<{ readonly id: string }>(tenantDb, fileRefsTable, {
    tenantId: testTenantId(tenantNumber),
  });
  return rows.map((row) => row.id);
}

type FileRefRow = {
  readonly id: string;
  readonly storageKey: string;
  readonly entityType: string | null;
  readonly entityId: string | null;
  readonly fieldName: string | null;
  readonly isDeleted: boolean;
};

async function fileRefRow(
  stack: LabelStack,
  tenantNumber: number,
  id: string,
): Promise<FileRefRow | undefined> {
  const tenantDb = createTenantDb({
    db: stack.db,
    tenantId: testTenantId(tenantNumber),
    mode: "system",
    reason: "test inspects stored file refs of the tenant",
  });
  const [row] = await selectMany<FileRefRow>(tenantDb, fileRefsTable, { id });
  return row;
}

async function docRows(stack: LabelStack, tenantNumber: number) {
  const tenantDb = createTenantDb({
    db: stack.db,
    tenantId: testTenantId(tenantNumber),
    mode: "system",
    reason: "test inspects stored file refs of the tenant",
  });
  const table = entityTableFromRegistry(stack.stack.registry, DOC_ENTITY, docEntity);
  return selectMany<{ readonly id: string; readonly title: string; readonly scan: string | null }>(
    tenantDb,
    table,
    { tenantId: testTenantId(tenantNumber) },
  );
}

let shared: LabelStack;

beforeAll(async () => {
  shared = await createLabelStack({ forget: false });
});

afterAll(async () => {
  await shared.stack.cleanup();
});

beforeEach(() => {
  mockProvider.reset();
  appContextResolver = () => ({});
});

describe("attachment labels as tool input", () => {
  test("the model sees labelled attachments and a label field; the copy happens only on approve", async () => {
    const TENANT = 91001;
    const user = admin(TENANT);
    await selectMockProvider(shared.stack, user);
    const conversationId = randomUUID();
    const { attachmentId, fileRefId } = await uploadAndAttach(shared.stack, user, conversationId);
    mockProvider.script(describeActionResponse(DOC_CREATE_TOOL_NAME));
    scriptCreateCall("toolu_label_1", { title: "From label", scan: "attachment:1" });

    const turns = await streamTurns(shared.stack, user, {
      conversationId,
      prompt: "File this scan as a document",
      context: { workspaceId: "ws-1", locale: "en" },
      attachmentIds: [attachmentId],
    });

    const request = mockProvider.requests.at(-1);
    expect(JSON.stringify(sentTurns(request))).toContain("[attachment:1]");
    const scanSchema = JSON.stringify(describedInputSchema(request) ?? {});
    expect(scanSchema).toContain("attachment label");
    expect(scanSchema).not.toContain('"format":"uuid"');

    const proposal = proposalOf(turns);
    expect(proposal.payload.calls[0]?.input).toMatchObject({ scan: "attachment:1" });
    expect(proposal.payload.calls[0]?.entity).toBe(DOC_ENTITY);
    expect(await fileRefIds(shared, TENANT)).toEqual([fileRefId]);
    expect(await docRows(shared, TENANT)).toEqual([]);

    const approved = await shared.stack.http.writeOk<{
      readonly results: readonly { readonly ok: boolean; readonly recordId?: string }[];
    }>(APPROVE_QN, { conversationId, proposalTurnId: proposal.turnId }, user);
    expect(approved.results[0]?.ok).toBe(true);

    const docs = await docRows(shared, TENANT);
    expect(docs).toHaveLength(1);
    const copyId = docs[0]?.scan;
    expect(copyId).toBeTruthy();
    expect(copyId).not.toBe(fileRefId);
    const copy = await fileRefRow(shared, TENANT, copyId ?? "");
    expect(copy).toMatchObject({
      entityType: DOC_ENTITY,
      entityId: docs[0]?.id,
      fieldName: "scan",
    });
    const original = await fileRefRow(shared, TENANT, fileRefId);
    expect(original?.storageKey).not.toBe(copy?.storageKey);
    const copiedBytes = await shared.files.read(copy?.storageKey ?? "");
    expect(Buffer.from(copiedBytes).equals(PDF_BYTES)).toBe(true);
    expect(original?.entityType).toBe("ai-agent-attachment");
  });

  test("a label the conversation does not have fails the write and creates nothing", async () => {
    const TENANT = 91002;
    const user = admin(TENANT);
    await selectMockProvider(shared.stack, user);
    const conversationId = randomUUID();
    const { attachmentId, fileRefId } = await uploadAndAttach(shared.stack, user, conversationId);
    scriptCreateCall("toolu_label_2", { title: "Bad label", scan: "attachment:7" });
    const turns = await streamTurns(shared.stack, user, {
      conversationId,
      prompt: "File it",
      context: { workspaceId: "ws-1", locale: "en" },
      attachmentIds: [attachmentId],
    });
    const proposal = proposalOf(turns);

    const approved = await shared.stack.http.writeOk<{
      readonly results: readonly { readonly ok: boolean }[];
    }>(APPROVE_QN, { conversationId, proposalTurnId: proposal.turnId }, user);

    expect(approved.results[0]?.ok).toBe(false);
    const history = await shared.stack.http.queryOk<{ readonly turns: readonly AgentTurn[] }>(
      CONVERSATION_TURNS_QN,
      { conversationId },
      user,
    );
    const toolTurn = history.turns.find((turn) => turn.payload.kind === "tool");
    expect(JSON.stringify(toolTurn?.payload)).toContain(AGENT_REASONS.attachmentNotFound);
    expect(await fileRefIds(shared, TENANT)).toEqual([fileRefId]);
    expect(await docRows(shared, TENANT)).toEqual([]);
  });

  test("a file that does not fit the field's accept list is refused without a copy", async () => {
    const TENANT = 91003;
    const user = admin(TENANT);
    await selectMockProvider(shared.stack, user);
    const conversationId = randomUUID();
    const { attachmentId, fileRefId } = await uploadAndAttach(shared.stack, user, conversationId);
    scriptCreateCall("toolu_label_3", { title: "Wrong type", photo: "attachment:1" });
    const turns = await streamTurns(shared.stack, user, {
      conversationId,
      prompt: "Use it as a photo",
      context: { workspaceId: "ws-1", locale: "en" },
      attachmentIds: [attachmentId],
    });

    const approved = await shared.stack.http.writeOk<{
      readonly results: readonly { readonly ok: boolean }[];
    }>(APPROVE_QN, { conversationId, proposalTurnId: proposalOf(turns).turnId }, user);

    expect(approved.results[0]?.ok).toBe(false);
    expect(await fileRefIds(shared, TENANT)).toEqual([fileRefId]);
  });

  test("an entity file field refuses a raw fileRef id of another conversation on approve", async () => {
    const TENANT = 91050;
    const user = admin(TENANT);
    await selectMockProvider(shared.stack, user);
    const other = await uploadAndAttach(shared.stack, user, randomUUID());
    const conversationId = randomUUID();
    const attached = await uploadAndAttach(shared.stack, user, conversationId);
    scriptCreateCall("toolu_label_raw", { title: "Raw id", scan: other.fileRefId });
    const turns = await streamTurns(shared.stack, user, {
      conversationId,
      prompt: "File it",
      context: { workspaceId: "ws-1", locale: "en" },
      attachmentIds: [attached.attachmentId],
    });

    const approved = await shared.stack.http.writeOk<{
      readonly results: readonly { readonly ok: boolean }[];
    }>(APPROVE_QN, { conversationId, proposalTurnId: proposalOf(turns).turnId }, user);

    expect(approved.results[0]?.ok).toBe(false);
    const history = await shared.stack.http.queryOk<{ readonly turns: readonly AgentTurn[] }>(
      CONVERSATION_TURNS_QN,
      { conversationId },
      user,
    );
    const toolTurn = history.turns.find((turn) => turn.payload.kind === "tool");
    expect(JSON.stringify(toolTurn?.payload)).toContain(AGENT_REASONS.attachmentNotFound);
    expect(await docRows(shared, TENANT)).toEqual([]);
  });

  test("a failing inner write deletes the copy again", async () => {
    const TENANT = 91004;
    const user = admin(TENANT);
    await selectMockProvider(shared.stack, user);
    const conversationId = randomUUID();
    const { attachmentId, fileRefId } = await uploadAndAttach(shared.stack, user, conversationId);
    // title is required by the handler schema: the dispatch fails after the copy was made.
    scriptCreateCall("toolu_label_4", { scan: "attachment:1" });
    const turns = await streamTurns(shared.stack, user, {
      conversationId,
      prompt: "File it",
      context: { workspaceId: "ws-1", locale: "en" },
      attachmentIds: [attachmentId],
    });

    const keysBeforeApprove = shared.files.keys();
    const approved = await shared.stack.http.writeOk<{
      readonly results: readonly { readonly ok: boolean }[];
    }>(APPROVE_QN, { conversationId, proposalTurnId: proposalOf(turns).turnId }, user);

    expect(approved.results[0]?.ok).toBe(false);
    expect(shared.files.keys()).toEqual(keysBeforeApprove);
    for (const id of (await fileRefIds(shared, TENANT)).filter((id) => id !== fileRefId)) {
      expect((await fileRefRow(shared, TENANT, id))?.isDeleted).toBe(true);
    }
    expect(await docRows(shared, TENANT)).toEqual([]);
  });

  test("another user and another tenant cannot approve, and so cannot copy, a foreign attachment", async () => {
    const TENANT = 91005;
    const owner = admin(TENANT);
    const colleague = admin(TENANT);
    const outsider = admin(TENANT + 1);
    await selectMockProvider(shared.stack, owner);
    const conversationId = randomUUID();
    const { attachmentId, fileRefId } = await uploadAndAttach(shared.stack, owner, conversationId);
    scriptCreateCall("toolu_label_5", { title: "Steal", scan: "attachment:1" });
    const turns = await streamTurns(shared.stack, owner, {
      conversationId,
      prompt: "File attachment 1",
      context: { workspaceId: "ws-1", locale: "en" },
      attachmentIds: [attachmentId],
    });
    const proposalTurnId = proposalOf(turns).turnId;

    await shared.stack.http.writeErr(APPROVE_QN, { conversationId, proposalTurnId }, colleague);
    await shared.stack.http.writeErr(APPROVE_QN, { conversationId, proposalTurnId }, outsider);

    expect(await docRows(shared, TENANT)).toEqual([]);
    expect(await fileRefIds(shared, TENANT)).toEqual([fileRefId]);
    expect(await fileRefIds(shared, TENANT + 1)).toEqual([]);
  });

  test("a call that carries a label is not auto-dispatched in edit mode, even with an always rule", async () => {
    const TENANT = 91006;
    const user = admin(TENANT);
    await selectMockProvider(shared.stack, user);
    await setAgentMode(shared.stack, user, "edit");
    await shared.stack.http.writeOk(
      SET_PERMISSION_QN,
      { handlerQn: DOC_CREATE_QN, scope: "user", decision: "always" },
      user,
    );
    const conversationId = randomUUID();
    const { attachmentId, fileRefId } = await uploadAndAttach(shared.stack, user, conversationId);
    scriptCreateCall("toolu_label_7", { title: "Auto?", scan: "attachment:1" });

    const turns = await streamTurns(shared.stack, user, {
      conversationId,
      prompt: "File this scan",
      context: { workspaceId: "ws-1", locale: "en" },
      attachmentIds: [attachmentId],
    });

    expect(proposalOf(turns).payload.calls[0]?.input).toMatchObject({ scan: "attachment:1" });
    expect(await docRows(shared, TENANT)).toEqual([]);
    expect(await fileRefIds(shared, TENANT)).toEqual([fileRefId]);
  });

  test("approve continues the conversation without a prompt and the model chains on the new id", async () => {
    const TENANT = 91007;
    const user = admin(TENANT);
    await selectMockProvider(shared.stack, user);
    const conversationId = randomUUID();
    const { attachmentId } = await uploadAndAttach(shared.stack, user, conversationId);
    scriptCreateCall("toolu_chain_1", { title: "Step one", scan: "attachment:1" });
    const first = await streamTurns(shared.stack, user, {
      conversationId,
      prompt: "Create two documents",
      context: { workspaceId: "ws-1", locale: "en" },
      attachmentIds: [attachmentId],
    });
    const firstProposal = proposalOf(first);
    const firstApproved = await shared.stack.http.writeOk<{
      readonly results: readonly { readonly ok: boolean; readonly recordId?: string }[];
    }>(APPROVE_QN, { conversationId, proposalTurnId: firstProposal.turnId }, user);
    const firstRecordId = firstApproved.results[0]?.recordId;
    expect(firstRecordId).toBeTruthy();

    // No prompt: the continuation reads the approve outcome from the history.
    scriptCreateCall("toolu_chain_2", { title: `Follow-up of ${firstRecordId}` });
    const second = await streamTurns(shared.stack, user, {
      conversationId,
      context: { workspaceId: "ws-1", locale: "en" },
    });
    expect(second.some((t) => t.role === "user")).toBe(false);
    expect(JSON.stringify(sentTurns(mockProvider.requests.at(-1)))).toContain(firstRecordId ?? "");
    const secondProposal = proposalOf(second);
    await shared.stack.http.writeOk(
      APPROVE_QN,
      { conversationId, proposalTurnId: secondProposal.turnId },
      user,
    );

    const titles = (await docRows(shared, TENANT)).map((doc) => doc.title).sort();
    expect(titles).toEqual([`Follow-up of ${firstRecordId}`, "Step one"].sort());
  });

  test("labels count over the whole history: attachment:2 and attachment:3 copy the right bytes", async () => {
    const TENANT = 91008;
    const user = admin(TENANT);
    await selectMockProvider(shared.stack, user);
    const conversationId = randomUUID();
    const fileBytes = ["one", "two", "three"].map((name) =>
      Buffer.from(`%PDF-1.4\n%label-order-${name}\n`),
    );
    const [first, second, third] = fileBytes;
    const uploads = [];
    for (const bytes of [first, second]) {
      uploads.push(
        await uploadAndAttach(shared.stack, user, conversationId, { bytes: bytes as Buffer }),
      );
    }
    mockProvider.script({
      text: "Got both.",
      toolCalls: [],
      usage: { inputTokens: 0, outputTokens: 0 },
      stopReason: "end_turn",
    });
    await streamTurns(shared.stack, user, {
      conversationId,
      prompt: "Here are two scans",
      context: { workspaceId: "ws-1", locale: "en" },
      attachmentIds: uploads.map((upload) => upload.attachmentId),
    });
    const next = await uploadAndAttach(shared.stack, user, conversationId, {
      bytes: third as Buffer,
    });
    mockProvider.script({
      text: "",
      toolCalls: [
        {
          id: "toolu_order_a",
          name: DOC_CREATE_TOOL_NAME,
          input: { title: "Second", scan: "attachment:2" },
        },
        {
          id: "toolu_order_b",
          name: DOC_CREATE_TOOL_NAME,
          input: { title: "Third", scan: "attachment:3" },
        },
      ],
      usage: { inputTokens: 0, outputTokens: 0 },
      stopReason: "tool_use",
      respondedModel: "mock-model-v1",
    });
    const turns = await streamTurns(shared.stack, user, {
      conversationId,
      prompt: "File the second and the third scan",
      context: { workspaceId: "ws-1", locale: "en" },
      attachmentIds: [next.attachmentId],
    });

    const requestJson = JSON.stringify(sentTurns(mockProvider.requests.at(-1)));
    const markerPositions = [1, 2, 3].map((n) => requestJson.indexOf(`[attachment:${n}]`));
    expect(markerPositions.every((position) => position >= 0)).toBe(true);
    expect([...markerPositions].sort((a, b) => a - b)).toEqual(markerPositions);
    const blockPositions = fileBytes.map((bytes) => requestJson.indexOf(bytes.toString("base64")));
    for (const index of [0, 1, 2]) {
      expect(blockPositions[index]).toBeGreaterThan(markerPositions[index] ?? Infinity);
      const nextMarker = markerPositions[index + 1] ?? Infinity;
      expect(blockPositions[index]).toBeLessThan(nextMarker);
    }

    const approved = await shared.stack.http.writeOk<{
      readonly results: readonly { readonly ok: boolean }[];
    }>(APPROVE_QN, { conversationId, proposalTurnId: proposalOf(turns).turnId }, user);
    expect(approved.results.map((result) => result.ok)).toEqual([true, true]);

    const docs = await docRows(shared, TENANT);
    const copyByTitle = async (title: string) => {
      const scan = docs.find((doc) => doc.title === title)?.scan;
      const row = await fileRefRow(shared, TENANT, scan ?? "");
      return Buffer.from(await shared.files.read(row?.storageKey ?? ""));
    };
    expect((await copyByTitle("Second")).equals(second as Buffer)).toBe(true);
    expect((await copyByTitle("Third")).equals(third as Buffer)).toBe(true);
  });

  test("a meta-declared file field on a tool without an entity file field takes labels", async () => {
    const TENANT = 91020;
    const user = admin(TENANT);
    await selectMockProvider(shared.stack, user);
    const conversationId = randomUUID();
    const first = await uploadAndAttach(shared.stack, user, conversationId);
    const second = await uploadAndAttach(shared.stack, user, conversationId, {
      bytes: Buffer.from("%PDF-1.4\n%meta-second\n"),
    });
    mockProvider.script(describeActionResponse(PHOTOS_TOOL_NAME));
    mockProvider.script({
      text: "",
      toolCalls: [
        {
          id: "toolu_meta_1",
          name: PHOTOS_TOOL_NAME,
          input: { title: "Car", photos: ["attachment:1", "attachment:2"] },
        },
      ],
      usage: { inputTokens: 0, outputTokens: 0 },
      stopReason: "tool_use",
      respondedModel: "mock-model-v1",
    });
    receivedPhotoIds = [];

    const turns = await streamTurns(shared.stack, user, {
      conversationId,
      prompt: "Register these photos",
      context: { workspaceId: "ws-1", locale: "en" },
      attachmentIds: [first.attachmentId, second.attachmentId],
    });

    const schemaJson = JSON.stringify(describedInputSchema(mockProvider.requests.at(-1)) ?? {});
    expect(schemaJson).toContain("attachment labels");
    expect(schemaJson).not.toContain('"format":"uuid"');

    const approved = await shared.stack.http.writeOk<{
      readonly results: readonly { readonly ok: boolean }[];
    }>(APPROVE_QN, { conversationId, proposalTurnId: proposalOf(turns).turnId }, user);
    expect(approved.results[0]?.ok).toBe(true);

    expect(receivedPhotoIds).toHaveLength(2);
    const originals = [first.fileRefId, second.fileRefId];
    for (const id of receivedPhotoIds) {
      expect(originals).not.toContain(id);
      expect((await fileRefRow(shared, TENANT, id))?.isDeleted).toBe(false);
    }
  });

  test("a copy that cannot be discarded does not keep the others from being discarded", async () => {
    const TENANT = 91052;
    const user = admin(TENANT);
    await selectMockProvider(shared.stack, user);
    const conversationId = randomUUID();
    const first = await uploadAndAttach(shared.stack, user, conversationId);
    const second = await uploadAndAttach(shared.stack, user, conversationId, {
      bytes: Buffer.from("%PDF-1.4\n%discard-second\n"),
    });
    // The third label does not exist: the write fails after the first two copies were made.
    mockProvider.script({
      text: "",
      toolCalls: [
        {
          id: "toolu_discard_1",
          name: PHOTOS_TOOL_NAME,
          input: { title: "Car", photos: ["attachment:1", "attachment:2", "attachment:9"] },
        },
      ],
      usage: { inputTokens: 0, outputTokens: 0 },
      stopReason: "tool_use",
      respondedModel: "mock-model-v1",
    });
    receivedPhotoIds = [];
    const turns = await streamTurns(shared.stack, user, {
      conversationId,
      prompt: "Register these photos",
      context: { workspaceId: "ws-1", locale: "en" },
      attachmentIds: [first.attachmentId, second.attachmentId],
    });
    const disarmDeleteFailure = shared.failNextFileDelete();

    let approved: { readonly results: readonly { readonly ok: boolean }[] };
    try {
      approved = await shared.stack.http.writeOk<typeof approved>(
        APPROVE_QN,
        { conversationId, proposalTurnId: proposalOf(turns).turnId },
        user,
      );
    } finally {
      disarmDeleteFailure();
    }

    expect(approved.results[0]?.ok).toBe(false);
    expect(receivedPhotoIds).toEqual([]);
    const originals = [first.fileRefId, second.fileRefId];
    const copyIds = (await fileRefIds(shared, TENANT)).filter((id) => !originals.includes(id));
    expect(copyIds).toHaveLength(2);
    const deletedFlags = await Promise.all(
      copyIds.map(async (id) => (await fileRefRow(shared, TENANT, id))?.isDeleted),
    );
    expect(deletedFlags.filter((flag) => flag === true)).toHaveLength(1);
  });

  test("an unknown label in a meta-declared field fails the write without a copy", async () => {
    const TENANT = 91021;
    const user = admin(TENANT);
    await selectMockProvider(shared.stack, user);
    const conversationId = randomUUID();
    const { attachmentId, fileRefId } = await uploadAndAttach(shared.stack, user, conversationId);
    mockProvider.script({
      text: "",
      toolCalls: [
        {
          id: "toolu_meta_2",
          name: PHOTOS_TOOL_NAME,
          input: { title: "Car", photos: ["attachment:1", "attachment:9"] },
        },
      ],
      usage: { inputTokens: 0, outputTokens: 0 },
      stopReason: "tool_use",
      respondedModel: "mock-model-v1",
    });
    receivedPhotoIds = [];
    const turns = await streamTurns(shared.stack, user, {
      conversationId,
      prompt: "Register these photos",
      context: { workspaceId: "ws-1", locale: "en" },
      attachmentIds: [attachmentId],
    });

    const approved = await shared.stack.http.writeOk<{
      readonly results: readonly { readonly ok: boolean }[];
    }>(APPROVE_QN, { conversationId, proposalTurnId: proposalOf(turns).turnId }, user);

    expect(approved.results[0]?.ok).toBe(false);
    expect(receivedPhotoIds).toEqual([]);
    for (const id of (await fileRefIds(shared, TENANT)).filter((id) => id !== fileRefId)) {
      expect((await fileRefRow(shared, TENANT, id))?.isDeleted).toBe(true);
    }
  });

  describe("a meta-declared field refuses a raw fileRef id", () => {
    async function approvePhotosCall(
      user: TestUser,
      conversationId: string,
      attachmentId: string,
      photos: readonly string[],
    ) {
      mockProvider.script({
        text: "",
        toolCalls: [
          {
            id: `toolu_raw_${randomUUID()}`,
            name: PHOTOS_TOOL_NAME,
            input: { title: "Car", photos },
          },
        ],
        usage: { inputTokens: 0, outputTokens: 0 },
        stopReason: "tool_use",
        respondedModel: "mock-model-v1",
      });
      receivedPhotoIds = [];
      const turns = await streamTurns(shared.stack, user, {
        conversationId,
        prompt: "Register this photo",
        context: { workspaceId: "ws-1", locale: "en" },
        attachmentIds: [attachmentId],
      });
      return shared.stack.http.writeOk<{ readonly results: readonly { readonly ok: boolean }[] }>(
        APPROVE_QN,
        { conversationId, proposalTurnId: proposalOf(turns).turnId },
        user,
      );
    }

    test("a fileRef id of another tenant never reaches the handler", async () => {
      const TENANT = 91030;
      const user = admin(TENANT);
      const foreign = admin(TENANT + 1);
      await selectMockProvider(shared.stack, user);
      await selectMockProvider(shared.stack, foreign);
      const own = await uploadAndAttach(shared.stack, user, randomUUID());
      const foreignUpload = await uploadAndAttach(shared.stack, foreign, randomUUID());
      const conversationId = randomUUID();
      const attached = await uploadAndAttach(shared.stack, user, conversationId);

      const approved = await approvePhotosCall(user, conversationId, attached.attachmentId, [
        foreignUpload.fileRefId,
      ]);

      expect(approved.results[0]?.ok).toBe(false);
      expect(receivedPhotoIds).toEqual([]);
      expect(await fileRefIds(shared, TENANT)).toEqual(
        expect.arrayContaining([own.fileRefId, attached.fileRefId]),
      );
      expect(await fileRefIds(shared, TENANT)).toHaveLength(2);
    });

    test("a fileRef id from another conversation of the same user never reaches the handler", async () => {
      const TENANT = 91033;
      const user = admin(TENANT);
      await selectMockProvider(shared.stack, user);
      const other = await uploadAndAttach(shared.stack, user, randomUUID());
      const conversationId = randomUUID();
      const attached = await uploadAndAttach(shared.stack, user, conversationId);

      const approved = await approvePhotosCall(user, conversationId, attached.attachmentId, [
        "attachment:1",
        other.fileRefId,
      ]);

      expect(approved.results[0]?.ok).toBe(false);
      expect(receivedPhotoIds).toEqual([]);
      for (const id of (await fileRefIds(shared, TENANT)).filter(
        (id) => id !== other.fileRefId && id !== attached.fileRefId,
      )) {
        expect((await fileRefRow(shared, TENANT, id))?.isDeleted).toBe(true);
      }
    });
  });

  describe("a handler that checks its fileRef ids itself", () => {
    test("a direct call with a fileRef id of another tenant fails, an own id passes", async () => {
      const TENANT = 91040;
      const user = admin(TENANT);
      const foreign = admin(TENANT + 1);
      await selectMockProvider(shared.stack, user);
      await selectMockProvider(shared.stack, foreign);
      const own = await uploadAndAttach(shared.stack, user, randomUUID());
      const foreignUpload = await uploadAndAttach(shared.stack, foreign, randomUUID());
      receivedPhotoIds = [];

      const rejected = await shared.stack.http.writeErr(
        OWNED_PHOTOS_QN,
        { title: "Car", photos: [own.fileRefId, foreignUpload.fileRefId] },
        user,
      );
      expect(rejected.details).toMatchObject({ reason: AGENT_REASONS.attachmentNotFound });
      expect(receivedPhotoIds).toEqual([]);

      await shared.stack.http.writeOk(
        OWNED_PHOTOS_QN,
        { title: "Car", photos: [own.fileRefId] },
        user,
      );
      expect(receivedPhotoIds).toEqual([own.fileRefId]);
    });
  });

  test("another tenant cannot approve a meta-declared file call and so cannot copy", async () => {
    const TENANT = 91022;
    const owner = admin(TENANT);
    const outsider = admin(TENANT + 1);
    await selectMockProvider(shared.stack, owner);
    const conversationId = randomUUID();
    const { attachmentId, fileRefId } = await uploadAndAttach(shared.stack, owner, conversationId);
    mockProvider.script({
      text: "",
      toolCalls: [
        {
          id: "toolu_meta_3",
          name: PHOTOS_TOOL_NAME,
          input: { title: "Car", photos: ["attachment:1"] },
        },
      ],
      usage: { inputTokens: 0, outputTokens: 0 },
      stopReason: "tool_use",
      respondedModel: "mock-model-v1",
    });
    receivedPhotoIds = [];
    const turns = await streamTurns(shared.stack, owner, {
      conversationId,
      prompt: "Register this photo",
      context: { workspaceId: "ws-1", locale: "en" },
      attachmentIds: [attachmentId],
    });

    await shared.stack.http.writeErr(
      APPROVE_QN,
      { conversationId, proposalTurnId: proposalOf(turns).turnId },
      outsider,
    );

    expect(receivedPhotoIds).toEqual([]);
    expect(await fileRefIds(shared, TENANT)).toEqual([fileRefId]);
    expect(await fileRefIds(shared, TENANT + 1)).toEqual([]);
  });

  test("a read in the same answer as a write runs at once and stays out of the proposal", async () => {
    const TENANT = 91009;
    const user = admin(TENANT);
    await selectMockProvider(shared.stack, user);
    const conversationId = randomUUID();
    mockProvider.script({
      text: "",
      toolCalls: [
        { id: "toolu_mix_read", name: DOC_PING_TOOL_NAME, input: {} },
        { id: "toolu_mix_write", name: DOC_CREATE_TOOL_NAME, input: { title: "Mixed" } },
      ],
      usage: { inputTokens: 0, outputTokens: 0 },
      stopReason: "tool_use",
      respondedModel: "mock-model-v1",
    });
    const turns = await streamTurns(shared.stack, user, {
      conversationId,
      prompt: "Look and create",
      context: { workspaceId: "ws-1", locale: "en" },
    });

    const kinds = turns
      .filter((turn) => turn.role === "assistant")
      .map((turn) => turn.payload.kind);
    expect(kinds).toEqual(["tool", "proposal"]);
    const proposal = proposalOf(turns);
    expect(proposal.payload.calls).toHaveLength(1);
    expect(proposal.payload.calls[0]?.toolName).toBe(DOC_CREATE_TOOL_NAME);

    const approved = await shared.stack.http.writeOk<{
      readonly results: readonly { readonly ok: boolean }[];
    }>(APPROVE_QN, { conversationId, proposalTurnId: proposal.turnId }, user);
    expect(approved.results.map((result) => result.ok)).toEqual([true]);

    mockProvider.script({
      text: "Done.",
      toolCalls: [],
      usage: { inputTokens: 0, outputTokens: 0 },
      stopReason: "end_turn",
    });
    const continuation = await streamTurns(shared.stack, user, {
      conversationId,
      context: { workspaceId: "ws-1", locale: "en" },
    });
    expect(continuation.some((turn) => turn.payload.kind === "error")).toBe(false);
    expect((await docRows(shared, TENANT)).map((doc) => doc.title)).toEqual(["Mixed"]);
  });
});

describe("attachment labels — GDPR forget keeps the copy", () => {
  const FORGET_TENANT_SYSTEM = "00000000-0000-4000-8000-000000000001";
  let forget: LabelStack;

  beforeAll(async () => {
    forget = await createLabelStack({ forget: true });
  });

  afterAll(async () => {
    await forget.stack.cleanup();
  });

  test("forgetting the author removes the attachment and its fileRef, the bound copy and its bytes stay", async () => {
    const TENANT = 91101;
    const tenantId = testTenantId(TENANT);
    const user = admin(TENANT);
    await seedTenantMembership(forget.db, { userId: user.id, tenantId, roles: ["User"] });
    await seedRowViaEventStore(forget.db, userTable, {
      id: user.id,
      tenantId: FORGET_TENANT_SYSTEM,
      email: `user-${user.id}@example.com`,
      passwordHash: "hashed",
      displayName: `User ${user.id}`,
      locale: "de",
      emailVerified: true,
      roles: '["Member"]',
      status: USER_STATUS.DeletionRequested,
      gracePeriodEnd: getTemporal().Instant.fromEpochMilliseconds(Date.now() - 60_000),
    });
    await selectMockProvider(forget.stack, user);
    const conversationId = randomUUID();
    const { attachmentId, fileRefId } = await uploadAndAttach(forget.stack, user, conversationId);
    scriptCreateCall("toolu_forget_1", { title: "Keep me", scan: "attachment:1" });
    const turns = await streamTurns(forget.stack, user, {
      conversationId,
      prompt: "File this scan",
      context: { workspaceId: "ws-1", locale: "en" },
      attachmentIds: [attachmentId],
    });
    await forget.stack.http.writeOk(
      APPROVE_QN,
      { conversationId, proposalTurnId: proposalOf(turns).turnId },
      user,
    );
    const [doc] = await docRows(forget, TENANT);
    const copyId = doc?.scan ?? "";
    const copyBefore = await fileRefRow(forget, TENANT, copyId);
    const originalBefore = await fileRefRow(forget, TENANT, fileRefId);
    expect(copyBefore?.id).toBe(copyId);
    expect(originalBefore?.id).toBe(fileRefId);

    const result = await runForgetCleanup({
      db: forget.db,
      registry: forget.stack.registry,
      now: getTemporal().Now.instant(),
      buildStorageProvider: async () => forget.files,
    });
    expect(result.errors).toEqual([]);

    expect(await fileRefRow(forget, TENANT, fileRefId)).toBeUndefined();
    expect(await forget.files.exists(originalBefore?.storageKey ?? "")).toBe(false);
    expect(await fileRefRow(forget, TENANT, copyId)).toMatchObject({ id: copyId });
    const copyBytes = await forget.files.read(copyBefore?.storageKey ?? "");
    expect(Buffer.from(copyBytes).equals(PDF_BYTES)).toBe(true);
  });
});

describe("app context resolved per turn", () => {
  function scriptAnswer() {
    mockProvider.script({
      text: "Understood.",
      toolCalls: [],
      usage: { inputTokens: 0, outputTokens: 0 },
      stopReason: "end_turn",
    });
  }

  test("the resolver sees the caller and its values reach the provider request", async () => {
    const TENANT = 91010;
    const user = admin(TENANT);
    await selectMockProvider(shared.stack, user);
    appContextResolver = (_ctx, caller) => ({ tenantId: caller.tenantId, market: "DE" });
    scriptAnswer();

    await streamTurns(shared.stack, user, {
      conversationId: randomUUID(),
      prompt: "Which market am I in?",
      context: { workspaceId: "ws-1", locale: "en" },
    });

    const messages = JSON.stringify(sentTurns(mockProvider.requests.at(-1)));
    expect(messages).toContain("## App context");
    expect(messages).toContain(testTenantId(TENANT));
    expect(messages).toContain("DE");
  });

  test("a throwing resolver does not stop the turn and adds no section", async () => {
    const user = admin(91011);
    await selectMockProvider(shared.stack, user);
    appContextResolver = () => {
      throw new Error("settings unavailable");
    };
    scriptAnswer();

    const turns = await streamTurns(shared.stack, user, {
      conversationId: randomUUID(),
      prompt: "Hello",
      context: { workspaceId: "ws-1", locale: "en" },
    });

    expect(turns.some((turn) => turn.payload.kind === "error")).toBe(false);
    expect(turns.some((turn) => turn.payload.kind === "text" && turn.role === "assistant")).toBe(
      true,
    );
    expect(JSON.stringify(sentTurns(mockProvider.requests.at(-1)))).not.toContain("## App context");
  });
});
