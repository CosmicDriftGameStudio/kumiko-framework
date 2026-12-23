// document-ingest-foundation — fileRef.created MSP integration test.
//
// Proves the end-to-end trigger flow: upload → fileRef.created →
// documentIngest.requested, gated on the mounted provider's mimeTypes/size
// cap. Mounts small test provider features instead of relying on any
// hardcoded allowlist/cap — there is none anymore.

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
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
  type JobHandlerFn,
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
  setupTestStackForSuite,
  waitFor,
  zipWithEntries,
} from "@cosmicdrift/kumiko-testing/helpers";
import { testRunQueueNamePrefix } from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import { tenantLifecycleFeatures } from "../../__tests__/feature-bundles.ts";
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
const INVOICE_PAGES = [{ pageNumber: 1, text: "invoice text" }];
const PROVIDER_A_META = {
  provider: PROVIDER_A_NAME,
  ms: 1,
  needsOcr: false,
  pagesParsed: 1,
  totalPages: 1,
};
const PROVIDER_XML_NAME = "test-provider-xml";

function providerFeature(
  name: string,
  mimeTypes: string[],
  maxFileBytes: number,
  handler: JobHandlerFn,
) {
  return defineFeature(`test-document-ingest-${name.replace("test-", "")}`, (r) => {
    r.requires({ features: ["document-ingest-foundation"] });
    r.applyExtension({
      name: EXT_DOCUMENT_INGEST_PROVIDER,
      entity: name,
      mimeTypes,
      maxFileBytes,
    });
    r.job({
      name: `${name}-worker`,
      trigger: documentIngestProviderTrigger(name),
      runIn: "worker",
      handler,
    });
  });
}

const testProviderAFeature = providerFeature(
  PROVIDER_A_NAME,
  ["application/pdf", "image/png"],
  PROVIDER_A_MAX_BYTES,
  async (rawPayload, ctx) => {
    const payload = documentIngestRequestedPayloadSchema.parse(rawPayload);
    // No own existence check on purpose: idempotency under redelivery and the
    // delete→restore race is the helper's job.
    await writeDocumentExtractForLiveFileRef({
      tenantDb: ctx.db,
      actor: ctx.systemUser,
      fileRefId: payload.fileRefId,
      storageKey: payload.storageKey,
      pages: INVOICE_PAGES,
      meta: PROVIDER_A_META,
    });
    providerAProcessed.push({ fileRefId: payload.fileRefId });
  },
);

const testProviderBFeature = providerFeature(
  PROVIDER_B_NAME,
  [DOCX_MIME_TYPE],
  PROVIDER_B_MAX_BYTES,
  async (payload) => {
    providerBProcessed.push({ fileRefId: payload["fileRefId"] as string });
  },
);

const testProviderXmlFeature = providerFeature(
  PROVIDER_XML_NAME,
  ["application/xml", "text/xml"],
  PROVIDER_B_MAX_BYTES,
  async () => {},
);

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

const stack = setupTestStackForSuite(() => {
  provider = createInMemoryFileProvider();

  return {
    features: [
      createFilesFeature(),
      ...tenantLifecycleFeatures(),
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
  };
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
  { target = stack, fields = {} }: { target?: typeof stack; fields?: Record<string, string> } = {},
): Promise<{ id: string; storageKey: string }> {
  const token = await target.jwt.sign(admin);
  const formData = new FormData();
  for (const [field, value] of Object.entries(fields)) formData.append(field, value);
  formData.append("file", new File([Buffer.from(content)], fileName, { type: mimeType }));
  const res = await target.app.request("/api/files", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
    body: formData,
  });
  expect(res.status).toBe(201);
  return (await res.json()) as { id: string; storageKey: string };
}

type IngestOutcome = "requested" | "skipped";

async function loadIngestEvents(
  outcome: IngestOutcome,
  { fileRefId, db = stack.db }: { fileRefId?: string; db?: typeof stack.db } = {},
): Promise<{ payload: Record<string, unknown> }[]> {
  const rows = await asRawClient(db).unsafe(
    `SELECT payload FROM kumiko_events WHERE type = $1 ORDER BY id ASC`,
    [`document-ingest-foundation:event:document-ingest-${outcome}`],
  );
  const events = rows as { payload: Record<string, unknown> }[];
  return fileRefId ? events.filter((row) => row.payload["fileRefId"] === fileRefId) : events;
}

function systemContext() {
  const user = createSystemUser(admin.tenantId);
  return { user, tdb: createTenantDb({ db: stack.db, tenantId: admin.tenantId }) };
}

async function deleteFileRef(fileRefId: string): Promise<void> {
  const token = await stack.jwt.sign(admin);
  const res = await stack.app.request(`/api/files/${fileRefId}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${token}` },
  });
  expect(res.status).toBe(200);
}

