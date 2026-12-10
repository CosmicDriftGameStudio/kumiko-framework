// document-ingest-foundation — fileRef.created MSP integration test.
//
// Proves the end-to-end trigger flow: upload → fileRef.created →
// documentIngest.requested, gated on the mounted provider's mimeTypes/size
// cap. Mounts small test provider features instead of relying on any
// hardcoded allowlist/cap — there is none anymore.

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import {
  buildAgentManifest,
  buildToolCatalog,
  dispatchToolCall,
  toolNameForQn,
} from "@cosmicdrift/kumiko-bundled-features/agent-tools";
import {
  configurePiiSubjectKms,
  decryptPiiValueForSubject,
  InMemoryKmsAdapter,
  isPiiCiphertext,
  PII_ERASED_SENTINEL,
} from "@cosmicdrift/kumiko-framework/crypto";
import {
  asRawClient,
  createEventStoreExecutor,
  createTenantDb,
  selectMany,
  withEsMaintenance,
} from "@cosmicdrift/kumiko-framework/db";
import {
  createEntity,
  createFileField,
  createSystemUser,
  createTextField,
  defineEntityCreateHandler,
  defineFeature,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  append,
  eventsTable,
  getStreamVersion,
  type StoredEvent,
} from "@cosmicdrift/kumiko-framework/event-store";
import {
  createFilesFeature,
  createInMemoryFileProvider,
  fileRefEntity,
  fileRefsTable,
  type InMemoryFileProvider,
} from "@cosmicdrift/kumiko-framework/files";
import {
  createProjectionStateTable,
  rebuildMultiStreamProjection,
  rebuildProjection,
} from "@cosmicdrift/kumiko-framework/pipeline";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import { generateId } from "@cosmicdrift/kumiko-framework/utils";
import {
  resetPiiSubjectKmsForTests,
  waitFor,
  zipWithEntries,
} from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  testRunQueueNamePrefix,
  unsafeCreateEntityTable,
} from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import { createComplianceProfilesFeature } from "../../compliance-profiles/index.ts";
import { createConfigFeature } from "../../config/index.ts";
import { createTenantFeature } from "../../tenant/feature.ts";
import { tenantEntity } from "../../tenant/schema/tenant.ts";
import { createTenantLifecycleFeature } from "../../tenant-lifecycle/index.ts";
import { documentIngestAggregateId } from "../aggregate-id.ts";
import { documentExtractEntity, documentExtractsTable } from "../entity.ts";
import {
  DOCUMENT_INGEST_AGGREGATE_TYPE,
  DOCUMENT_INGEST_REQUESTED_EVENT_QN,
  documentIngestRequestedPayloadSchema,
} from "../events.ts";
import { createDocumentIngestFoundationFeature } from "../feature.ts";
import { writeIngestPages } from "../pages.ts";
import { documentIngestProviderTrigger, EXT_DOCUMENT_INGEST_PROVIDER } from "../providers.ts";
import { writeDocumentExtractForLiveFileRef } from "../write-document-extract.ts";

// Small test providers — mirror kumiko-enterprise's LiteParse shape without
// pulling it in: A claims pdf/png, B claims docx, each with a deliberately
// tiny cap so the "oversized" case doesn't need a multi-MB fixture.
const PROVIDER_A_NAME = "test-provider-a";
const PROVIDER_A_MAX_BYTES = 200;
const PROVIDER_B_NAME = "test-provider-b";
const PROVIDER_B_MAX_BYTES = 500;
const DOCX_MIME_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

const providerAProcessed: Array<{ readonly fileRefId: string }> = [];
const providerBProcessed: Array<{ readonly fileRefId: string }> = [];

const testProviderAFeature = defineFeature("test-document-ingest-provider-a", (r) => {
  r.requires({ features: ["document-ingest-foundation"] });
  r.applyExtension({
    name: EXT_DOCUMENT_INGEST_PROVIDER,
    entity: PROVIDER_A_NAME,
    mimeTypes: ["application/pdf", "image/png"],
    maxFileBytes: PROVIDER_A_MAX_BYTES,
  });
  r.job({
    name: "test-provider-a-worker",
    trigger: documentIngestProviderTrigger(PROVIDER_A_NAME),
    runIn: "worker",
    handler: async (rawPayload, ctx) => {
      const payload = documentIngestRequestedPayloadSchema.parse(rawPayload);
      // No own existence check on purpose: idempotency under redelivery and the
      // delete→restore race is the helper's job.
      await writeDocumentExtractForLiveFileRef({
        tenantDb: ctx.db,
        actor: ctx.systemUser,
        fileRefId: payload.fileRefId,
        storageKey: payload.storageKey,
        pages: [{ pageNumber: 1, text: "invoice text" }],
        meta: {
          provider: PROVIDER_A_NAME,
          ms: 1,
          needsOcr: false,
          pagesParsed: 1,
          totalPages: 1,
        },
      });
      providerAProcessed.push({ fileRefId: payload.fileRefId });
    },
  });
});

const testProviderBFeature = defineFeature("test-document-ingest-provider-b", (r) => {
  r.requires({ features: ["document-ingest-foundation"] });
  r.applyExtension({
    name: EXT_DOCUMENT_INGEST_PROVIDER,
    entity: PROVIDER_B_NAME,
    mimeTypes: [DOCX_MIME_TYPE],
    maxFileBytes: PROVIDER_B_MAX_BYTES,
  });
  r.job({
    name: "test-provider-b-worker",
    trigger: documentIngestProviderTrigger(PROVIDER_B_NAME),
    runIn: "worker",
    handler: async (payload) => {
      providerBProcessed.push({ fileRefId: payload["fileRefId"] as string });
    },
  });
});

const PROVIDER_XML_NAME = "test-provider-xml";

