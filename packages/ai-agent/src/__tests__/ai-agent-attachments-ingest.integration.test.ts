// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
// DOCX delivery via document-ingest-foundation and a test-local ingest provider.
// `jobs: { consumerLane: "worker" }` + `drainJobs()` drives the worker-lane job.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  AGENT_REASONS,
  AI_AGENT_INGEST_ONLY_MIME_TYPES,
  ATTACH_QN,
  ATTACHMENT_STATUS_QN,
  type AttachmentStatusEntry,
  aiAgentAttachmentEntity,
  aiAgentConversationEntity,
  aiAgentPermissionEntity,
  aiAgentToolCallEntity,
  aiAgentTurnEntity,
  createAiAgentAttachmentsFeature,
  createAiAgentFeature,
  INGEST_FAILURE_REASON,
} from "@cosmicdrift/kumiko-ai-agent";
import {
  aiFoundationFeature,
  createMockProvider,
  type MockProvider,
  singleModelPlugin,
} from "@cosmicdrift/kumiko-ai-foundation";
import { createCapCounterFeature } from "@cosmicdrift/kumiko-bundled-features/cap-counter";
import { createComplianceProfilesFeature } from "@cosmicdrift/kumiko-bundled-features/compliance-profiles";
import { createConfigFeature } from "@cosmicdrift/kumiko-bundled-features/config";
import {
  createDocumentIngestFoundationFeature,
  documentExtractEntity,
  documentIngestProviderTrigger,
  documentIngestRequestedPayloadSchema,
  EXT_DOCUMENT_INGEST_PROVIDER,
  writeDocumentExtractForLiveFileRef,
} from "@cosmicdrift/kumiko-bundled-features/document-ingest-foundation";
import { createJobsFeature } from "@cosmicdrift/kumiko-bundled-features/jobs";
import { createTenantFeature, tenantEntity } from "@cosmicdrift/kumiko-bundled-features/tenant";
import { createTenantLifecycleFeature } from "@cosmicdrift/kumiko-bundled-features/tenant-lifecycle";
import { setupAppTestStack } from "@cosmicdrift/kumiko-dev-server/testing";
import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import {
  createInMemoryFileProvider,
  type InMemoryFileProvider,
} from "@cosmicdrift/kumiko-framework/files";
import { promptStoreFeature, promptTemplateVersionEntity } from "@cosmicdrift/kumiko-prompt-store";
import { type TestStack, unsafeCreateEntityTable } from "@cosmicdrift/kumiko-testing/stack";
import {
  attachPayload,
  buildZipWithoutDocumentXml,
  configExtraContext,
  selectMockProviderOn,
  streamTurnsOn,
  tenantUser,
  uploadFileTo,
} from "./attachment-stack-helpers.ts";
import { sentTurns } from "./sent-turns.ts";

const mockProvider: MockProvider = createMockProvider();

const mockProviderFeature = defineFeature("test-llm-mock", (r) => {
  r.requires({ features: ["ai-foundation"] });
  r.applyExtension({ name: "llmProvider", entity: "mock", ...singleModelPlugin(mockProvider) });
});

const TABLE_DOCX_FIXTURE = fileURLToPath(new URL("./fixtures/table.docx", import.meta.url));

const [DOCX_MIME_TYPE] = AI_AGENT_INGEST_ONLY_MIME_TYPES;
const TEST_DOCX_PROVIDER_NAME = "test-docx";
const TEST_DOCX_MAX_FILE_BYTES = 18 * 1024 * 1024;
const DOCX_MAIN_PART_ENTRY = "word/document.xml";
// Stands in for the parsed table: this suite covers ai-agent's delivery of
// extracted text, not DOCX parsing.
const TEST_DOCX_EXTRACTED_TEXT = "A1 | B1 | C1\nA2 | B2 | C2";
const TEST_DOCX_STRUCTURE_ERROR = `docx: missing ${DOCX_MAIN_PART_ENTRY} in the central directory`;

function containsAscii(bytes: Uint8Array, needle: string): boolean {
  return Buffer.from(bytes).includes(needle);
}