async function forgetFileRef(fileRefId: string): Promise<void> {
  const { user, tdb } = systemContext();
  const result = await fileRefExecutor.forget({ id: fileRefId }, user, tdb);
  if (!result.isSuccess) throw new Error(`fileRef forget failed: ${result.error.message}`);
}

async function restoreFileRef(fileRefId: string): Promise<void> {
  const { user, tdb } = systemContext();
  const result = await fileRefExecutor.restore({ id: fileRefId }, user, tdb);
  if (!result.isSuccess) throw new Error(`restore failed: ${result.error.message}`);
}

async function createExtract(
  tenantId: TenantId,
  fileRefId: string,
  storageKey: string,
): Promise<string> {
  const result = await documentExtractExecutorForSeed.create(
    { fileRefId, storageKey, pages: writeIngestPages(INVOICE_PAGES), meta: PROVIDER_A_META },
    createSystemUser(tenantId),
    createTenantDb({ db: stack.db, tenantId }),
  );
  if (!result.isSuccess) throw new Error(`extract write failed: ${result.error.message}`);
  return String(result.data.id);
}

const seedDocumentExtract = (tenantId: TenantId, fileRefId: string) =>
  createExtract(tenantId, fileRefId, `s3://bucket/${fileRefId}`);

async function seedTwoExtracts() {
  const { id: fileRefId } = await uploadFile("invoice.pdf", pdfBytes, "application/pdf");
  const extractId = await seedDocumentExtract(admin.tenantId, fileRefId);
  const { id: otherFileRefId } = await uploadFile("other.pdf", pdfBytes, "application/pdf");
  const otherExtractId = await seedDocumentExtract(admin.tenantId, otherFileRefId);
  return { fileRefId, extractId, otherExtractId };
}

const extractsFor = (fileRefId: string) =>
  selectMany(stack.db, documentExtractsTable, { fileRefId });

async function waitForExtracts(fileRefId: string, count: number): Promise<void> {
  await waitFor(async () => {
    await stack.eventDispatcher?.runOnce();
    expect(await extractsFor(fileRefId)).toHaveLength(count);
  });
}

async function loadForgetConsumer() {
  const rows = await asRawClient(stack.db).unsafe(
    `SELECT status, last_error, last_processed_event_id FROM kumiko_event_consumers WHERE name = $1`,
    ["document-ingest-foundation:projection:forget-extract-with-file-ref"],
  );
  return (
    rows as { status: string; last_error: string | null; last_processed_event_id: string }[]
  )[0];
}