const testProviderXmlFeature = defineFeature("test-document-ingest-provider-xml", (r) => {
  r.requires({ features: ["document-ingest-foundation"] });
  r.applyExtension({
    name: EXT_DOCUMENT_INGEST_PROVIDER,
    entity: PROVIDER_XML_NAME,
    mimeTypes: ["application/xml", "text/xml"],
    maxFileBytes: PROVIDER_B_MAX_BYTES,
  });
  r.job({
    name: "test-provider-xml-worker",
    trigger: documentIngestProviderTrigger(PROVIDER_XML_NAME),
    runIn: "worker",
    handler: async () => {},
  });
});

const attachmentNoteEntity = createEntity({
  name: "note",
  table: "ingest_attachment_notes",
  fields: {
    title: createTextField({ personal: false, reason: "test_fixture", required: true }),
    attachment: createFileField(),
  },
});

const attachmentNoteFeature = defineFeature("ingest-attachment-notes", (r) => {
  r.entity(attachmentNoteEntity);
  r.writeHandler(
    defineEntityCreateHandler("note", attachmentNoteEntity, {
      access: { roles: ["Admin", "User", "SystemAdmin"] },
    }),
  );
});

const ATTACHMENT_NOTE_CREATE = "ingest-attachment-notes:write:note:create";

let stack: TestStack;
let provider: InMemoryFileProvider;

const admin = TestUsers.admin;

const pdfBytes = new TextEncoder().encode("%PDF-1.4 minimal");
const pngBytes = new Uint8Array([
  0x89,
  0x50,
  0x4e,
  0x47,
  0x0d,
  0x0a,
  0x1a,
  0x0a,
  ...Array(64).fill(0),
]);
const textBytes = new TextEncoder().encode("plain text, not a supported mime type");
const oversizedPdfBytes = new Uint8Array(PROVIDER_A_MAX_BYTES + 100);
oversizedPdfBytes.set(new TextEncoder().encode("%PDF-1.4"));
// validateFileContent content-verifies docx uploads (ZIP with a word/ entry),
// independent of options.accept.
const docxBytes = zipWithEntries("word/document.xml");

const fileRefExecutor = createEventStoreExecutor(fileRefsTable, fileRefEntity, {
  entityName: "fileRef",
});
const documentExtractExecutorForSeed = createEventStoreExecutor(
  documentExtractsTable,
  documentExtractEntity,
  { entityName: "document-extract" },
);

// A mid-risk agent tool (not the raw HTTP DELETE route) appends fileRef.deleted under a real
// entryHandler, proving the forget-extract-with-file-ref consumer stays ungated regardless.
const AGENT_DELETE_FILEREF_QN = "agent-tools-test-delete-fileref:write:delete-fileref-mid";

const agentDeleteFileRefFeature = defineFeature("agent-tools-test-delete-fileref", (r) => {
  r.writeHandler({
    name: "delete-fileref-mid",
    schema: z.object({ id: z.uuid() }),
    handler: async (event, ctx) =>
      fileRefExecutor.delete({ id: event.payload.id }, event.user, ctx.db),
    access: { roles: ["Admin"] },
    description: "Soft-delete a fileRef (mid risk, default agent exposure).",
  });
});

beforeAll(async () => {
  provider = createInMemoryFileProvider();
  stack = await setupTestStack({
    features: [
      createFilesFeature(),
      createConfigFeature(),
      createTenantFeature(),
      createComplianceProfilesFeature(),
      createTenantLifecycleFeature(),
      createDocumentIngestFoundationFeature(),
      testProviderAFeature,
      testProviderBFeature,
      testProviderXmlFeature,
      agentDeleteFileRefFeature,
      attachmentNoteFeature,
    ],
    files: { storageProvider: provider },
    // Distinct prefix: avoids sharing a BullMQ queue namespace with any other
    // setupTestStack call on the same test Redis.
    jobs: {
      consumerLane: "worker",
      queueNamePrefix: testRunQueueNamePrefix("document-ingest-foundation"),
    },
  });
  await unsafeCreateEntityTable(stack.db, tenantEntity);
  await unsafeCreateEntityTable(stack.db, attachmentNoteEntity);
});

afterAll(async () => {
  await stack.cleanup();
});

beforeEach(async () => {
  // Provider jobs run in the worker lane and outlive the test that enqueued them;
  // settle them before the reset so a late completion cannot land in the next test.
  await stack.drainJobs();
  provider.clear();
  providerAProcessed.length = 0;
  providerBProcessed.length = 0;
  stack.events.reset();
  // No RESTART IDENTITY: event-triggered job ids embed the event id, and a reused id would dedupe the next test's job.
  await withEsMaintenance(stack.db, (tx) =>
    asRawClient(tx).unsafe(
      `TRUNCATE kumiko_events, kumiko_event_consumers, file_refs, read_document_extracts CASCADE`,
    ),
  );
  await stack.eventDispatcher?.ensureRegistered();
});

async function uploadFile(
  fileName: string,
  content: Uint8Array,
  mimeType: string,
): Promise<{ id: string; storageKey: string }> {
  const token = await stack.jwt.sign(admin);
  const formData = new FormData();
  formData.append("file", new File([Buffer.from(content)], fileName, { type: mimeType }));
  const res = await stack.app.request("/api/files", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
    body: formData,
  });
  expect(res.status).toBe(201);
  const body = (await res.json()) as { id: string; storageKey: string };
  return body;
}

async function loadIngestRequestedEvents(): Promise<{ payload: Record<string, unknown> }[]> {
  const rows = await asRawClient(stack.db).unsafe(
    `SELECT payload FROM kumiko_events WHERE type = $1`,
    ["document-ingest-foundation:event:document-ingest-requested"],
  );
  return rows as { payload: Record<string, unknown> }[];
}