// Mirrors a real provider's contract: claim the DOCX mime type, verify the
// bytes structurally (never trust the declared mimeType), persist a
// documentExtract — with the provider's raw error in `meta.error` on a bad
// file, so the terminal failure reaches ai-agent without any retry loop.
function createTestDocxIngestProviderFeature(fileProvider: InMemoryFileProvider) {
  return defineFeature("test-document-ingest-provider-docx", (r) => {
    r.requires({ features: ["document-ingest-foundation"] });
    r.applyExtension({
      name: EXT_DOCUMENT_INGEST_PROVIDER,
      entity: TEST_DOCX_PROVIDER_NAME,
      mimeTypes: [DOCX_MIME_TYPE],
      maxFileBytes: TEST_DOCX_MAX_FILE_BYTES,
    });
    r.job({
      name: "test-docx-ingest",
      trigger: documentIngestProviderTrigger(TEST_DOCX_PROVIDER_NAME),
      runIn: "worker",
      handler: async (rawPayload, ctx) => {
        const payload = documentIngestRequestedPayloadSchema.parse(rawPayload);
        const bytes = await fileProvider.read(payload.storageKey);
        const structurallyValid = containsAscii(bytes, DOCX_MAIN_PART_ENTRY);
        await writeDocumentExtractForLiveFileRef({
          tenantDb: ctx.db,
          actor: ctx.systemUser,
          fileRefId: payload.fileRefId,
          storageKey: payload.storageKey,
          pages: structurallyValid ? [{ pageNumber: 1, text: TEST_DOCX_EXTRACTED_TEXT }] : [],
          meta: {
            provider: TEST_DOCX_PROVIDER_NAME,
            ms: 1,
            needsOcr: false,
            pagesParsed: structurallyValid ? 1 : 0,
            totalPages: structurallyValid ? 1 : 0,
            ...(structurallyValid ? {} : { error: TEST_DOCX_STRUCTURE_ERROR }),
          },
        });
      },
    });
  });
}