describe("fileRef.created → documentIngest.requested", () => {
  test("PDF upload requests ingest with the fileRef pointer, no binary, tagged with the winning provider", async () => {
    const { id, storageKey } = await uploadFile("invoice.pdf", pdfBytes, "application/pdf");

    await stack.eventDispatcher?.runOnce();

    const rows = await loadIngestEvents("requested");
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

    const requested = await loadIngestEvents("requested", { fileRefId: id });
    expect(requested).toHaveLength(1);
    expect(requested[0]?.payload).toMatchObject({
      mimeType: "application/xml",
      provider: PROVIDER_XML_NAME,
    });
  });

  test("image/png upload also requests ingest — same provider claims both mimeTypes", async () => {
    await uploadFile("scan.png", pngBytes, "image/png");

    await stack.eventDispatcher?.runOnce();

    expect(await loadIngestEvents("requested")).toHaveLength(1);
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

    const requested = await loadIngestEvents("requested");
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

    expect(await loadIngestEvents("requested")).toHaveLength(0);
    const skipped = await loadIngestEvents("skipped");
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

    expect(await loadIngestEvents("requested")).toHaveLength(0);
    const skipped = await loadIngestEvents("skipped");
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
  async function uploadPending(fileName: string): Promise<string> {
    const fields = { entityType: "note", fieldName: "attachment" };
    return (await uploadFile(fileName, pngBytes, "image/png", { fields })).id;
  }

  async function requestedRowsFor(fileRefId: string): Promise<StoredEvent[]> {
    const rows = await selectMany<StoredEvent>(stack.db, eventsTable, {
      type: DOCUMENT_INGEST_REQUESTED_EVENT_QN,
    });
    return rows.filter((row) => row.payload["fileRefId"] === fileRefId);
  }

  test("a claimed pending upload keeps the fileRef stream free of foreign events and binds on save", async () => {
    const id = await uploadPending("scan.png");

    await stack.eventDispatcher?.runOnce();

    const onFileRefStream = await selectMany<StoredEvent>(stack.db, eventsTable, {
      aggregateId: id,
    });
    expect([...new Set(onFileRefStream.map((row) => row.aggregateType))]).toEqual(["fileRef"]);

    const requested = await requestedRowsFor(id);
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
    const id = await uploadPending("legacy.png");
    await stack.eventDispatcher?.runOnce();

    const [derived] = await requestedRowsFor(id);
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
    expect(await requestedRowsFor(id)).toHaveLength(2);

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
    expect(await requestedRowsFor(id)).toHaveLength(2);

    // (d) the save still binds although the fileRef stream carries the legacy event
    const created = await stack.http.writeOk<{ id: string }>(
      ATTACHMENT_NOTE_CREATE,
      { title: "Legacy scan", attachment: id },
      admin,
    );
    const [bound] = await selectMany(stack.db, fileRefsTable, { id });
    expect(bound?.["entityId"]).toBe(created.id);

    // (e) a fresh upload gets exactly one requested event, on the derived stream
    const freshId = await uploadPending("fresh.png");
    await stack.eventDispatcher?.runOnce();
    const fresh = await requestedRowsFor(freshId);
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

  test.each<[IngestOutcome, string, Uint8Array, string]>([
    ["requested", "Mustermann-Erika-Lohn.pdf", pdfBytes, "application/pdf"],
    ["skipped", "Mustermann-Erika-Notiz.txt", textBytes, "text/plain"],
  ])(
    "documentIngest.%s stores the fileName encrypted and unreadable after the fileRef key is shredded",
    async (outcome, fileName, content, mimeType) => {
      const { id } = await uploadFile(fileName, content, mimeType);

      await stack.eventDispatcher?.runOnce();

      const rows = await loadIngestEvents(outcome);
      expect(rows).toHaveLength(1);
      await expectShreddableFileName(id, rows[0]?.payload, fileName);
    },
  );
});

describe("fileRef delete/forget cleanup", () => {
  test.each([
    ["deleted", deleteFileRef],
    ["forgotten", forgetFileRef],
  ])(
    "fileRef.%s forgets the associated documentExtract row, leaving other fileRefs' extracts untouched",
    async (_event, remove) => {
      const { fileRefId, extractId, otherExtractId } = await seedTwoExtracts();

      await remove(fileRefId);
      await stack.eventDispatcher?.runOnce();

      expect(await selectMany(stack.db, documentExtractsTable, { id: extractId })).toHaveLength(0);
      expect(
        await selectMany(stack.db, documentExtractsTable, { id: otherExtractId }),
      ).toHaveLength(1);
    },
  );

  test("fileRef.forgotten shreds the extract's pages, leaving another fileRef's extract readable", async () => {
    const kms = new InMemoryKmsAdapter();
    configurePiiSubjectKms(kms);
    try {
      const { fileRefId, extractId, otherExtractId } = await seedTwoExtracts();

      await forgetFileRef(fileRefId);
      await stack.eventDispatcher?.runOnce();

      const createdPages = async (aggregateId: string): Promise<string> => {
        const events = await selectMany<StoredEvent>(stack.db, eventsTable, { aggregateId });
        const created = events.find((event) => event.type === "document-extract.created");
        const pages = created?.payload?.["pages"];
        expect(isPiiCiphertext(pages)).toBe(true);
        return String(pages);
      };
      const readPages = async (aggregateId: string) => {
        const stored = await createdPages(aggregateId);
        return decryptPiiValueForSubject(kms, stored, { requestId: "t" }, "pages");
      };
      expect(await readPages(extractId)).toBe(PII_ERASED_SENTINEL);
      expect(await readPages(otherExtractId)).not.toBe(PII_ERASED_SENTINEL);
    } finally {
      resetPiiSubjectKmsForTests();
    }
  });

  test("fileRef.deleted with no documentExtract row leaves the cleanup consumer healthy", async () => {
    const { id: fileRefId } = await uploadFile("invoice.pdf", pdfBytes, "application/pdf");

    await deleteFileRef(fileRefId);

    // fileRef.deleted is the latest event at this point (fileRef.created
    // already happened during upload) — its id is the bar the cleanup
    // consumer's cursor must clear to prove it actually processed it,
    // not just an earlier event, without throwing.
    const [deletedEventRow] = (await asRawClient(stack.db).unsafe(
      `SELECT id FROM kumiko_events ORDER BY id DESC LIMIT 1`,
    )) as { id: string }[];
    if (!deletedEventRow) throw new Error("fileRef.deleted event not found");

    await stack.eventDispatcher?.runOnce();

    const consumer = await loadForgetConsumer();
    expect(consumer?.last_error).toBeNull();
    // bigint columns round-trip as strings through the pg driver.
    expect(Number(consumer?.last_processed_event_id)).toBeGreaterThanOrEqual(
      Number(deletedEventRow.id),
    );
  });
});

describe("fileRef.restored → re-ingest", () => {
  test("delete → runOnce → restore → waitFor re-requests ingest and produces a fresh extract", async () => {
    const { id: fileRefId, storageKey } = await uploadFile(
      "invoice.pdf",
      pdfBytes,
      "application/pdf",
    );

    await waitForExtracts(fileRefId, 1);

    await deleteFileRef(fileRefId);
    await stack.eventDispatcher?.runOnce();
    expect(await extractsFor(fileRefId)).toHaveLength(0);

    await restoreFileRef(fileRefId);

    await waitForExtracts(fileRefId, 1);

    const requested = await loadIngestEvents("requested", { fileRefId });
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

    await waitForExtracts(fileRefId, 1);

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

    expect(await extractsFor(fileRefId)).toHaveLength(1);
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
    expect(await loadIngestEvents("skipped", { fileRefId })).toHaveLength(1);

    await deleteFileRef(fileRefId);

    await restoreFileRef(fileRefId);

    await stack.eventDispatcher?.runOnce();

    const skipped = await loadIngestEvents("skipped", { fileRefId });
    expect(skipped).toHaveLength(2);
    expect(skipped.every((row) => row.payload["reason"] === "unsupported-mime-type")).toBe(true);
  });

  test("forget makes restore fail — no re-ingest, only the original upload's requested event survives", async () => {
    const { id: fileRefId } = await uploadFile("invoice.pdf", pdfBytes, "application/pdf");

    await waitForExtracts(fileRefId, 1);
    await forgetFileRef(fileRefId);
    await stack.eventDispatcher?.runOnce();

    const { user, tdb } = systemContext();
    const restoreResult = await fileRefExecutor.restore({ id: fileRefId }, user, tdb);
    expect(restoreResult.isSuccess).toBe(false);
    // code, not instanceof: WriteResult.error is always a plain WriteErrorInfo
    // object (JSON-serializable for the dispatcher's idempotency-key storage),
    // never a KumikoError instance.
    if (!restoreResult.isSuccess) {
      expect(restoreResult.error).toMatchObject({ code: "not_found" });
    }

    await stack.eventDispatcher?.runOnce();

    expect(await loadIngestEvents("requested", { fileRefId })).toHaveLength(1);
    expect(await extractsFor(fileRefId)).toHaveLength(0);
  });
});

// Regression proof for the deferred-context exception on assertIrreversibleOperationAllowed:
// the consumer (separate dispatcher pass, no entryHandler) still forgets the extract cleanly.
describe("fileRef soft-delete via a mid-risk agent tool", () => {
  test("dispatchToolCall delete succeeds, the consumer forgets the extract without a gate error, restore re-ingests", async () => {
    const { id: fileRefId } = await uploadFile("invoice.pdf", pdfBytes, "application/pdf");

    await waitForExtracts(fileRefId, 1);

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

    expect((await loadForgetConsumer())?.last_error).toBeNull();
    expect(await extractsFor(fileRefId)).toHaveLength(0);

    await restoreFileRef(fileRefId);

    await waitForExtracts(fileRefId, 1);
  });
});

describe("orphan extract guard", () => {
  async function uploadAndWrite(fileName: string, before?: (fileRefId: string) => Promise<void>) {
    const { id, storageKey } = await uploadFile(fileName, pdfBytes, "application/pdf");
    await before?.(id);
    const { user, tdb } = systemContext();
    const result = await writeDocumentExtractForLiveFileRef({
      tenantDb: tdb,
      actor: user,
      fileRefId: id,
      storageKey,
      pages: INVOICE_PAGES,
      meta: PROVIDER_A_META,
    });
    return { result, rows: await extractsFor(id) };
  }

  test("writeDocumentExtractForLiveFileRef writes for a live fileRef, skips (no row) for a deleted or forgotten one", async () => {
    const written = await uploadAndWrite("invoice.pdf");
    expect(written.result.kind).toBe("written");
    expect(written.rows).toHaveLength(1);

    const deleted = await uploadAndWrite("deleted.pdf", deleteFileRef);
    expect(deleted.result).toEqual({ kind: "skipped", reason: "file_ref_deleted" });
    expect(deleted.rows).toHaveLength(0);

    const forgotten = await uploadAndWrite("forgotten.pdf", forgetFileRef);
    expect(forgotten.result).toEqual({ kind: "skipped", reason: "file_ref_deleted" });
    expect(forgotten.rows).toHaveLength(0);
  });

  test.each([
    ["deleted", deleteFileRef],
    ["forgotten", forgetFileRef],
  ])(
    "a provider write bypassing the helper, landing after fileRef.%s was already processed, still gets forgotten",
    async (_event, remove) => {
      const { id: fileRefId, storageKey } = await uploadFile(
        "invoice.pdf",
        pdfBytes,
        "application/pdf",
      );
      await remove(fileRefId);
      // forget-extract-with-file-ref has already processed the removal at this point — a provider
      // write landing after is exactly the race the documentExtract.created handler exists for.
      await stack.eventDispatcher?.runOnce();

      await createExtract(admin.tenantId, fileRefId, storageKey);

      await waitForExtracts(fileRefId, 0);
    },
  );
});

describe("fileRef.created — no provider mounted", () => {
  let noProviderFileProvider: InMemoryFileProvider;

  const noProviderStack = setupTestStackForSuite(() => {
    noProviderFileProvider = createInMemoryFileProvider();

    return {
      features: [...tenantLifecycleFeatures(), createDocumentIngestFoundationFeature()],
      files: { storageProvider: noProviderFileProvider },
      jobs: {
        consumerLane: "worker",
        queueNamePrefix: testRunQueueNamePrefix("document-ingest-foundation-no-provider"),
      },
    };
  });

  test("pdf upload is skipped as unsupported-mime-type — mounting the feature with zero providers is valid", async () => {
    await uploadFile("invoice.pdf", pdfBytes, "application/pdf", { target: noProviderStack });

    await noProviderStack.eventDispatcher?.runOnce();

    const db = noProviderStack.db;
    expect(await loadIngestEvents("requested", { db })).toHaveLength(0);
    const skipped = await loadIngestEvents("skipped", { db });
    expect(skipped).toHaveLength(1);
    expect(skipped[0]?.payload).toMatchObject({ reason: "unsupported-mime-type" });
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