async function loadIngestSkippedEvents(): Promise<{ payload: Record<string, unknown> }[]> {
  const rows = await asRawClient(stack.db).unsafe(
    `SELECT payload FROM kumiko_events WHERE type = $1`,
    ["document-ingest-foundation:event:document-ingest-skipped"],
  );
  return rows as { payload: Record<string, unknown> }[];
}

async function loadIngestEventsForFileRef(
  eventType: string,
  fileRefId: string,
): Promise<{ payload: Record<string, unknown> }[]> {
  const rows = await asRawClient(stack.db).unsafe(
    `SELECT payload FROM kumiko_events WHERE type = $1 AND payload->>'fileRefId' = $2 ORDER BY id ASC`,
    [eventType, fileRefId],
  );
  return rows as { payload: Record<string, unknown> }[];
}

const loadIngestRequestedEventsForFileRef = (fileRefId: string) =>
  loadIngestEventsForFileRef(
    "document-ingest-foundation:event:document-ingest-requested",
    fileRefId,
  );
const loadIngestSkippedEventsForFileRef = (fileRefId: string) =>
  loadIngestEventsForFileRef("document-ingest-foundation:event:document-ingest-skipped", fileRefId);

async function seedDocumentExtract(tenantId: TenantId, fileRefId: string): Promise<string> {
  const user = createSystemUser(tenantId);
  const tdb = createTenantDb({ db: stack.db, tenantId });
  const result = await documentExtractExecutorForSeed.create(
    {
      fileRefId,
      storageKey: `s3://bucket/${fileRefId}`,
      pages: writeIngestPages([{ pageNumber: 1, text: "invoice text" }]),
      meta: { provider: PROVIDER_A_NAME, ms: 1, needsOcr: false, pagesParsed: 1, totalPages: 1 },
    },
    user,
    tdb,
  );
  if (!result.isSuccess) throw new Error(`seed failed: ${result.error.message}`);
  return String(result.data.id);
}

describe("fileRef.created → documentIngest.requested", () => {
  test("PDF upload requests ingest with the fileRef pointer, no binary, tagged with the winning provider", async () => {
    const { id, storageKey } = await uploadFile("invoice.pdf", pdfBytes, "application/pdf");

    await stack.eventDispatcher?.runOnce();

    const rows = await loadIngestRequestedEvents();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.payload).toEqual({
      fileRefId: id,
      storageKey,
      fileName: "invoice.pdf",
      mimeType: "application/pdf",
      size: pdfBytes.length,
      provider: PROVIDER_A_NAME,
    });
  });

  test("an octet-stream XML upload routes to the provider claiming application/xml", async () => {
    const xmlBytes = new TextEncoder().encode('<?xml version="1.0"?><Invoice/>');
    const { id } = await uploadFile("invoice.xml", xmlBytes, "application/octet-stream");

    await stack.eventDispatcher?.runOnce();

    const requested = await loadIngestRequestedEventsForFileRef(id);
    expect(requested).toHaveLength(1);
    expect(requested[0]?.payload).toMatchObject({
      mimeType: "application/xml",
      provider: PROVIDER_XML_NAME,
    });
  });

  test("image/png upload also requests ingest — same provider claims both mimeTypes", async () => {
    await uploadFile("scan.png", pngBytes, "image/png");

    await stack.eventDispatcher?.runOnce();

    expect(await loadIngestRequestedEvents()).toHaveLength(1);
  });

  test("provider's job actually receives the request via the where-filtered trigger", async () => {
    const { id } = await uploadFile("invoice.pdf", pdfBytes, "application/pdf");

    await waitFor(async () => {
      await stack.eventDispatcher?.runOnce();
      expect(providerAProcessed).toHaveLength(1);
    });

    expect(providerAProcessed).toEqual([{ fileRefId: id }]);
  });

  test("two mounted providers stay isolated — a pdf only reaches provider A's job, a docx only reaches provider B's job", async () => {
    const { id: pdfId } = await uploadFile("invoice.pdf", pdfBytes, "application/pdf");
    const { id: docxId } = await uploadFile("report.docx", docxBytes, DOCX_MIME_TYPE);

    await stack.eventDispatcher?.runOnce();

    const requested = await loadIngestRequestedEvents();
    expect(requested).toHaveLength(2);
    expect(requested).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          payload: expect.objectContaining({ fileRefId: pdfId, provider: PROVIDER_A_NAME }),
        }),
        expect.objectContaining({
          payload: expect.objectContaining({ fileRefId: docxId, provider: PROVIDER_B_NAME }),
        }),
      ]),
    );

    await waitFor(async () => {
      await stack.eventDispatcher?.runOnce();
      expect(providerAProcessed).toHaveLength(1);
      expect(providerBProcessed).toHaveLength(1);
    });

    expect(providerAProcessed).toEqual([{ fileRefId: pdfId }]);
    expect(providerBProcessed).toEqual([{ fileRefId: docxId }]);
  });

  test("unsupported mime type is skipped — no provider claims it, no ingest requested", async () => {
    const { id, storageKey } = await uploadFile("notes.txt", textBytes, "text/plain");

    await stack.eventDispatcher?.runOnce();

    expect(await loadIngestRequestedEvents()).toHaveLength(0);
    const skipped = await loadIngestSkippedEvents();
    expect(skipped).toHaveLength(1);
    // mimeType not pinned exactly: the upload route/File API append a
    // charset suffix ("text/plain;charset=utf-8") that isn't this MSP's
    // concern — the no-provider-claims-it miss is.
    expect(skipped[0]?.payload).toMatchObject({
      fileRefId: id,
      storageKey,
      fileName: "notes.txt",
      reason: "unsupported-mime-type",
    });
    expect(String(skipped[0]?.payload["mimeType"])).toStartWith("text/plain");
  });

  test("file over the winning provider's maxFileBytes is skipped as file-too-large", async () => {
    const { id, storageKey } = await uploadFile("huge.pdf", oversizedPdfBytes, "application/pdf");

    await stack.eventDispatcher?.runOnce();

    expect(await loadIngestRequestedEvents()).toHaveLength(0);
    const skipped = await loadIngestSkippedEvents();
    expect(skipped).toHaveLength(1);
    expect(skipped[0]?.payload).toEqual({
      fileRefId: id,
      storageKey,
      fileName: "huge.pdf",
      mimeType: "application/pdf",
      size: oversizedPdfBytes.length,
      reason: "file-too-large",
    });
  });
});

