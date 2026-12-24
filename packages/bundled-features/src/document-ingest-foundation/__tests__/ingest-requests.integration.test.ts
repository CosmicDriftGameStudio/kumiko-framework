// An upload becomes documentIngest.requested or .skipped, decided by the mounted providers: their
// mime types and size limits are the only allowlist there is.

import { beforeEach, describe, expect, test } from "bun:test";
import { PII_ERASED_SENTINEL } from "@cosmicdrift/kumiko-framework/crypto";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  createEntity,
  createFileField,
  createTextField,
  defineEntityCreateHandler,
  defineFeature,
  type SessionUser,
} from "@cosmicdrift/kumiko-framework/engine";
import { append, getStreamVersion } from "@cosmicdrift/kumiko-framework/event-store";
import { fileRefsTable } from "@cosmicdrift/kumiko-framework/files";
import {
  createProjectionStateTable,
  rebuildMultiStreamProjection,
  rebuildProjection,
} from "@cosmicdrift/kumiko-framework/pipeline";
import {
  storedEvents,
  subjectKeysForEachTest,
  userOfNewTenant,
  zipWithEntries,
} from "@cosmicdrift/kumiko-testing/helpers";
import { documentIngestAggregateId } from "../aggregate-id.ts";
import { DOCUMENT_INGEST_AGGREGATE_TYPE, DOCUMENT_INGEST_REQUESTED_EVENT_QN } from "../events.ts";
import { documentIngestProviderTrigger, EXT_DOCUMENT_INGEST_PROVIDER } from "../providers.ts";
import { decrypted, eraseKey, ingestStage, pdfFile, pngFile, textFile } from "./ingest-stage.ts";

const DOCX_MIME_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const PDF_LIMIT = 200;

const received: { readonly provider: string; readonly payload: unknown }[] = [];

/** A provider whose worker job records what it is given. */
const providerFeature = (name: string, mimeTypes: string[], maxFileBytes: number) =>
  defineFeature(`test-ingest-${name}`, (r) => {
    r.requires({ features: ["document-ingest-foundation"] });
    r.applyExtension({ name: EXT_DOCUMENT_INGEST_PROVIDER, entity: name, mimeTypes, maxFileBytes });
    r.job({
      name: `${name}-worker`,
      trigger: documentIngestProviderTrigger(name),
      runIn: "worker",
      handler: async (payload) => {
        received.push({ provider: name, payload });
      },
    });
  });

const noteEntity = createEntity({
  name: "note",
  table: "ingest_attachment_notes",
  fields: {
    title: createTextField({ personal: false, reason: "test_fixture", required: true }),
    attachment: createFileField(),
  },
});
const notesFeature = defineFeature("ingest-notes", (r) => {
  r.entity(noteEntity);
  r.writeHandler(defineEntityCreateHandler("note", noteEntity, { access: { roles: ["Admin"] } }));
});

const { stack, runConsumers, upload, ingestEvents } = ingestStage({
  features: [
    providerFeature("scans", ["application/pdf", "image/png"], PDF_LIMIT),
    providerFeature("office", [DOCX_MIME_TYPE], 500),
    providerFeature("xml", ["application/xml", "text/xml"], 500),
    notesFeature,
  ],
  jobs: { consumerLane: "worker" },
});

beforeEach(async () => {
  // The jobs outlive the test that caused them; settled here, none of them runs with the subject
  // keys of the next test.
  await stack.drainJobs();
});

describe("an uploaded file", () => {
  test.each([
    { file: pdfFile(), provider: "scans", mimeType: "application/pdf" },
    { file: pngFile(), provider: "scans", mimeType: "image/png" },
    {
      // The upload route checks the content of a docx: a ZIP with a word/ entry.
      file: new File([Buffer.from(zipWithEntries("word/document.xml"))], "report.docx", {
        type: DOCX_MIME_TYPE,
      }),
      provider: "office",
      mimeType: DOCX_MIME_TYPE,
    },
    {
      file: new File(['<?xml version="1.0"?><Invoice/>'], "invoice.xml", {
        type: "application/octet-stream",
      }),
      provider: "xml",
      mimeType: "application/xml",
    },
  ])(
    "$file.name is requested from $provider alone, by pointer and without its bytes",
    async ({ file, provider, mimeType }) => {
      const user = userOfNewTenant(["Admin"]);
      const { id, storageKey } = await upload(user, file);

      await stack.drainJobs();

      const { name: fileName, size } = file;
      const payload = { fileRefId: id, storageKey, fileName, mimeType, size, provider };
      expect(await ingestEvents(user)).toEqual({ requested: [payload], skipped: [] });
      expect(received.filter((job) => JSON.stringify(job.payload).includes(id))).toEqual([
        { provider, payload: expect.objectContaining(payload) },
      ]);
    },
  );

  const hugePdf = new Uint8Array(PDF_LIMIT + 1);
  hugePdf.set(new TextEncoder().encode("%PDF-1.4"));

  test.each([
    {
      file: textFile(),
      reason: "unsupported-mime-type",
      // The upload route appends a charset to the type.
      mimeType: expect.stringMatching(/^text\/plain/),
    },
    {
      file: pdfFile("huge.pdf", hugePdf),
      reason: "file-too-large",
      mimeType: "application/pdf",
    },
  ])("$file.name is skipped as $reason", async ({ file, reason, mimeType }) => {
    const user = userOfNewTenant(["Admin"]);
    const { id, storageKey } = await upload(user, file);

    await stack.drainJobs();

    const { name: fileName, size } = file;
    expect(await ingestEvents(user)).toEqual({
      requested: [],
      skipped: [{ fileRefId: id, storageKey, fileName, mimeType, size, reason }],
    });
  });
});