describe("ai-agent-attachments — DOCX ingest delivery (document-ingest-foundation + test ingest provider mounted)", () => {
  let ingestStack: TestStack;
  let ingestFileProvider: InMemoryFileProvider;

  beforeAll(async () => {
    ingestFileProvider = createInMemoryFileProvider();
    ingestStack = await setupAppTestStack(
      [
        createConfigFeature(),
        createJobsFeature(),
        createTenantFeature(),
        createComplianceProfilesFeature(),
        createTenantLifecycleFeature(),
        createCapCounterFeature(),
        aiFoundationFeature,
        promptStoreFeature,
        createAiAgentFeature(),
        createAiAgentAttachmentsFeature(),
        mockProviderFeature,
        createDocumentIngestFoundationFeature(),
        createTestDocxIngestProviderFeature(ingestFileProvider),
      ],
      {
        includeBundled: false,
        files: { storageProvider: ingestFileProvider },
        extraContext: configExtraContext,
        jobs: { consumerLane: "worker" },
      },
    );

    await unsafeCreateEntityTable(ingestStack.db, tenantEntity);
    await unsafeCreateEntityTable(ingestStack.db, aiAgentTurnEntity);
    await unsafeCreateEntityTable(ingestStack.db, aiAgentConversationEntity);
    await unsafeCreateEntityTable(ingestStack.db, aiAgentToolCallEntity);
    await unsafeCreateEntityTable(ingestStack.db, aiAgentPermissionEntity);
    await unsafeCreateEntityTable(
      ingestStack.db,
      promptTemplateVersionEntity,
      "prompt-template-version",
    );
    await unsafeCreateEntityTable(ingestStack.db, aiAgentAttachmentEntity);
    await unsafeCreateEntityTable(ingestStack.db, documentExtractEntity, "documentExtract");
  });

  afterAll(async () => {
    await ingestStack.cleanup();
  });

  beforeEach(() => {
    mockProvider.reset();
  });

  test("not-ready reject → status polling → ready → replay carries the extracted table text to the model", async () => {
    const user = tenantUser(81701, 30, ["User", "TenantAdmin"]);
    await selectMockProviderOn(ingestStack, user);
    const conversationId = randomUUID();
    const attachmentId = randomUUID();

    const upload = await uploadFileTo(
      ingestStack,
      user,
      attachmentId,
      "table.docx",
      DOCX_MIME_TYPE,
      readFileSync(TABLE_DOCX_FIXTURE),
    );
    expect(upload.status).toBe(201);
    await ingestStack.http.writeOk(ATTACH_QN, attachPayload(attachmentId, conversationId), user);

    // Before the provider job has ever run: stream:turn must reject visibly,
    // never silently drop the attachment or send an incomplete prompt.
    let thrown: unknown;
    try {
      await streamTurnsOn(ingestStack, user, {
        conversationId,
        prompt: "Summarize the attached table",
        context: { workspaceId: "ws-1", locale: "en" },
        attachmentIds: [attachmentId],
      });
    } catch (err) {
      thrown = err;
    }
    expect(thrown).toMatchObject({ details: { reason: AGENT_REASONS.attachmentNotReady } });

    const readingStatus = await ingestStack.http.queryOk<{
      entries: readonly AttachmentStatusEntry[];
    }>(ATTACHMENT_STATUS_QN, { attachmentIds: [attachmentId] }, user);
    expect(readingStatus.entries).toEqual([
      { id: attachmentId, delivery: "ingest", state: "reading" },
    ]);

    // Drives the real worker-lane job (fileRef.created → documentIngest.requested
    // → test provider job → documentExtract) — never implicit.
    await ingestStack.drainJobs();
    const status = await ingestStack.http.queryOk<{
      entries: readonly AttachmentStatusEntry[];
    }>(ATTACHMENT_STATUS_QN, { attachmentIds: [attachmentId] }, user);
    expect(status.entries).toEqual([{ id: attachmentId, delivery: "ingest", state: "ready" }]);

    mockProvider.script({
      text: "The table has two rows.",
      toolCalls: [],
      usage: { inputTokens: 0, outputTokens: 0 },
      stopReason: "end_turn",
    });
    const turns = await streamTurnsOn(ingestStack, user, {
      conversationId,
      prompt: "Summarize the attached table",
      context: { workspaceId: "ws-1", locale: "en" },
      attachmentIds: [attachmentId],
    });
    expect(turns.length).toBeGreaterThan(0);

    const request = mockProvider.requests.at(-1);
    const blocks = sentTurns(request).flatMap((m) => (Array.isArray(m.content) ? m.content : []));
    const ingestBlock = blocks.find(
      (block): block is { readonly type: "text"; readonly text: string } =>
        block.type === "text" && block.text.includes('[Attachment "table.docx"'),
    );
    expect(ingestBlock?.text).toContain('[Attachment "table.docx" — extracted text begins]');
    expect(ingestBlock?.text).toContain('[Attachment "table.docx" — extracted text ends]');
    expect(ingestBlock?.text).toContain("A1 | B1 | C1");
    // The end marker must come after the extracted content, not before it —
    // otherwise a truncated/malformed block could leave the model unable to
    // tell where the untrusted attachment text actually stops.
    expect(ingestBlock?.text.indexOf("extracted text ends")).toBeGreaterThan(
      ingestBlock?.text.indexOf("A1 | B1 | C1") ?? -1,
    );
  });

  test("a docx that fails the ingest provider's own structure check surfaces as attachmentIngestFailed, never a silent skip — and never the provider's raw error text", async () => {
    const user = tenantUser(81702, 31, ["User", "TenantAdmin"]);
    await selectMockProviderOn(ingestStack, user);
    const conversationId = randomUUID();
    const attachmentId = randomUUID();

    const upload = await uploadFileTo(
      ingestStack,
      user,
      attachmentId,
      "broken.docx",
      DOCX_MIME_TYPE,
      Buffer.from(buildZipWithoutDocumentXml()),
    );
    expect(upload.status).toBe(201);
    await ingestStack.http.writeOk(ATTACH_QN, attachPayload(attachmentId, conversationId), user);

    // The provider's own diagnostic (TEST_DOCX_STRUCTURE_ERROR) is written to
    // documentExtract.meta for server-side debugging only — it must never
    // reach this response, only the fixed INGEST_FAILURE_REASON tag.
    await ingestStack.drainJobs();
    const status = await ingestStack.http.queryOk<{
      entries: readonly AttachmentStatusEntry[];
    }>(ATTACHMENT_STATUS_QN, { attachmentIds: [attachmentId] }, user);
    expect(status.entries).toEqual([
      { id: attachmentId, delivery: "ingest", state: "failed", error: INGEST_FAILURE_REASON },
    ]);
    expect(JSON.stringify(status)).not.toContain("document.xml");

    let thrown: unknown;
    try {
      await streamTurnsOn(ingestStack, user, {
        conversationId,
        prompt: "Summarize the attached table",
        context: { workspaceId: "ws-1", locale: "en" },
        attachmentIds: [attachmentId],
      });
    } catch (err) {
      thrown = err;
    }
    // `toMatchObject` with the exact tag already pins this — a raw provider
    // message would fail the equality check, not just an extra substring
    // scan (unlike `thrown`, a KumikoError instance, `status` above is a
    // plain queryOk-decoded object, so scanning its JSON is meaningful there).
    expect(thrown).toMatchObject({
      details: { reason: AGENT_REASONS.attachmentIngestFailed, error: INGEST_FAILURE_REASON },
    });
  });

  test.each([
    { outcome: "ready", fileName: "table.docx", bytes: () => readFileSync(TABLE_DOCX_FIXTURE) },
    {
      outcome: "failed",
      fileName: "broken.docx",
      bytes: () => Buffer.from(buildZipWithoutDocumentXml()),
    },
  ])(
    "a member without admin rights is signalled over SSE once the ingest job wrote a $outcome extract",
    async ({ outcome, fileName, bytes }) => {
      const admin = tenantUser(81706, 36, ["User", "TenantAdmin"]);
      const member = tenantUser(81706, 37, ["User"]);
      await selectMockProviderOn(ingestStack, admin);
      const attachmentId = randomUUID();
      await uploadFileTo(ingestStack, member, attachmentId, fileName, DOCX_MIME_TYPE, bytes());
      await ingestStack.http.writeOk(ATTACH_QN, attachPayload(attachmentId, randomUUID()), member);
      await ingestStack.eventDispatcher?.runOnce();

      const response = await ingestStack.app.request("/api/sse", {
        headers: { Authorization: `Bearer ${await ingestStack.jwt.sign(member)}` },
      });
      expect(response.status).toBe(200);
      const reader = response.body?.getReader();
      if (!reader) throw new Error("SSE response has no body");
      const decoder = new TextDecoder();
      let received = "";
      const readUntil = async (pattern: RegExp): Promise<void> => {
        while (!pattern.test(received)) {
          const { value, done } = await reader.read();
          if (done) throw new Error(`SSE stream ended before ${pattern} arrived`);
          received += decoder.decode(value, { stream: true });
        }
      };
      await readUntil(/^event: ping$/m);

      await ingestStack.drainJobs();
      await ingestStack.eventDispatcher?.runOnce();
      await readUntil(/^event: document-?extract$/im);
      await reader.cancel();

      const status = await ingestStack.http.queryOk<{
        entries: readonly AttachmentStatusEntry[];
      }>(ATTACHMENT_STATUS_QN, { attachmentIds: [attachmentId] }, member);
      expect(status.entries.map((entry) => entry.state)).toEqual([outcome]);
    },
  );

  test("attachment-status only ever reports the caller's OWN attachments — a foreign id is silently absent, not a distinguishable error", async () => {
    const owner = tenantUser(81703, 32, ["User", "TenantAdmin"]);
    const otherUser = tenantUser(81703, 33, ["User"]);
    await selectMockProviderOn(ingestStack, owner);
    const conversationId = randomUUID();
    const attachmentId = randomUUID();

    await uploadFileTo(
      ingestStack,
      owner,
      attachmentId,
      "table.docx",
      DOCX_MIME_TYPE,
      readFileSync(TABLE_DOCX_FIXTURE),
    );
    await ingestStack.http.writeOk(ATTACH_QN, attachPayload(attachmentId, conversationId), owner);

    const foreignView = await ingestStack.http.queryOk<{
      entries: readonly AttachmentStatusEntry[];
    }>(ATTACHMENT_STATUS_QN, { attachmentIds: [attachmentId] }, otherUser);
    expect(foreignView.entries).toEqual([]);

    const ownerView = await ingestStack.http.queryOk<{
      entries: readonly AttachmentStatusEntry[];
    }>(ATTACHMENT_STATUS_QN, { attachmentIds: [attachmentId] }, owner);
    expect(ownerView.entries).toEqual([{ id: attachmentId, delivery: "ingest", state: "reading" }]);
  });

  test("attachment-status isolates across tenants, not just across users of the same tenant", async () => {
    const owner = tenantUser(81704, 34, ["User", "TenantAdmin"]);
    const foreignTenantUser = tenantUser(81705, 35, ["User", "TenantAdmin"]);
    await selectMockProviderOn(ingestStack, owner);
    const conversationId = randomUUID();
    const attachmentId = randomUUID();

    await uploadFileTo(
      ingestStack,
      owner,
      attachmentId,
      "table.docx",
      DOCX_MIME_TYPE,
      readFileSync(TABLE_DOCX_FIXTURE),
    );
    await ingestStack.http.writeOk(ATTACH_QN, attachPayload(attachmentId, conversationId), owner);

    const foreignTenantView = await ingestStack.http.queryOk<{
      entries: readonly AttachmentStatusEntry[];
    }>(ATTACHMENT_STATUS_QN, { attachmentIds: [attachmentId] }, foreignTenantUser);
    expect(foreignTenantView.entries).toEqual([]);

    const ownerView = await ingestStack.http.queryOk<{
      entries: readonly AttachmentStatusEntry[];
    }>(ATTACHMENT_STATUS_QN, { attachmentIds: [attachmentId] }, owner);
    expect(ownerView.entries).toEqual([{ id: attachmentId, delivery: "ingest", state: "reading" }]);
  });
});

// Not covered here: a PDF ingest scenario with a parser-service provider. The
// DOCX coverage above already exercises the full ingest pipeline generically
// (delivery resolution, readiness polling, replay text-block building,
// terminal-failure handling), so a third full stack for the same pipeline is
// not worth the added runtime and maintenance cost.