describe("ingest events live on their own stream", () => {
  async function uploadPending(
    fileName: string,
    content: Uint8Array,
    mimeType: string,
  ): Promise<string> {
    const token = await stack.jwt.sign(admin);
    const formData = new FormData();
    formData.append("entityType", "note");
    formData.append("fieldName", "attachment");
    formData.append("file", new File([Buffer.from(content)], fileName, { type: mimeType }));
    const res = await stack.app.request("/api/files", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: formData,
    });
    expect(res.status).toBe(201);
    return ((await res.json()) as { id: string }).id;
  }

  test("a claimed pending upload keeps the fileRef stream free of foreign events and binds on save", async () => {
    const id = await uploadPending("scan.png", pngBytes, "image/png");

    await stack.eventDispatcher?.runOnce();

    const onFileRefStream = await selectMany<StoredEvent>(stack.db, eventsTable, {
      aggregateId: id,
    });
    expect([...new Set(onFileRefStream.map((row) => row.aggregateType))]).toEqual(["fileRef"]);

    const requested = (
      await selectMany<StoredEvent>(stack.db, eventsTable, {
        type: "document-ingest-foundation:event:document-ingest-requested",
      })
    ).filter((row) => row.payload["fileRefId"] === id);
    expect(requested.map((row) => row.aggregateId)).toEqual([
      documentIngestAggregateId(admin.tenantId, id),
    ]);

    const created = await stack.http.writeOk<{ id: string }>(
      ATTACHMENT_NOTE_CREATE,
      { title: "With scan", attachment: id },
      admin,
    );
    await stack.eventDispatcher?.runOnce();
    const [fileRefRow] = await selectMany(stack.db, fileRefsTable, { id });
    expect(fileRefRow?.["entityType"]).toBe("note");
    expect(fileRefRow?.["entityId"]).toBe(created.id);
  });

  test("legacy ingest events on the fileRef stream are harmless to rebuild, retrigger and binding", async () => {
    const id = await uploadPending("legacy.png", pngBytes, "image/png");
    await stack.eventDispatcher?.runOnce();

    const requestedFor = async (fileRefId: string) =>
      (
        await selectMany<StoredEvent>(stack.db, eventsTable, {
          type: DOCUMENT_INGEST_REQUESTED_EVENT_QN,
        })
      ).filter((row) => row.payload["fileRefId"] === fileRefId);

    const [derived] = await requestedFor(id);
    if (derived === undefined) throw new Error("expected the derived requested event");

    // The shape the old code wrote: the requested event on the fileRef's own stream.
    await append(stack.db, {
      aggregateId: id,
      aggregateType: DOCUMENT_INGEST_AGGREGATE_TYPE,
      tenantId: admin.tenantId,
      expectedVersion: await getStreamVersion(stack.db, id, admin.tenantId),
      type: DOCUMENT_INGEST_REQUESTED_EVENT_QN,
      eventVersion: derived.eventVersion,
      payload: derived.payload,
      metadata: derived.metadata,
    });
    expect(await requestedFor(id)).toHaveLength(2);

    // (a) the fileRef projection replays to the same row
    const [before] = await selectMany(stack.db, fileRefsTable, { id });
    await createProjectionStateTable(stack.db);
    const fileRefProjection = "files:projection:file-ref-entity";
    await rebuildProjection(fileRefProjection, { db: stack.db, registry: stack.registry });
    const [after] = await selectMany(stack.db, fileRefsTable, { id });
    expect(after).toEqual(before);

    // (b) the side-effect-only request-ingest consumer cannot be rebuilt
    await expect(
      rebuildMultiStreamProjection("document-ingest-foundation:projection:request-ingest", {
        db: stack.db,
        registry: stack.registry,
      }),
    ).rejects.toThrow(/pure side-effect consumer/);

    // (c) a further dispatcher turn requests nothing new for this file
    await stack.eventDispatcher?.runOnce();
    expect(await requestedFor(id)).toHaveLength(2);

    // (d) the save still binds although the fileRef stream carries the legacy event
    const created = await stack.http.writeOk<{ id: string }>(
      ATTACHMENT_NOTE_CREATE,
      { title: "Legacy scan", attachment: id },
      admin,
    );
    const [bound] = await selectMany(stack.db, fileRefsTable, { id });
    expect(bound?.["entityId"]).toBe(created.id);

    // (e) a fresh upload gets exactly one requested event, on the derived stream
    const freshId = await uploadPending("fresh.png", pngBytes, "image/png");
    await stack.eventDispatcher?.runOnce();
    const fresh = await requestedFor(freshId);
    expect(fresh.map((row) => row.aggregateId)).toEqual([
      documentIngestAggregateId(admin.tenantId, freshId),
    ]);
  });
});