describe("ingest events live on their own stream", () => {
  const uploadForNote = (user: SessionUser, name: string) =>
    upload(user, pngFile(name), { entityType: "note", fieldName: "attachment" });

  const requestsFor = async (fileRefId: string) =>
    (await storedEvents(stack.db, { type: DOCUMENT_INGEST_REQUESTED_EVENT_QN })).filter(
      ({ payload }) => payload["fileRefId"] === fileRefId,
    );
  const fileRow = async (id: string) => (await selectMany(stack.db, fileRefsTable, { id }))[0];
  const saveNote = async (user: SessionUser, attachment: string) =>
    stack.http.writeOk<{ id: string }>(
      "ingest-notes:write:note:create",
      { title: "With scan", attachment },
      user,
    );

  test("a pending upload has only its own events on its stream and binds on save", async () => {
    const user = userOfNewTenant(["Admin"]);
    const { id } = await uploadForNote(user, "scan.png");
    await runConsumers();

    const ownStream = await storedEvents(stack.db, { aggregateId: id });
    expect(ownStream.map(({ type }) => type)).toEqual(["fileRef.created"]);
    const derivedStream = documentIngestAggregateId(user.tenantId, id);
    expect(await requestsFor(id)).toEqual([
      expect.objectContaining({ aggregateId: derivedStream }),
    ]);

    const note = await saveNote(user, id);
    await runConsumers();
    expect(await fileRow(id)).toMatchObject({ entityType: "note", entityId: note.id });
  });

  test("a legacy ingest event on the fileRef stream harms no rebuild, pass or binding", async () => {
    const user = userOfNewTenant(["Admin"]);
    const { id } = await uploadForNote(user, "legacy.png");
    await runConsumers();
    const [derived] = await requestsFor(id);
    if (!derived) throw new Error("expected the derived requested event");

    // What the old code wrote: the requested event on the stream of the file itself.
    await append(stack.db, {
      aggregateId: id,
      aggregateType: DOCUMENT_INGEST_AGGREGATE_TYPE,
      tenantId: user.tenantId,
      expectedVersion: await getStreamVersion(stack.db, id, user.tenantId),
      type: DOCUMENT_INGEST_REQUESTED_EVENT_QN,
      payload: derived.payload,
      metadata: { userId: user.id },
    });
    expect(await requestsFor(id)).toHaveLength(2);

    const before = await fileRow(id);
    expect(before).toMatchObject({ id });
    await createProjectionStateTable(stack.db);
    const rebuildContext = { db: stack.db, registry: stack.registry };
    await rebuildProjection("files:projection:file-ref-entity", rebuildContext);
    expect(await fileRow(id)).toEqual(before);

    await expect(
      rebuildMultiStreamProjection(
        "document-ingest-foundation:projection:request-ingest",
        rebuildContext,
      ),
    ).rejects.toThrow(/pure side-effect consumer/);

    await runConsumers();
    expect(await requestsFor(id)).toHaveLength(2);

    const note = await saveNote(user, id);
    expect(await fileRow(id)).toMatchObject({ entityId: note.id });

    const { id: freshId } = await uploadForNote(user, "fresh.png");
    await runConsumers();
    expect((await requestsFor(freshId)).map(({ aggregateId }) => aggregateId)).toEqual([
      documentIngestAggregateId(user.tenantId, freshId),
    ]);
  });
});

describe("the file name in the ingest events", () => {
  subjectKeysForEachTest();

  test.each([
    { outcome: "requested", file: pdfFile("Mustermann-Erika-Lohn.pdf") },
    { outcome: "skipped", file: textFile("Mustermann-Erika-Notiz.txt") },
  ] as const)(
    "is encrypted when $outcome, and unreadable once the key of the file is erased",
    async ({ outcome, file }) => {
      const user = userOfNewTenant(["Admin"]);
      const { id } = await upload(user, file);
      await runConsumers();

      const events = (await ingestEvents(user))[outcome];
      expect(events).toHaveLength(1);
      const stored = events[0]?.["fileName"];
      expect(stored).toStartWith(`kumiko-pii:v2:user:${id}:`);
      expect(stored).not.toContain(file.name);
      expect(await decrypted(stored, "fileName")).toBe(file.name);

      await eraseKey({ kind: "user", userId: id });
      expect(await decrypted(stored, "fileName")).toBe(PII_ERASED_SENTINEL);
    },
  );
});
