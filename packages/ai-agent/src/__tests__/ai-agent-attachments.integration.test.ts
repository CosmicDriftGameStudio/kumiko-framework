// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
// Full-stack integration test for ai-agent's attachment support (PDF/image/
// CSV/TXT natively, DOCX/DOC via document-ingest-foundation). Drives the REAL
// HTTP surface (setupAppTestStack, stack.http, real POST /api/files) exactly
// like ai-agent.integration.test.ts; never createTestDispatcher. Covers:
// attach's own 8-step validation, then stream:turn's attachmentIds wiring
// (dedupe, ownership, feature-gate) and replay-time degradation (deleted
// fileRef, provider mime-type mismatch). The ingest-delivery pipeline has its
// own stack in ai-agent-attachments-ingest.integration.test.ts.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import {
  AGENT_REASONS,
  type AgentTurn,
  ATTACH_QN,
  ATTACHMENT_POLICY_QN,
  aiAgentAttachmentEntity,
  aiAgentAttachmentsUserDataFeature,
  aiAgentConversationEntity,
  aiAgentPermissionEntity,
  aiAgentToolCallEntity,
  aiAgentTurnEntity,
  createAiAgentAttachmentsFeature,
  createAiAgentFeature,
  loadAttachmentsForConversation,
  TURN_STREAM_QN,
} from "@cosmicdrift/kumiko-ai-agent";
import {
  aiFoundationFeature,
  createMockProvider,
  type MockProvider,
  singleModelPlugin,
} from "@cosmicdrift/kumiko-ai-foundation";
import { createAuthFoundationFeature } from "@cosmicdrift/kumiko-bundled-features/auth-foundation";
import { createCapCounterFeature } from "@cosmicdrift/kumiko-bundled-features/cap-counter";
import { createComplianceProfilesFeature } from "@cosmicdrift/kumiko-bundled-features/compliance-profiles";
import { ConfigHandlers, createConfigFeature } from "@cosmicdrift/kumiko-bundled-features/config";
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
import { type DbConnection, selectMany } from "@cosmicdrift/kumiko-framework/db";
import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import {
  createFilesFeature,
  createInMemoryFileProvider,
  fileRefsTable,
  type InMemoryFileProvider,
} from "@cosmicdrift/kumiko-framework/files";
import { testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { getTemporal } from "@cosmicdrift/kumiko-framework/time";
import { promptStoreFeature, promptTemplateVersionEntity } from "@cosmicdrift/kumiko-prompt-store";
import { createLiveDispatcher } from "@cosmicdrift/kumiko-renderer/live";
import { createTenantDb, seedRowViaEventStore } from "@cosmicdrift/kumiko-testing/helpers";
import { type TestStack, unsafeCreateEntityTable } from "@cosmicdrift/kumiko-testing/stack";
import { attachmentLabelMarker } from "../attachments.ts";
import {
  attachPayload,
  buildZipWithoutDocumentXml,
  configExtraContext,
  selectMockProviderOn,
  streamTurnsOn,
  type TestUser,
  tenantUser,
  uploadedFileRefIds,
  uploadFileTo,
} from "./attachment-stack-helpers.ts";
import { sentTurns } from "./sent-turns.ts";

const mockProvider: MockProvider = createMockProvider();

const mockProviderFeature = defineFeature("test-llm-mock", (r) => {
  r.requires({ features: ["ai-foundation"] });
  r.applyExtension({ name: "llmProvider", entity: "mock", ...singleModelPlugin(mockProvider) });
});

// Only accepts text/plain — used to exercise replay degradation when a
// tenant switches provider after a PDF was already attached to history.
const limitedProvider: MockProvider = createMockProvider({ inputMimeTypes: ["text/plain"] });

const limitedProviderFeature = defineFeature("test-llm-mock-limited", (r) => {
  r.requires({ features: ["ai-foundation"] });
  r.applyExtension({
    name: "llmProvider",
    entity: "mock-limited",
    ...singleModelPlugin(limitedProvider),
  });
});

let stack: TestStack;
let db: DbConnection;
let fileProvider: InMemoryFileProvider;

beforeAll(async () => {
  fileProvider = createInMemoryFileProvider();
  stack = await setupAppTestStack(
    [
      createConfigFeature(),
      createTenantFeature(),
      createCapCounterFeature(),
      aiFoundationFeature,
      promptStoreFeature,
      createAiAgentFeature(),
      createAiAgentAttachmentsFeature(),
      mockProviderFeature,
      limitedProviderFeature,
    ],
    {
      includeBundled: false,
      files: { storageProvider: fileProvider },
      extraContext: configExtraContext,
    },
  );
  db = stack.db;

  await unsafeCreateEntityTable(db, tenantEntity);
  await unsafeCreateEntityTable(db, aiAgentTurnEntity);
  await unsafeCreateEntityTable(db, aiAgentConversationEntity);
  await unsafeCreateEntityTable(db, aiAgentToolCallEntity);
  await unsafeCreateEntityTable(db, aiAgentPermissionEntity);
  await unsafeCreateEntityTable(db, promptTemplateVersionEntity, "prompt-template-version");
  await unsafeCreateEntityTable(db, aiAgentAttachmentEntity);
});

afterAll(async () => {
  await stack.cleanup();
});

beforeEach(() => {
  mockProvider.reset();
  limitedProvider.reset();
});

// =============================================================================
// Helpers
// =============================================================================

function admin(tenantNumber: number) {
  return tenantUser(tenantNumber, 1, ["User", "TenantAdmin"]);
}

const selectMockProvider = (user: TestUser) => selectMockProviderOn(stack, user);

const PDF_MAGIC = Buffer.from("%PDF-1.4\n%mock-fixture\n");

function pdfBytes(totalSize = PDF_MAGIC.length): Buffer {
  if (totalSize <= PDF_MAGIC.length) return PDF_MAGIC;
  return Buffer.concat([PDF_MAGIC, Buffer.alloc(totalSize - PDF_MAGIC.length, 0x20)]);
}

const uploadFile = (
  user: TestUser,
  attachmentId: string,
  fileName: string,
  mimeType: string,
  bytes: Buffer,
) => uploadFileTo(stack, user, attachmentId, fileName, mimeType, bytes);

async function fileRefEntityId(
  tenantNumber: number,
  fileRefId: string | undefined,
): Promise<string | null | undefined> {
  const tenantDb = createTenantDb({
    db,
    tenantId: testTenantId(tenantNumber),
    mode: "system",
    reason: "test inspects stored file refs of the tenant",
  });
  const [row] = await selectMany<{ readonly entityId: string | null }>(tenantDb, fileRefsTable, {
    id: fileRefId,
  });
  return row?.entityId;
}

const streamTurns = (user: TestUser, payload: Readonly<Record<string, unknown>>) =>
  streamTurnsOn(stack, user, payload);

// =============================================================================
// attach — 8-step validation
// =============================================================================

describe("ai-agent-attachments:write:attach", () => {
  test("uploads a PDF and attaches it, returning the decrypted fileName", async () => {
    const user = admin(81001);
    await selectMockProvider(user);
    const conversationId = randomUUID();
    const attachmentId = randomUUID();
    await uploadFile(user, attachmentId, "report.pdf", "application/pdf", pdfBytes());

    const result = await stack.http.writeOk<{ id: string; fileName: string; mimeType: string }>(
      ATTACH_QN,
      attachPayload(attachmentId, conversationId),
      user,
    );
    expect(result.id).toBe(attachmentId);
    expect(result.fileName).toBe("report.pdf");
    expect(result.mimeType).toBe("application/pdf");
  });

  test("rejects attaching a fileRef uploaded by a different user", async () => {
    const uploader = admin(81002);
    const attacker = tenantUser(81002, 2, ["User"]);
    const conversationId = randomUUID();
    const attachmentId = randomUUID();
    await uploadFile(uploader, attachmentId, "report.pdf", "application/pdf", pdfBytes());

    const err = await stack.http.writeErr(
      ATTACH_QN,
      attachPayload(attachmentId, conversationId),
      attacker,
    );
    expect(err.details).toMatchObject({ reason: AGENT_REASONS.attachmentNotFound });
    // Nothing bound: the uploader's pending file is untouched and no row exists.
    expect(await fileRefEntityId(81002, uploadedFileRefIds.get(attachmentId))).toBeNull();
    expect(
      await loadAttachmentsForConversation(
        createTenantDb({
          db,
          tenantId: testTenantId(81002),
          mode: "system",
          reason: "test inspects stored file refs of the tenant",
        }),
        stack.registry,
        conversationId,
      ),
    ).toEqual([]);
  });

  test("binds the uploaded fileRef to the attachment id on success", async () => {
    const user = tenantUser(81040, 40, ["User", "TenantAdmin"]);
    await selectMockProvider(user);
    const conversationId = randomUUID();
    const attachmentId = randomUUID();
    await uploadFile(user, attachmentId, "bind.pdf", "application/pdf", pdfBytes());
    const fileRefId = uploadedFileRefIds.get(attachmentId);
    expect(await fileRefEntityId(81040, fileRefId)).toBeNull();

    await stack.http.writeOk(ATTACH_QN, attachPayload(attachmentId, conversationId), user);

    expect(await fileRefEntityId(81040, fileRefId)).toBe(attachmentId);
  });

  test("rejects attaching an already bound fileRef under a new attachment id", async () => {
    const user = tenantUser(81041, 41, ["User", "TenantAdmin"]);
    await selectMockProvider(user);
    const conversationId = randomUUID();
    const attachmentId = randomUUID();
    await uploadFile(user, attachmentId, "once.pdf", "application/pdf", pdfBytes());
    await stack.http.writeOk(ATTACH_QN, attachPayload(attachmentId, conversationId), user);
    const fileRefId = uploadedFileRefIds.get(attachmentId);

    const secondAttachmentId = randomUUID();
    const err = await stack.http.writeErr(
      ATTACH_QN,
      { attachmentId: secondAttachmentId, fileRefId, conversationId },
      user,
    );
    expect(err.details).toMatchObject({ reason: AGENT_REASONS.attachmentNotFound });
    expect(await fileRefEntityId(81041, fileRefId)).toBe(attachmentId);
  });

  test("parallel attaches of one fileRef from two conversations: one wins, the other is attachmentNotFound, one row", async () => {
    const user = tenantUser(81051, 51, ["User", "TenantAdmin"]);
    await selectMockProvider(user);
    const conversationIds = [randomUUID(), randomUUID()];
    const attachmentIds = [randomUUID(), randomUUID()];
    const [firstAttachmentId] = attachmentIds;
    if (firstAttachmentId === undefined) throw new Error("attachment id missing");
    await uploadFile(user, firstAttachmentId, "shared.pdf", "application/pdf", pdfBytes());
    const fileRefId = uploadedFileRefIds.get(firstAttachmentId);

    const outcomes = await Promise.all(
      attachmentIds.map(async (attachmentId, index) => {
        const response = await stack.http.write(
          ATTACH_QN,
          { attachmentId, fileRefId, conversationId: conversationIds[index] },
          user,
        );
        const body: {
          readonly isSuccess: boolean;
          readonly error?: { readonly details?: { readonly reason?: string } };
        } = await response.json();
        return body;
      }),
    );

    expect(outcomes.filter((outcome) => outcome.isSuccess)).toHaveLength(1);
    const loser = outcomes.find((outcome) => !outcome.isSuccess);
    expect(loser?.error?.details?.reason).toBe(AGENT_REASONS.attachmentNotFound);
    const tenantDb = createTenantDb({
      db,
      tenantId: testTenantId(81051),
      mode: "system",
      reason: "test inspects stored file refs of the tenant",
    });
    const rows = await Promise.all(
      conversationIds.map((conversationId) =>
        loadAttachmentsForConversation(tenantDb, stack.registry, conversationId),
      ),
    );
    expect(rows.flat()).toHaveLength(1);
    expect(await fileRefEntityId(81051, fileRefId)).toBe(rows.flat()[0]?.id);
  });

  // No integration case for "declared mimeType doesn't match the required
  // type for its extension" (AGENT_REASONS.attachmentTypeInvalid): Bun's own
  // Request.formData() derives File.type from the filename extension at
  // parse time, both for the FormData-object path (uploadFile) and for a
  // hand-built raw multipart body with an explicit, deliberately-wrong
  // per-part Content-Type header — the declared header never reaches
  // file-routes.ts' `file.type`, so this branch is structurally unreachable
  // via HTTP against this stack. Not covered by a unit test either.

  test("rejects a file whose size exceeds its type's per-type cap", async () => {
    const user = admin(81004);
    await selectMockProvider(user);
    const conversationId = randomUUID();
    const attachmentId = randomUUID();
    // csv cap is 512 KiB; the field-level cap (18mb) still lets this through
    // /api/files, so the per-type cap must be enforced in attach itself.
    const oversized = Buffer.alloc(600 * 1024, 0x61);
    await uploadFile(user, attachmentId, "big.csv", "text/csv", oversized);

    const err = await stack.http.writeErr(
      ATTACH_QN,
      attachPayload(attachmentId, conversationId),
      user,
    );
    expect(err.details).toMatchObject({ reason: AGENT_REASONS.attachmentTooLarge });
  });

  test("rejects PNG bytes uploaded under a .txt name at attach time", async () => {
    const user = admin(81005);
    await selectMockProvider(user);
    const conversationId = randomUUID();
    const attachmentId = randomUUID();
    // /api/files' content check only applies to extensions with a known
    // magic-byte signature — .txt has none, so a real PNG signature saved
    // as .txt passes the route; only attach's UTF-8 check (0x89 isn't
    // valid UTF-8) catches this.
    const pngSignature = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x00,
    ]);
    const upload = await uploadFile(user, attachmentId, "fake.txt", "text/plain", pngSignature);
    expect(upload.status).toBe(201);

    const err = await stack.http.writeErr(
      ATTACH_QN,
      attachPayload(attachmentId, conversationId),
      user,
    );
    expect(err.details).toMatchObject({ reason: AGENT_REASONS.attachmentContentInvalid });
  });

  test("rejects text bytes uploaded as .png at the upload route", async () => {
    const user = admin(81009);
    const attachmentId = randomUUID();
    // kumiko 0.315's /api/files now sniffs bytes for extensions with a known
    // magic-byte signature — a non-PNG body under a .png name never reaches
    // attach at all.
    const upload = await uploadFile(
      user,
      attachmentId,
      "fake.png",
      "image/png",
      Buffer.from("not actually a png"),
    );
    expect(upload.status).toBe(400);
    expect(upload.body?.error).toContain("content_mismatch");
  });

  test("rejects re-attaching the same attachment id", async () => {
    const user = admin(81006);
    await selectMockProvider(user);
    const conversationId = randomUUID();
    const attachmentId = randomUUID();
    await uploadFile(user, attachmentId, "report.pdf", "application/pdf", pdfBytes());
    await stack.http.writeOk(ATTACH_QN, attachPayload(attachmentId, conversationId), user);

    const err = await stack.http.writeErr(
      ATTACH_QN,
      attachPayload(attachmentId, conversationId),
      user,
    );
    expect(err.details).toMatchObject({ reason: AGENT_REASONS.attachmentNotFound });
  });

  test("rejects the 11th attachment in one conversation (count budget)", async () => {
    const user = admin(81007);
    await selectMockProvider(user);
    const conversationId = randomUUID();
    for (let i = 0; i < 10; i++) {
      const attachmentId = randomUUID();
      await uploadFile(user, attachmentId, `f${i}.txt`, "text/plain", Buffer.from("x"));
      await stack.http.writeOk(ATTACH_QN, attachPayload(attachmentId, conversationId), user);
    }
    const attachmentId = randomUUID();
    await uploadFile(user, attachmentId, "f10.txt", "text/plain", Buffer.from("x"));
    const err = await stack.http.writeErr(
      ATTACH_QN,
      attachPayload(attachmentId, conversationId),
      user,
    );
    expect(err.details).toMatchObject({ reason: AGENT_REASONS.attachmentBudgetExceeded });
  });

  test("rejects a second attachment once the conversation's byte budget is exhausted", async () => {
    const user = admin(81008);
    await selectMockProvider(user);
    const conversationId = randomUUID();
    const bigPdf = pdfBytes(10 * 1024 * 1024);

    const firstId = randomUUID();
    await uploadFile(user, firstId, "big1.pdf", "application/pdf", bigPdf);
    await stack.http.writeOk(ATTACH_QN, attachPayload(firstId, conversationId), user);

    const secondId = randomUUID();
    await uploadFile(user, secondId, "big2.pdf", "application/pdf", bigPdf);
    const err = await stack.http.writeErr(ATTACH_QN, attachPayload(secondId, conversationId), user);
    expect(err.details).toMatchObject({ reason: AGENT_REASONS.attachmentBudgetExceeded });
  });

  test("parallel attaches cannot jointly exceed the conversation's byte budget", async () => {
    // Dedicated userNumber: admin()'s shared id=1 attach bucket (30/60s) is already near its ceiling.
    const user = tenantUser(81031, 31, ["User", "TenantAdmin"]);
    await selectMockProvider(user);
    const conversationId = randomUUID();
    const bigPdf = pdfBytes(10 * 1024 * 1024);
    const ids = [randomUUID(), randomUUID()];
    for (const [index, attachmentId] of ids.entries()) {
      await uploadFile(user, attachmentId, `parallel${index}.pdf`, "application/pdf", bigPdf);
    }

    const results = await Promise.allSettled(
      ids.map((attachmentId) =>
        stack.http.writeOk(ATTACH_QN, attachPayload(attachmentId, conversationId), user),
      ),
    );

    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
  });

  test("rejects at attach time when the current provider can't read the type — not silently accepted for later degradation", async () => {
    // A dedicated userNumber, not admin()'s shared id=1 — every admin() call
    // in this file shares ONE "per: user" rate-limit bucket (30/60s), and
    // this test's two attach() calls plus the config-set push the file's
    // cumulative admin-bucket usage past that ceiling.
    const user = tenantUser(81009, 9, ["User", "TenantAdmin"]);
    const conversationId = randomUUID();
    const attachmentId = randomUUID();
    await uploadFile(user, attachmentId, "report.pdf", "application/pdf", pdfBytes());
    await stack.http.writeOk(
      ConfigHandlers.set,
      { key: "ai-foundation:config:text-connection", value: "mock-limited" }, // inputMimeTypes: ["text/plain"]
      user,
    );

    const err = await stack.http.writeErr(
      ATTACH_QN,
      attachPayload(attachmentId, conversationId),
      user,
    );
    expect(err.details).toMatchObject({ reason: AGENT_REASONS.attachmentTypeInvalid });

    // No row was created by the rejected attempt: switching to a provider
    // that DOES support PDFs lets the SAME attachmentId attach
    // successfully, instead of failing with attachmentDuplicate.
    await selectMockProvider(user);
    await stack.http.writeOk(ATTACH_QN, attachPayload(attachmentId, conversationId), user);
  });
});