describe("fileName in the ingest events is shredded with the fileRef", () => {
  let kms: InMemoryKmsAdapter;

  beforeEach(() => {
    kms = new InMemoryKmsAdapter();
    configurePiiSubjectKms(kms);
  });

  afterEach(() => {
    resetPiiSubjectKmsForTests();
  });

  async function expectShreddableFileName(
    fileRefId: string,
    payload: Record<string, unknown> | undefined,
    plainFileName: string,
  ): Promise<void> {
    const stored = payload?.["fileName"];
    expect(isPiiCiphertext(stored)).toBe(true);
    expect(String(stored)).not.toContain(plainFileName);
    expect(String(stored).startsWith(`kumiko-pii:v2:user:${fileRefId}:`)).toBe(true);
    expect(
      await decryptPiiValueForSubject(kms, String(stored), { requestId: "t" }, "fileName"),
    ).toBe(plainFileName);

    await kms.eraseKey({ kind: "user", userId: fileRefId });

    expect(
      await decryptPiiValueForSubject(kms, String(stored), { requestId: "t" }, "fileName"),
    ).toBe(PII_ERASED_SENTINEL);
  }

  test("documentIngest.requested stores the fileName encrypted and unreadable after the fileRef key is shredded", async () => {
    const { id } = await uploadFile("Mustermann-Erika-Lohn.pdf", pdfBytes, "application/pdf");

    await stack.eventDispatcher?.runOnce();

    const rows = await loadIngestRequestedEvents();
    expect(rows).toHaveLength(1);
    await expectShreddableFileName(id, rows[0]?.payload, "Mustermann-Erika-Lohn.pdf");
  });

  test("documentIngest.skipped stores the fileName encrypted and unreadable after the fileRef key is shredded", async () => {
    const { id } = await uploadFile("Mustermann-Erika-Notiz.txt", textBytes, "text/plain");

    await stack.eventDispatcher?.runOnce();

    const rows = await loadIngestSkippedEvents();
    expect(rows).toHaveLength(1);
    await expectShreddableFileName(id, rows[0]?.payload, "Mustermann-Erika-Notiz.txt");
  });
});

describe("fileRef delete/forget cleanup", () => {
  test("fileRef.deleted forgets the associated documentExtract row, leaving other fileRefs' extracts untouched", async () => {
    const { id: fileRefId } = await uploadFile("invoice.pdf", pdfBytes, "application/pdf");
    const extractId = await seedDocumentExtract(admin.tenantId, fileRefId);
    const { id: otherFileRefId } = await uploadFile("other.pdf", pdfBytes, "application/pdf");
    const otherExtractId = await seedDocumentExtract(admin.tenantId, otherFileRefId);

    const token = await stack.jwt.sign(admin);
    const res = await stack.app.request(`/api/files/${fileRefId}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(res.status).toBe(200);

    await stack.eventDispatcher?.runOnce();

    expect(await selectMany(stack.db, documentExtractsTable, { id: extractId })).toHaveLength(0);
    expect(await selectMany(stack.db, documentExtractsTable, { id: otherExtractId })).toHaveLength(
      1,
    );
  });

  test("fileRef.forgotten forgets the associated documentExtract row, leaving other fileRefs' extracts untouched", async () => {
    const { id: fileRefId } = await uploadFile("invoice.pdf", pdfBytes, "application/pdf");
    const extractId = await seedDocumentExtract(admin.tenantId, fileRefId);
    const { id: otherFileRefId } = await uploadFile("other.pdf", pdfBytes, "application/pdf");
    const otherExtractId = await seedDocumentExtract(admin.tenantId, otherFileRefId);

    const user = createSystemUser(admin.tenantId);
    const tdb = createTenantDb({ db: stack.db, tenantId: admin.tenantId });
    const result = await fileRefExecutor.forget({ id: fileRefId }, user, tdb);
    if (!result.isSuccess) throw new Error(`fileRef forget failed: ${result.error.message}`);

    await stack.eventDispatcher?.runOnce();

    expect(await selectMany(stack.db, documentExtractsTable, { id: extractId })).toHaveLength(0);
    expect(await selectMany(stack.db, documentExtractsTable, { id: otherExtractId })).toHaveLength(
      1,
    );
  });

  test("fileRef.forgotten shreds the extract's pages, leaving another fileRef's extract readable", async () => {
    const kms = new InMemoryKmsAdapter();
    configurePiiSubjectKms(kms);
    try {
      const { id: fileRefId } = await uploadFile("invoice.pdf", pdfBytes, "application/pdf");
      const extractId = await seedDocumentExtract(admin.tenantId, fileRefId);
      const { id: otherFileRefId } = await uploadFile("other.pdf", pdfBytes, "application/pdf");
      const otherExtractId = await seedDocumentExtract(admin.tenantId, otherFileRefId);

      const user = createSystemUser(admin.tenantId);
      const tdb = createTenantDb({ db: stack.db, tenantId: admin.tenantId });
      const result = await fileRefExecutor.forget({ id: fileRefId }, user, tdb);
      if (!result.isSuccess) throw new Error(`fileRef forget failed: ${result.error.message}`);

      await stack.eventDispatcher?.runOnce();

      const createdPages = async (aggregateId: string): Promise<string> => {
        const events = await selectMany<StoredEvent>(stack.db, eventsTable, { aggregateId });
        const created = events.find((event) => event.type === "document-extract.created");
        const pages = created?.payload?.["pages"];
        expect(isPiiCiphertext(pages)).toBe(true);
        return String(pages);
      };
      expect(
        await decryptPiiValueForSubject(
          kms,
          await createdPages(extractId),
          { requestId: "t" },
          "pages",
        ),
      ).toBe(PII_ERASED_SENTINEL);
      expect(
        await decryptPiiValueForSubject(
          kms,
          await createdPages(otherExtractId),
          { requestId: "t" },
          "pages",
        ),
      ).not.toBe(PII_ERASED_SENTINEL);
    } finally {
      resetPiiSubjectKmsForTests();
    }
  });

  test("fileRef.deleted with no documentExtract row leaves the cleanup consumer healthy", async () => {
    const { id: fileRefId } = await uploadFile("invoice.pdf", pdfBytes, "application/pdf");

    const token = await stack.jwt.sign(admin);
    const res = await stack.app.request(`/api/files/${fileRefId}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(res.status).toBe(200);

    // fileRef.deleted is the latest event at this point (fileRef.created
    // already happened during upload) — its id is the bar the cleanup
    // consumer's cursor must clear to prove it actually processed it,
    // not just an earlier event, without throwing.
    const [deletedEventRow] = (await asRawClient(stack.db).unsafe(
      `SELECT id FROM kumiko_events ORDER BY id DESC LIMIT 1`,
    )) as { id: string }[];
    if (!deletedEventRow) throw new Error("fileRef.deleted event not found");

    await stack.eventDispatcher?.runOnce();

    const rows = await asRawClient(stack.db).unsafe(
      `SELECT status, last_error, last_processed_event_id FROM kumiko_event_consumers WHERE name = $1`,
      ["document-ingest-foundation:projection:forget-extract-with-file-ref"],
    );
    const consumer = (
      rows as { status: string; last_error: string | null; last_processed_event_id: string }[]
    )[0];
    expect(consumer?.last_error).toBeNull();
    // bigint columns round-trip as strings through the pg driver.
    expect(Number(consumer?.last_processed_event_id)).toBeGreaterThanOrEqual(
      Number(deletedEventRow.id),
    );
  });
});

async function deleteFileRef(fileRefId: string): Promise<void> {
  const token = await stack.jwt.sign(admin);
  const res = await stack.app.request(`/api/files/${fileRefId}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${token}` },
  });
  expect(res.status).toBe(200);
}