// =============================================================================
// stream:turn — attachmentIds wiring
// =============================================================================

describe("ai-agent:stream:turn with attachmentIds", () => {
  test("accepts a valid attachmentId and the prompt turn carries it", async () => {
    const user = admin(81101);
    await selectMockProvider(user);
    const conversationId = randomUUID();
    const attachmentId = randomUUID();
    const upload = await uploadFile(
      user,
      attachmentId,
      "report.pdf",
      "application/pdf",
      pdfBytes(),
    );
    await stack.http.writeOk(ATTACH_QN, attachPayload(attachmentId, conversationId), user);

    mockProvider.script({
      text: "Got it.",
      toolCalls: [],
      usage: { inputTokens: 0, outputTokens: 0 },
      stopReason: "end_turn",
    });

    const turns = await streamTurns(user, {
      conversationId,
      prompt: "Summarize the attached PDF",
      context: { workspaceId: "ws-1", locale: "en" },
      attachmentIds: [attachmentId],
    });

    const promptTurn = turns.find((t) => t.payload.kind === "text" && t.role === "user");
    if (promptTurn?.payload.kind !== "text") throw new Error("expected a user text turn");
    expect(promptTurn.payload.attachments?.[0]?.id).toBe(attachmentId);
    expect(promptTurn.payload.attachments?.[0]?.fileRefId).toBe(upload.fileRefId);

    // Positive control for the degradation tests below: a supported
    // attachment on a capable provider must actually reach the model as a
    // document block, not silently fall back to the placeholder text.
    const messagesText = JSON.stringify(sentTurns(mockProvider.requests.at(-1)));
    expect(messagesText).toContain('"type":"document"');
    expect(messagesText).toContain("application/pdf");
    expect(messagesText).not.toContain("no longer available");
  });

  test("a later turn on the same (still capable) provider still carries the attachment, with no new attachmentIds", async () => {
    // Dedicated userNumber — see the rate-limit-bucket comment on "rejects
    // at attach time..." above; this test's extra attach + two stream calls
    // would otherwise share admin()'s single file-wide bucket.
    const user = tenantUser(81104, 9, ["User", "TenantAdmin"]);
    await selectMockProvider(user);
    const conversationId = randomUUID();
    const attachmentId = randomUUID();
    await uploadFile(user, attachmentId, "report.pdf", "application/pdf", pdfBytes());
    await stack.http.writeOk(ATTACH_QN, attachPayload(attachmentId, conversationId), user);

    mockProvider.script({
      text: "Got it.",
      toolCalls: [],
      usage: { inputTokens: 0, outputTokens: 0 },
      stopReason: "end_turn",
    });
    await streamTurns(user, {
      conversationId,
      prompt: "Summarize the attached PDF",
      context: { workspaceId: "ws-1", locale: "en" },
      attachmentIds: [attachmentId],
    });

    // A genuine follow-up turn: no attachmentIds on the payload at all —
    // the document must still reach the model via history replay, proving
    // "the agent references it in later turns too", not just the turn it
    // was attached on.
    mockProvider.script({
      text: "Section 2 covers pricing.",
      toolCalls: [],
      usage: { inputTokens: 0, outputTokens: 0 },
      stopReason: "end_turn",
    });
    await streamTurns(user, {
      conversationId,
      prompt: "What does section 2 say?",
      context: { workspaceId: "ws-1", locale: "en" },
    });

    const messagesText = JSON.stringify(sentTurns(mockProvider.requests.at(-1)));
    expect(messagesText).toContain('"type":"document"');
    expect(messagesText).not.toContain("no longer available");
  });

  test("rejects an attachmentId owned by a different user's conversation", async () => {
    const owner = admin(81102);
    const otherUser = tenantUser(81102, 2, ["User"]);
    // Config is tenant-scoped, not user-scoped — set it once via the admin.
    await selectMockProvider(owner);
    const ownerConversationId = randomUUID();
    const attachmentId = randomUUID();
    await uploadFile(owner, attachmentId, "report.pdf", "application/pdf", pdfBytes());
    await stack.http.writeOk(ATTACH_QN, attachPayload(attachmentId, ownerConversationId), owner);

    const otherConversationId = randomUUID();
    let thrown: unknown;
    try {
      await streamTurns(otherUser, {
        conversationId: otherConversationId,
        prompt: "Summarize this",
        context: { workspaceId: "ws-1", locale: "en" },
        attachmentIds: [attachmentId],
      });
    } catch (e) {
      thrown = e;
    }
    expect(thrown).toMatchObject({ details: { reason: AGENT_REASONS.attachmentNotFound } });
  });

  test("rejects re-using an attachmentId already referenced by an earlier turn", async () => {
    const user = admin(81103);
    await selectMockProvider(user);
    const conversationId = randomUUID();
    const attachmentId = randomUUID();
    await uploadFile(user, attachmentId, "report.pdf", "application/pdf", pdfBytes());
    await stack.http.writeOk(ATTACH_QN, attachPayload(attachmentId, conversationId), user);

    mockProvider.script({
      text: "Ok.",
      toolCalls: [],
      usage: { inputTokens: 0, outputTokens: 0 },
      stopReason: "end_turn",
    });
    await streamTurns(user, {
      conversationId,
      prompt: "First mention",
      context: { workspaceId: "ws-1", locale: "en" },
      attachmentIds: [attachmentId],
    });

    mockProvider.script({
      text: "Ok again.",
      toolCalls: [],
      usage: { inputTokens: 0, outputTokens: 0 },
      stopReason: "end_turn",
    });
    let thrown: unknown;
    try {
      await streamTurns(user, {
        conversationId,
        prompt: "Second mention",
        context: { workspaceId: "ws-1", locale: "en" },
        attachmentIds: [attachmentId],
      });
    } catch (e) {
      thrown = e;
    }
    expect(thrown).toMatchObject({ details: { reason: AGENT_REASONS.attachmentAlreadyAttached } });
  });

  test("rejects attachmentIds on a continuation without a prompt instead of dropping them", async () => {
    const user = tenantUser(81021, 9, ["User", "TenantAdmin"]);
    await selectMockProvider(user);
    const conversationId = randomUUID();
    const attachmentId = randomUUID();
    await uploadFile(user, attachmentId, "report.pdf", "application/pdf", pdfBytes());
    await stack.http.writeOk(ATTACH_QN, attachPayload(attachmentId, conversationId), user);

    const requestsBefore = mockProvider.requests.length;
    let thrown: unknown;
    try {
      await streamTurns(user, {
        conversationId,
        context: { workspaceId: "ws-1", locale: "en" },
        attachmentIds: [attachmentId],
      });
    } catch (e) {
      thrown = e;
    }
    expect(thrown).toMatchObject({ code: "validation_error" });
    expect(mockProvider.requests.length).toBe(requestsBefore);
  });
});