async function restoreFileRef(fileRefId: string): Promise<void> {
  const user = createSystemUser(admin.tenantId);
  const tdb = createTenantDb({ db: stack.db, tenantId: admin.tenantId });
  const restoreResult = await fileRefExecutor.restore({ id: fileRefId }, user, tdb);
  if (!restoreResult.isSuccess) {
    throw new Error(`restore failed: ${restoreResult.error.message}`);
  }
}

describe("fileRef.restored → re-ingest", () => {
  test("delete → runOnce → restore → waitFor re-requests ingest and produces a fresh extract", async () => {
    const { id: fileRefId, storageKey } = await uploadFile(
      "invoice.pdf",
      pdfBytes,
      "application/pdf",
    );

    await waitFor(async () => {
      await stack.eventDispatcher?.runOnce();
      expect(await selectMany(stack.db, documentExtractsTable, { fileRefId })).toHaveLength(1);
    });

    await deleteFileRef(fileRefId);
    await stack.eventDispatcher?.runOnce();
    expect(await selectMany(stack.db, documentExtractsTable, { fileRefId })).toHaveLength(0);

    await restoreFileRef(fileRefId);

    await waitFor(async () => {
      await stack.eventDispatcher?.runOnce();
      expect(await selectMany(stack.db, documentExtractsTable, { fileRefId })).toHaveLength(1);
    });

    const requested = await loadIngestRequestedEventsForFileRef(fileRefId);
    expect(requested).toHaveLength(2);
    expect(requested[1]?.payload).toEqual({
      fileRefId,
      storageKey,
      fileName: "invoice.pdf",
      mimeType: "application/pdf",
      size: pdfBytes.length,
      provider: PROVIDER_A_NAME,
    });
  });

  test("delete → restore with no dispatcher pass in between still ends with exactly one live extract", async () => {
    const { id: fileRefId } = await uploadFile("invoice.pdf", pdfBytes, "application/pdf");

    await waitFor(async () => {
      await stack.eventDispatcher?.runOnce();
      expect(await selectMany(stack.db, documentExtractsTable, { fileRefId })).toHaveLength(1);
    });

    // No runOnce between delete and restore: the forget-extract-with-file-ref
    // consumer only sees fileRef.deleted once it next runs, by which point
    // the fileRef may already be live again — its own separate cursor makes
    // this race possible on every real deploy, not just in this test.
    await deleteFileRef(fileRefId);

    await restoreFileRef(fileRefId);

    await waitFor(async () => {
      await stack.eventDispatcher?.runOnce();
      expect(providerAProcessed.filter((p) => p.fileRefId === fileRefId)).toHaveLength(2);
    });

    expect(await selectMany(stack.db, documentExtractsTable, { fileRefId })).toHaveLength(1);
  });

  test("delete → restore reconciled in the same pass the job already won leaves the extract intact", async () => {
    const { id: fileRefId } = await uploadFile("invoice.pdf", pdfBytes, "application/pdf");
    const extractId = await seedDocumentExtract(admin.tenantId, fileRefId);

    await deleteFileRef(fileRefId);

    await restoreFileRef(fileRefId);

    // The seeded extract stands in for a provider job that won the race: it
    // exists for the now-live fileRef before the forget consumer ever sees
    // the still-pending fileRef.deleted.
    await stack.eventDispatcher?.runOnce();

    expect(await selectMany(stack.db, documentExtractsTable, { id: extractId })).toHaveLength(1);
  });

  test("delete → restore of an unsupported mime type produces two skipped events", async () => {
    const { id: fileRefId } = await uploadFile("notes.txt", textBytes, "text/plain");

    await stack.eventDispatcher?.runOnce();
    expect(await loadIngestSkippedEventsForFileRef(fileRefId)).toHaveLength(1);

    await deleteFileRef(fileRefId);

    await restoreFileRef(fileRefId);

    await stack.eventDispatcher?.runOnce();

    const skipped = await loadIngestSkippedEventsForFileRef(fileRefId);
    expect(skipped).toHaveLength(2);
    expect(skipped.every((row) => row.payload["reason"] === "unsupported-mime-type")).toBe(true);
  });

  test("forget makes restore fail — no re-ingest, only the original upload's requested event survives", async () => {
    const { id: fileRefId } = await uploadFile("invoice.pdf", pdfBytes, "application/pdf");

    await waitFor(async () => {
      await stack.eventDispatcher?.runOnce();
      expect(await selectMany(stack.db, documentExtractsTable, { fileRefId })).toHaveLength(1);
    });

    const user = createSystemUser(admin.tenantId);
    const tdb = createTenantDb({ db: stack.db, tenantId: admin.tenantId });
    const forgetResult = await fileRefExecutor.forget({ id: fileRefId }, user, tdb);
    if (!forgetResult.isSuccess) {
      throw new Error(`forget failed: ${forgetResult.error.message}`);
    }

    await stack.eventDispatcher?.runOnce();

    const restoreResult = await fileRefExecutor.restore({ id: fileRefId }, user, tdb);
    expect(restoreResult.isSuccess).toBe(false);
    // code, not instanceof: WriteResult.error is always a plain WriteErrorInfo
    // object (JSON-serializable for the dispatcher's idempotency-key storage),
    // never a KumikoError instance.
    if (!restoreResult.isSuccess) {
      expect(restoreResult.error).toMatchObject({ code: "not_found" });
    }

    await stack.eventDispatcher?.runOnce();

    expect(await loadIngestRequestedEventsForFileRef(fileRefId)).toHaveLength(1);
    expect(await selectMany(stack.db, documentExtractsTable, { fileRefId })).toHaveLength(0);
  });
});