// =============================================================================
// Replay degradation — deleted fileRef, provider mime-type mismatch
// =============================================================================

describe("ai-agent:stream:turn — attachment replay degradation", () => {
  test("replays with a placeholder once the underlying fileRef is deleted", async () => {
    const user = admin(81201);
    await selectMockProvider(user);
    const conversationId = randomUUID();
    const attachmentId = randomUUID();
    const upload = await uploadFile(
      user,
      attachmentId,
      "report.pdf",
      "application/pdf",
      pdfBytes(),
    );
    await stack.http.writeOk(ATTACH_QN, attachPayload(attachmentId, conversationId), user);

    mockProvider.script({
      text: "Noted.",
      toolCalls: [],
      usage: { inputTokens: 0, outputTokens: 0 },
      stopReason: "end_turn",
    });
    await streamTurns(user, {
      conversationId,
      prompt: "Remember this PDF",
      context: { workspaceId: "ws-1", locale: "en" },
      attachmentIds: [attachmentId],
    });

    // Simulate the uploader deleting the underlying file out from under the
    // conversation — replay must degrade, not throw. DELETE /api/files
    // targets the fileRef's own id, not the ai-agent-attachment row's id.
    const token = await stack.jwt.sign(user);
    const deleteRes = await stack.app.request(`/api/files/${upload.fileRefId}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(deleteRes.status).toBeGreaterThanOrEqual(200);
    expect(deleteRes.status).toBeLessThan(300);

    mockProvider.script({
      text: "Second reply.",
      toolCalls: [],
      usage: { inputTokens: 0, outputTokens: 0 },
      stopReason: "end_turn",
    });
    await streamTurns(user, {
      conversationId,
      prompt: "Follow-up question",
      context: { workspaceId: "ws-1", locale: "en" },
    });

    // Conversation history (incl. attachment placeholders) rides as non-system cacheable turns.
    const lastRequest = mockProvider.requests.at(-1);
    const messagesText = JSON.stringify(sentTurns(lastRequest));
    expect(messagesText).toContain("no longer available");
  });

  test("replays with a placeholder when the current provider doesn't support the attachment's mime type", async () => {
    const user = admin(81202);
    await selectMockProvider(user); // "mock" — full inputMimeTypes support
    const conversationId = randomUUID();
    const attachmentId = randomUUID();
    await uploadFile(user, attachmentId, "report.pdf", "application/pdf", pdfBytes());
    await stack.http.writeOk(ATTACH_QN, attachPayload(attachmentId, conversationId), user);

    mockProvider.script({
      text: "Got it.",
      toolCalls: [],
      usage: { inputTokens: 0, outputTokens: 0 },
      stopReason: "end_turn",
    });
    await streamTurns(user, {
      conversationId,
      prompt: "Summarize the attached PDF",
      context: { workspaceId: "ws-1", locale: "en" },
      attachmentIds: [attachmentId],
    });

    // Tenant switches to a provider that can't read PDFs (inputMimeTypes:
    // ["text/plain"]) — the earlier turn's attachment must degrade to the
    // placeholder on replay, not throw or silently vanish from the prompt.
    await stack.http.writeOk(
      ConfigHandlers.set,
      { key: "ai-foundation:config:text-connection", value: "mock-limited" },
      user,
    );

    limitedProvider.script({
      text: "Ok.",
      toolCalls: [],
      usage: { inputTokens: 0, outputTokens: 0 },
      stopReason: "end_turn",
    });
    await streamTurns(user, {
      conversationId,
      prompt: "Follow-up question",
      context: { workspaceId: "ws-1", locale: "en" },
    });

    const lastRequest = limitedProvider.requests.at(-1);
    const messagesText = JSON.stringify(sentTurns(lastRequest));
    expect(messagesText).toContain("no longer available");
  });
});

// =============================================================================
// attachment-policy query + feature-gate
// =============================================================================

describe("ai-agent:query:attachment-policy", () => {
  test("returns the attachment type/budget policy when the attachments feature is mounted", async () => {
    const user = admin(81301);
    const policy = await stack.http.queryOk<{
      enabled: boolean;
      maxAttachmentsPerConversation: number;
    }>(ATTACHMENT_POLICY_QN, {}, user);
    expect(policy.enabled).toBe(true);
    expect(policy.maxAttachmentsPerConversation).toBe(10);
  });

  test("narrows `types` to the current provider's effective list, not the static superset", async () => {
    const user = admin(81302);
    await stack.http.writeOk(
      ConfigHandlers.set,
      { key: "ai-foundation:config:text-connection", value: "mock-limited" }, // inputMimeTypes: ["text/plain"]
      user,
    );
    const policy = await stack.http.queryOk<{
      enabled: boolean;
      types: readonly { mimeType: string }[];
    }>(ATTACHMENT_POLICY_QN, {}, user);
    expect(policy.enabled).toBe(true);
    expect(policy.types.map((type) => type.mimeType)).toEqual(["text/plain"]);
  });

  test("answers with no accepted types instead of failing when the chosen connection no longer exists", async () => {
    const user = admin(81303);
    await stack.http.writeOk(
      ConfigHandlers.set,
      { key: "ai-foundation:config:text-connection", value: "no-such-connection" },
      user,
    );
    const policy = await stack.http.queryOk<{
      enabled: boolean;
      types: readonly { mimeType: string }[];
    }>(ATTACHMENT_POLICY_QN, {}, user);
    expect(policy.enabled).toBe(true);
    expect(policy.types).toEqual([]);
  });
});

describe("ai-agent:stream:turn — attachmentIds without the attachments feature mounted", () => {
  test("fails with attachmentsDisabled when ai-agent-attachments isn't mounted", async () => {
    const bareStack = await setupAppTestStack(
      [
        createConfigFeature(),
        createTenantFeature(),
        createCapCounterFeature(),
        aiFoundationFeature,
        promptStoreFeature,
        createAiAgentFeature(),
        mockProviderFeature,
      ],
      { includeBundled: false, extraContext: configExtraContext },
    );
    try {
      await unsafeCreateEntityTable(bareStack.db, tenantEntity);
      await unsafeCreateEntityTable(bareStack.db, aiAgentTurnEntity);
      await unsafeCreateEntityTable(bareStack.db, aiAgentConversationEntity);
      await unsafeCreateEntityTable(bareStack.db, aiAgentToolCallEntity);
      await unsafeCreateEntityTable(bareStack.db, aiAgentPermissionEntity);
      await unsafeCreateEntityTable(
        bareStack.db,
        promptTemplateVersionEntity,
        "prompt-template-version",
      );

      const user = admin(81401);
      await bareStack.http.writeOk(
        ConfigHandlers.set,
        { key: "ai-foundation:config:text-connection", value: "mock" },
        user,
      );
      const authJwt = await bareStack.jwt.sign(user);
      const csrfToken = "test-csrf-token";
      const fetchImpl = (async (url: unknown, init?: RequestInit) => {
        return bareStack.app.request(String(url), {
          ...(init ?? {}),
          headers: {
            ...(init?.headers ?? {}),
            Cookie: `kumiko_auth=${authJwt}; kumiko_csrf=${csrfToken}`,
          },
        });
      }) as unknown as typeof fetch;
      const dispatcher = createLiveDispatcher({ fetch: fetchImpl, readCsrf: () => csrfToken });
      let thrown: unknown;
      try {
        for await (const _turn of dispatcher.stream<AgentTurn>(TURN_STREAM_QN, {
          conversationId: randomUUID(),
          prompt: "hi",
          context: { workspaceId: "ws-1", locale: "en" },
          attachmentIds: [randomUUID()],
        })) {
          // draining
        }
      } catch (e) {
        thrown = e;
      }
      expect(thrown).toMatchObject({ details: { reason: AGENT_REASONS.attachmentsDisabled } });
    } finally {
      await bareStack.cleanup();
    }
  });
});

// =============================================================================
// Provider content-block shape by attachment type, plain-text flow, replay
// =============================================================================

describe("ai-agent:stream:turn — provider content-block shape by attachment type", () => {
  test("PNG reaches the provider as an image block, CSV/TXT as document blocks with text, and a follow-up turn without attachmentIds still replays all three", async () => {
    const user = tenantUser(81501, 10, ["User", "TenantAdmin"]);
    await selectMockProvider(user);
    const conversationId = randomUUID();

    const pngBytes = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x00,
    ]);
    const csvBytes = Buffer.from("a,b\n1,2\n");
    const txtBytes = Buffer.from("hello world");

    const pngId = randomUUID();
    const csvId = randomUUID();
    const txtId = randomUUID();
    await uploadFile(user, pngId, "chart.png", "image/png", pngBytes);
    await uploadFile(user, csvId, "data.csv", "text/csv", csvBytes);
    await uploadFile(user, txtId, "notes.txt", "text/plain", txtBytes);
    await stack.http.writeOk(ATTACH_QN, attachPayload(pngId, conversationId), user);
    await stack.http.writeOk(ATTACH_QN, attachPayload(csvId, conversationId), user);
    await stack.http.writeOk(ATTACH_QN, attachPayload(txtId, conversationId), user);

    mockProvider.script({
      text: "Got all three.",
      toolCalls: [],
      usage: { inputTokens: 0, outputTokens: 0 },
      stopReason: "end_turn",
    });
    await streamTurns(user, {
      conversationId,
      prompt: "Look at these files",
      context: { workspaceId: "ws-1", locale: "en" },
      attachmentIds: [pngId, csvId, txtId],
    });

    const blocksOf = (requestIndex: number) => {
      const request = mockProvider.requests.at(requestIndex);
      return sentTurns(request).flatMap((m) => (Array.isArray(m.content) ? m.content : []));
    };

    const firstBlocks = blocksOf(-1);
    expect(firstBlocks).toContainEqual(
      expect.objectContaining({ type: "image", mimeType: "image/png" }),
    );
    expect(firstBlocks).toContainEqual(
      expect.objectContaining({
        type: "document",
        mimeType: "text/csv",
        text: expect.stringContaining("a,b"),
      }),
    );
    expect(firstBlocks).toContainEqual(
      expect.objectContaining({ type: "document", mimeType: "text/plain", text: "hello world" }),
    );

    mockProvider.script({
      text: "Still here.",
      toolCalls: [],
      usage: { inputTokens: 0, outputTokens: 0 },
      stopReason: "end_turn",
    });
    await streamTurns(user, {
      conversationId,
      prompt: "Follow-up, no new attachments",
      context: { workspaceId: "ws-1", locale: "en" },
    });

    const secondBlocks = blocksOf(-1);
    expect(secondBlocks).toContainEqual(
      expect.objectContaining({ type: "image", mimeType: "image/png" }),
    );
    expect(secondBlocks).toContainEqual(
      expect.objectContaining({ type: "document", mimeType: "text/csv" }),
    );
    expect(secondBlocks).toContainEqual(
      expect.objectContaining({ type: "document", mimeType: "text/plain" }),
    );
  });
});

describe("ai-agent:stream:turn — attachment replay order", () => {
  test("attachments of two earlier turns replay in history order with their labels", async () => {
    const user = tenantUser(81560, 10, ["User", "TenantAdmin"]);
    await selectMockProvider(user);
    const conversationId = randomUUID();

    const pngBytes = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x00,
    ]);
    const pngId = randomUUID();
    const txtId = randomUUID();
    await uploadFile(user, pngId, "chart.png", "image/png", pngBytes);
    await uploadFile(user, txtId, "notes.txt", "text/plain", Buffer.from("hello"));
    await stack.http.writeOk(ATTACH_QN, attachPayload(pngId, conversationId), user);
    await stack.http.writeOk(ATTACH_QN, attachPayload(txtId, conversationId), user);

    const answer = {
      text: "Noted.",
      toolCalls: [],
      usage: { inputTokens: 0, outputTokens: 0 },
      stopReason: "end_turn",
    } as const;
    mockProvider.script(answer);
    await streamTurns(user, {
      conversationId,
      prompt: "First file",
      context: { workspaceId: "ws-1", locale: "en" },
      attachmentIds: [pngId],
    });
    mockProvider.script(answer);
    await streamTurns(user, {
      conversationId,
      prompt: "Second file",
      context: { workspaceId: "ws-1", locale: "en" },
      attachmentIds: [txtId],
    });
    mockProvider.script(answer);
    await streamTurns(user, {
      conversationId,
      prompt: "Plain follow-up",
      context: { workspaceId: "ws-1", locale: "en" },
    });

    const messagesWithAttachments = sentTurns(mockProvider.requests.at(-1)).filter((m) =>
      Array.isArray(m.content),
    );
    expect(messagesWithAttachments).toHaveLength(2);
    const [pngBlocks, txtBlocks] = messagesWithAttachments.map((m) =>
      Array.isArray(m.content) ? m.content : [],
    );
    const pngImageAt = (pngBlocks ?? []).findIndex((b) => b.type === "image");
    expect((pngBlocks ?? [])[pngImageAt - 1]).toEqual({
      type: "text",
      text: attachmentLabelMarker(1),
    });
    const txtDocumentAt = (txtBlocks ?? []).findIndex((b) => b.type === "document");
    expect((txtBlocks ?? [])[txtDocumentAt - 1]).toEqual({
      type: "text",
      text: attachmentLabelMarker(2),
    });
  });
});

describe("ai-agent:stream:turn — plain text flow is unchanged without attachments", () => {
  test("a turn without attachments keeps `content` a plain string in the provider request", async () => {
    const user = tenantUser(81502, 10, ["User", "TenantAdmin"]);
    await selectMockProvider(user);
    const conversationId = randomUUID();

    mockProvider.script({
      text: "Sure.",
      toolCalls: [],
      usage: { inputTokens: 0, outputTokens: 0 },
      stopReason: "end_turn",
    });
    await streamTurns(user, {
      conversationId,
      prompt: "Just text, no files",
      context: { workspaceId: "ws-1", locale: "en" },
    });

    const request = mockProvider.requests.at(-1);
    const userMessage = sentTurns(request).find((m) => m.role === "user");
    expect(typeof userMessage?.content).toBe("string");
  });
});

// =============================================================================
// File download route — cross-user / cross-tenant isolation
// =============================================================================

describe("GET /api/files/:id — cross-user / cross-tenant isolation of an attached file", () => {
  test("another user of the same tenant gets 404; a user of a foreign tenant gets 404 on GET and attachmentNotFound on attach", async () => {
    // Dedicated userNumbers (11/12/13) — admin()'s shared id=1 bucket is
    // already near its 30/60s ceiling from the rest of this file's tests.
    const owner = tenantUser(81503, 11, ["User", "TenantAdmin"]);
    const sameTenantUser = tenantUser(81503, 12, ["User"]);
    const foreignTenantUser = tenantUser(81504, 13, ["User", "TenantAdmin"]);
    await selectMockProvider(owner);
    const conversationId = randomUUID();
    const attachmentId = randomUUID();
    const upload = await uploadFile(
      owner,
      attachmentId,
      "report.pdf",
      "application/pdf",
      pdfBytes(),
    );
    await stack.http.writeOk(ATTACH_QN, attachPayload(attachmentId, conversationId), owner);

    async function getFile(user: TestUser): Promise<number> {
      const token = await stack.jwt.sign(user);
      const res = await stack.app.request(`/api/files/${upload.fileRefId}`, {
        method: "GET",
        headers: { Authorization: `Bearer ${token}` },
      });
      return res.status;
    }

    // The uploader can load the preview image the card shows.
    expect(await getFile(owner)).toBe(200);
    expect(await getFile(sameTenantUser)).toBe(404);
    expect(await getFile(foreignTenantUser)).toBe(404);

    const err = await stack.http.writeErr(
      ATTACH_QN,
      attachPayload(attachmentId, randomUUID()),
      foreignTenantUser,
    );
    expect(err.details).toMatchObject({ reason: AGENT_REASONS.attachmentNotFound });
  });
});

// =============================================================================
// DOCX/DOC without document-ingest-foundation mounted — the upload route now
// accepts the extension (it's in AI_AGENT_ATTACHMENT_TYPES), but attach's own
// resolveAttachmentDelivery check rejects it: no ingest provider is mounted
// in THIS stack, and the mock provider never reads docx natively either.
// =============================================================================

describe("attach — DOCX rejected when no document-ingest provider is mounted", () => {
  test("uploading a .docx succeeds at POST /api/files but attach rejects it as attachmentTypeInvalid", async () => {
    const user = tenantUser(81505, 14, ["User", "TenantAdmin"]);
    await selectMockProvider(user);
    const conversationId = randomUUID();
    const attachmentId = randomUUID();
    const upload = await uploadFile(
      user,
      attachmentId,
      "resume.docx",
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      Buffer.from(buildZipWithoutDocumentXml()),
    );
    expect(upload.status).toBe(201);

    const err = await stack.http.writeErr(
      ATTACH_QN,
      attachPayload(attachmentId, conversationId),
      user,
    );
    expect(err.details).toMatchObject({ reason: AGENT_REASONS.attachmentTypeInvalid });
  });
});

// =============================================================================
// Upload-route client-declared MIME variants
// =============================================================================

describe("attach — declared-MIME variants the upload route accepts", () => {
  // Same Bun formData() extension-canonicalization noted above:
  // File.type ends up derived from the filename, not the `type` passed to
  // `new File(...)`, so this doesn't independently prove a mismatched
  // client-declared MIME survives — it proves the extension-derived variants
  // (jpg/jpeg/csv) all attach, which is what's reachable via this stack.
  test("a .jpg uploaded as image/jpg or image/jpeg, and a .csv uploaded as text/csv, all attach successfully", async () => {
    const user = tenantUser(81506, 15, ["User", "TenantAdmin"]);
    await selectMockProvider(user);
    const conversationId = randomUUID();
    const jpegBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);

    const jpgAsImageJpgId = randomUUID();
    await uploadFile(user, jpgAsImageJpgId, "photo1.jpg", "image/jpg", jpegBytes);
    const jpgResult = await stack.http.writeOk<{ mimeType: string }>(
      ATTACH_QN,
      attachPayload(jpgAsImageJpgId, conversationId),
      user,
    );
    expect(jpgResult.mimeType).toBe("image/jpeg");

    const jpgAsImageJpegId = randomUUID();
    await uploadFile(user, jpgAsImageJpegId, "photo2.jpg", "image/jpeg", jpegBytes);
    const jpegResult = await stack.http.writeOk<{ mimeType: string }>(
      ATTACH_QN,
      attachPayload(jpgAsImageJpegId, conversationId),
      user,
    );
    expect(jpegResult.mimeType).toBe("image/jpeg");

    const csvId = randomUUID();
    await uploadFile(user, csvId, "data.csv", "text/csv", Buffer.from("a,b\n1,2\n"));
    const csvResult = await stack.http.writeOk<{ mimeType: string }>(
      ATTACH_QN,
      attachPayload(csvId, conversationId),
      user,
    );
    expect(csvResult.mimeType).toBe("text/csv");
  });
});

// =============================================================================
// attachmentForbidden — a conversation with no turns yet, but an existing
// foreign attachment row
// =============================================================================

describe("ai-agent-attachments:write:attach — attachmentForbidden ordering", () => {
  test("user B attaching into user A's conversation (no turns yet, A already has an attachment row) fails with attachmentForbidden", async () => {
    const userA = tenantUser(81507, 16, ["User", "TenantAdmin"]);
    const userB = tenantUser(81507, 17, ["User"]);
    await selectMockProvider(userA);
    const conversationId = randomUUID();

    const aAttachmentId = randomUUID();
    await uploadFile(userA, aAttachmentId, "a.pdf", "application/pdf", pdfBytes());
    await stack.http.writeOk(ATTACH_QN, attachPayload(aAttachmentId, conversationId), userA);

    const bAttachmentId = randomUUID();
    await uploadFile(userB, bAttachmentId, "b.pdf", "application/pdf", pdfBytes());
    const err = await stack.http.writeErr(
      ATTACH_QN,
      attachPayload(bAttachmentId, conversationId),
      userB,
    );
    expect(err.details).toMatchObject({ reason: AGENT_REASONS.attachmentForbidden });
  });
});

// =============================================================================
// GDPR forget — real runForgetCleanup pipeline (same setup as
// user-data-rights/__tests__/file-binary-forget-cleanup.integration.test.ts):
// ai_agent_attachments row + fileRef row + storage binary.
// =============================================================================

const FORGET_TENANT_SYSTEM = "00000000-0000-4000-8000-000000000001";

type Instant = InstanceType<ReturnType<typeof getTemporal>["Instant"]>;
const forgetNow = (): Instant => getTemporal().Now.instant();
const forgetPastInstant = (): Instant =>
  getTemporal().Instant.fromEpochMilliseconds(Date.now() - 60_000);

async function seedForgetUser(db: DbConnection, id: string): Promise<void> {
  await seedRowViaEventStore(db, userTable, {
    id,
    tenantId: FORGET_TENANT_SYSTEM,
    email: `user-${id}@example.com`,
    passwordHash: "hashed",
    displayName: `User ${id}`,
    locale: "de",
    emailVerified: true,
    roles: '["Member"]',
    status: USER_STATUS.DeletionRequested,
    gracePeriodEnd: forgetPastInstant(),
  });
}

describe("GDPR forget — ai_agent_attachments row, fileRef row and binary", () => {
  let forgetStack: TestStack;
  let forgetDb: DbConnection;
  let forgetFileProvider: InMemoryFileProvider;

  beforeAll(async () => {
    forgetFileProvider = createInMemoryFileProvider();
    forgetStack = await setupAppTestStack(
      [
        createConfigFeature(),
        createTenantFeature(),
        createUserFeature(),
        createAuthFoundationFeature(),
        createSessionsFeature(),
        createFilesFeature(),
        createFileFoundationFeature(),
        createDataRetentionFeature(),
        createComplianceProfilesFeature(),
        createUserDataRightsFeature(),
        createUserDataRightsDefaultsFeature(),
        createCapCounterFeature(),
        aiFoundationFeature,
        promptStoreFeature,
        createAiAgentFeature(),
        createAiAgentAttachmentsFeature(),
        aiAgentAttachmentsUserDataFeature,
        mockProviderFeature,
      ],
      {
        includeBundled: false,
        files: { storageProvider: forgetFileProvider },
        extraContext: configExtraContext,
      },
    );
    forgetDb = forgetStack.db;

    await unsafeCreateEntityTable(forgetDb, tenantEntity);
    await unsafeCreateEntityTable(forgetDb, tenantMembershipEntity);
    await unsafeCreateEntityTable(forgetDb, userEntity);
    await unsafeCreateEntityTable(forgetDb, userSessionEntity);
    await unsafeCreateEntityTable(forgetDb, tenantRetentionOverrideEntity);
    await unsafeCreateEntityTable(forgetDb, aiAgentTurnEntity);
    await unsafeCreateEntityTable(forgetDb, aiAgentConversationEntity);
    await unsafeCreateEntityTable(forgetDb, aiAgentToolCallEntity);
    await unsafeCreateEntityTable(forgetDb, aiAgentPermissionEntity);
    await unsafeCreateEntityTable(forgetDb, promptTemplateVersionEntity, "prompt-template-version");
    await unsafeCreateEntityTable(forgetDb, aiAgentAttachmentEntity);
  });

  afterAll(async () => {
    await forgetStack.cleanup();
  });

  test("forgetting the author hard-deletes the attachment row, the fileRef row and the binary", async () => {
    const tenantId = testTenantId(81601);
    const user = tenantUser(81601, 20, ["User", "TenantAdmin"]);
    await seedTenantMembership(forgetDb, { userId: user.id, tenantId, roles: ["User"] });
    await seedForgetUser(forgetDb, user.id);

    await forgetStack.http.writeOk(
      ConfigHandlers.set,
      { key: "ai-foundation:config:text-connection", value: "mock" },
      user,
    );

    const conversationId = randomUUID();
    const attachmentId = randomUUID();
    const token = await forgetStack.jwt.sign(user);
    const formData = new FormData();
    formData.append(
      "file",
      new File([new Uint8Array(pdfBytes())], "report.pdf", { type: "application/pdf" }),
    );
    formData.append("entityType", "ai-agent-attachment");
    formData.append("fieldName", "file");
    const uploadRes = await forgetStack.app.request("/api/files", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: formData,
    });
    expect(uploadRes.status).toBe(201);
    const uploadBody = (await uploadRes.json()) as { id: string };

    uploadedFileRefIds.set(attachmentId, uploadBody.id);
    await forgetStack.http.writeOk(ATTACH_QN, attachPayload(attachmentId, conversationId), user);

    const storageKeys = forgetFileProvider.keys();
    expect(storageKeys).toHaveLength(1);
    const storageKey = storageKeys[0] as string;
    expect(await forgetFileProvider.exists(storageKey)).toBe(true);

    const result = await runForgetCleanup({
      db: forgetDb,
      registry: forgetStack.registry,
      now: forgetNow(),
      buildStorageProvider: async () => forgetFileProvider,
    });
    expect(result.errors).toEqual([]);
    expect(result.processedUserIds).toContain(user.id);

    const tenantDb = createTenantDb({
      db: forgetDb,
      tenantId,
      mode: "system",
      reason: "test inspects stored file refs of the tenant",
    });
    const remainingAttachments = await loadAttachmentsForConversation(
      tenantDb,
      forgetStack.registry,
      conversationId,
    );
    expect(remainingAttachments).toEqual([]);

    const remainingFileRefs = await selectMany<{ readonly id: string }>(tenantDb, fileRefsTable, {
      id: uploadBody.id,
    });
    expect(remainingFileRefs).toEqual([]);
    expect(await forgetFileProvider.exists(storageKey)).toBe(false);
  });
});