// Regression proof for the deferred-context exception on assertIrreversibleOperationAllowed:
// the consumer (separate dispatcher pass, no entryHandler) still forgets the extract cleanly.
describe("fileRef soft-delete via a mid-risk agent tool", () => {
  test("dispatchToolCall delete succeeds, the consumer forgets the extract without a gate error, restore re-ingests", async () => {
    const { id: fileRefId } = await uploadFile("invoice.pdf", pdfBytes, "application/pdf");

    await waitFor(async () => {
      await stack.eventDispatcher?.runOnce();
      expect(await selectMany(stack.db, documentExtractsTable, { fileRefId })).toHaveLength(1);
    });

    const manifest = buildAgentManifest(stack.registry, { locale: "en", roles: admin.roles });
    const catalog = buildToolCatalog(stack.registry, manifest, { mode: "edit" });
    const deleteResult = await dispatchToolCall({
      dispatcher: stack.dispatcher,
      user: admin,
      toolName: toolNameForQn(AGENT_DELETE_FILEREF_QN),
      input: { id: fileRefId },
      dispatchTable: catalog.dispatchTable,
      runId: "run-delete-fileref",
      toolCallId: `call-delete-fileref-${fileRefId}`,
    });
    expect(deleteResult.ok).toBe(true);

    await stack.eventDispatcher?.runOnce();

    const consumerRows = await asRawClient(stack.db).unsafe(
      `SELECT status, last_error FROM kumiko_event_consumers WHERE name = $1`,
      ["document-ingest-foundation:projection:forget-extract-with-file-ref"],
    );
    const consumer = (consumerRows as { status: string; last_error: string | null }[])[0];
    expect(consumer?.last_error).toBeNull();
    expect(await selectMany(stack.db, documentExtractsTable, { fileRefId })).toHaveLength(0);

    await restoreFileRef(fileRefId);

    await waitFor(async () => {
      await stack.eventDispatcher?.runOnce();
      expect(await selectMany(stack.db, documentExtractsTable, { fileRefId })).toHaveLength(1);
    });
  });
});

describe("orphan extract guard", () => {
  const testMeta = {
    provider: PROVIDER_A_NAME,
    ms: 1,
    needsOcr: false,
    pagesParsed: 1,
    totalPages: 1,
  };

  test("writeDocumentExtractForLiveFileRef writes for a live fileRef, skips (no row) for a deleted or forgotten one", async () => {
    const tdb = createTenantDb({ db: stack.db, tenantId: admin.tenantId });
    const actor = createSystemUser(admin.tenantId);

    const { id: liveFileRefId, storageKey: liveStorageKey } = await uploadFile(
      "invoice.pdf",
      pdfBytes,
      "application/pdf",
    );
    const writtenResult = await writeDocumentExtractForLiveFileRef({
      tenantDb: tdb,
      actor,
      fileRefId: liveFileRefId,
      storageKey: liveStorageKey,
      pages: [{ pageNumber: 1, text: "invoice text" }],
      meta: testMeta,
    });
    expect(writtenResult.kind).toBe("written");
    expect(
      await selectMany(stack.db, documentExtractsTable, { fileRefId: liveFileRefId }),
    ).toHaveLength(1);

    const { id: deletedFileRefId, storageKey: deletedStorageKey } = await uploadFile(
      "deleted.pdf",
      pdfBytes,
      "application/pdf",
    );
    await deleteFileRef(deletedFileRefId);
    const skippedForDeleted = await writeDocumentExtractForLiveFileRef({
      tenantDb: tdb,
      actor,
      fileRefId: deletedFileRefId,
      storageKey: deletedStorageKey,
      pages: [{ pageNumber: 1, text: "invoice text" }],
      meta: testMeta,
    });
    expect(skippedForDeleted).toEqual({ kind: "skipped", reason: "file_ref_deleted" });
    expect(
      await selectMany(stack.db, documentExtractsTable, { fileRefId: deletedFileRefId }),
    ).toHaveLength(0);

    const { id: forgottenFileRefId, storageKey: forgottenStorageKey } = await uploadFile(
      "forgotten.pdf",
      pdfBytes,
      "application/pdf",
    );
    const forgetResult = await fileRefExecutor.forget({ id: forgottenFileRefId }, actor, tdb);
    if (!forgetResult.isSuccess) throw new Error(`forget failed: ${forgetResult.error.message}`);
    const skippedForForgotten = await writeDocumentExtractForLiveFileRef({
      tenantDb: tdb,
      actor,
      fileRefId: forgottenFileRefId,
      storageKey: forgottenStorageKey,
      pages: [{ pageNumber: 1, text: "invoice text" }],
      meta: testMeta,
    });
    expect(skippedForForgotten).toEqual({ kind: "skipped", reason: "file_ref_deleted" });
    expect(
      await selectMany(stack.db, documentExtractsTable, { fileRefId: forgottenFileRefId }),
    ).toHaveLength(0);
  });

  test("a provider write bypassing the helper, landing after fileRef.deleted was already processed, still gets forgotten", async () => {
    const { id: fileRefId, storageKey } = await uploadFile(
      "invoice.pdf",
      pdfBytes,
      "application/pdf",
    );
    await deleteFileRef(fileRefId);
    // forget-extract-with-file-ref has already processed fileRef.deleted at
    // this point — a provider write landing after is exactly the race the
    // documentExtract.created handler exists for.
    await stack.eventDispatcher?.runOnce();

    const user = createSystemUser(admin.tenantId);
    const tdb = createTenantDb({ db: stack.db, tenantId: admin.tenantId });
    const lateWriteResult = await documentExtractExecutorForSeed.create(
      {
        fileRefId,
        storageKey,
        pages: writeIngestPages([{ pageNumber: 1, text: "invoice text" }]),
        meta: testMeta,
      },
      user,
      tdb,
    );
    if (!lateWriteResult.isSuccess) {
      throw new Error(`late write failed: ${lateWriteResult.error.message}`);
    }

    await waitFor(async () => {
      await stack.eventDispatcher?.runOnce();
      expect(await selectMany(stack.db, documentExtractsTable, { fileRefId })).toHaveLength(0);
    });
  });

  test("a provider write bypassing the helper, landing after fileRef.forgotten was already processed, still gets forgotten", async () => {
    const { id: fileRefId, storageKey } = await uploadFile(
      "invoice.pdf",
      pdfBytes,
      "application/pdf",
    );
    const user = createSystemUser(admin.tenantId);
    const tdb = createTenantDb({ db: stack.db, tenantId: admin.tenantId });
    const forgetResult = await fileRefExecutor.forget({ id: fileRefId }, user, tdb);
    if (!forgetResult.isSuccess) throw new Error(`forget failed: ${forgetResult.error.message}`);
    await stack.eventDispatcher?.runOnce();

    const lateWriteResult = await documentExtractExecutorForSeed.create(
      {
        fileRefId,
        storageKey,
        pages: writeIngestPages([{ pageNumber: 1, text: "invoice text" }]),
        meta: testMeta,
      },
      user,
      tdb,
    );
    if (!lateWriteResult.isSuccess) {
      throw new Error(`late write failed: ${lateWriteResult.error.message}`);
    }

    await waitFor(async () => {
      await stack.eventDispatcher?.runOnce();
      expect(await selectMany(stack.db, documentExtractsTable, { fileRefId })).toHaveLength(0);
    });
  });
});

describe("fileRef.created — no provider mounted", () => {
  let noProviderStack: TestStack;
  let noProviderFileProvider: InMemoryFileProvider;

  beforeAll(async () => {
    noProviderFileProvider = createInMemoryFileProvider();
    noProviderStack = await setupTestStack({
      features: [
        createConfigFeature(),
        createTenantFeature(),
        createComplianceProfilesFeature(),
        createTenantLifecycleFeature(),
        createDocumentIngestFoundationFeature(),
      ],
      files: { storageProvider: noProviderFileProvider },
      jobs: {
        consumerLane: "worker",
        queueNamePrefix: testRunQueueNamePrefix("document-ingest-foundation-no-provider"),
      },
    });
    await unsafeCreateEntityTable(noProviderStack.db, tenantEntity);
  });

  afterAll(async () => {
    await noProviderStack.cleanup();
  });

  test("pdf upload is skipped as unsupported-mime-type — mounting the feature with zero providers is valid", async () => {
    const token = await noProviderStack.jwt.sign(admin);
    const formData = new FormData();
    formData.append(
      "file",
      new File([Buffer.from(pdfBytes)], "invoice.pdf", { type: "application/pdf" }),
    );
    const uploadRes = await noProviderStack.app.request("/api/files", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: formData,
    });
    expect(uploadRes.status).toBe(201);

    await noProviderStack.eventDispatcher?.runOnce();

    const requested = await asRawClient(noProviderStack.db).unsafe(
      `SELECT payload FROM kumiko_events WHERE type = $1`,
      ["document-ingest-foundation:event:document-ingest-requested"],
    );
    expect(requested).toHaveLength(0);

    const skipped = await asRawClient(noProviderStack.db).unsafe(
      `SELECT payload FROM kumiko_events WHERE type = $1`,
      ["document-ingest-foundation:event:document-ingest-skipped"],
    );
    expect(skipped).toHaveLength(1);
    expect((skipped as { payload: Record<string, unknown> }[])[0]?.payload).toMatchObject({
      reason: "unsupported-mime-type",
    });
  });
});

describe("documentExtract projection rebuild", () => {
  test("replays the stored document-extract events into read_document_extracts", async () => {
    const fileRefId = generateId();
    const id = await seedDocumentExtract(admin.tenantId, fileRefId);
    const [before] = await selectMany(stack.db, documentExtractsTable, { id });
    expect(before?.["fileRefId"]).toBe(fileRefId);

    await createProjectionStateTable(stack.db);
    await rebuildProjection("document-ingest-foundation:projection:document-extract-entity", {
      db: stack.db,
      registry: stack.registry,
    });

    const [after] = await selectMany(stack.db, documentExtractsTable, { id });
    expect(after).toEqual(before);
  });
});
