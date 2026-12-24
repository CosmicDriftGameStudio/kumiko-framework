// What a provider reports: the extract with exactly one terminal event, caught up when an earlier
// delivery died in between, the page progress, and the readers that return both.

import { describe, expect, test } from "bun:test";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  defineFeature,
  defineMspApply,
  type SessionUser,
} from "@cosmicdrift/kumiko-framework/engine";
import { InternalError } from "@cosmicdrift/kumiko-framework/errors";
import { getStreamVersion } from "@cosmicdrift/kumiko-framework/event-store";
import {
  createProjectionStateTable,
  rebuildProjection,
} from "@cosmicdrift/kumiko-framework/pipeline";
import { subjectKeysForEachTest, userOfNewTenant } from "@cosmicdrift/kumiko-testing/helpers";
import { documentIngestAggregateId } from "../aggregate-id.ts";
import { appendMissingDocumentExtractEvent } from "../append-missing-extract-event.ts";
import { completeDocumentExtract } from "../complete-document-extract.ts";
import {
  listDocumentExtractSummaries,
  loadDocumentExtract,
  loadDocumentIngestProgress,
} from "../document-extract-reader.ts";
import {
  documentExtractFailedPayloadSchema,
  documentExtractReadyPayloadSchema,
} from "../events.ts";
import { reportIngestProgress } from "../report-ingest-progress.ts";
import { documentIngestProgressTable } from "../tables.ts";
import { eraseKey, ingestStage, META, PAGES, type UploadedFile } from "./ingest-stage.ts";

const READY = "test-extract-events:event:document-extract-ready";
const FAILED = "test-extract-events:event:document-extract-failed";
const ERROR_PREFIX = "einvoice: ";
const UNKNOWN_ID = "00000000-0000-4000-8000-000000000999";

const observed: { readonly type: string; readonly payload: Record<string, unknown> }[] = [];
const observe = defineMspApply(async ({ type, payload }) => {
  observed.push({ type, payload });
});

const terminalEventsFeature = defineFeature("test-extract-events", (r) => {
  r.requires({ features: ["document-ingest-foundation"] });
  r.defineEvent("document-extract.ready", documentExtractReadyPayloadSchema, { piiFields: "none" });
  r.defineEvent("document-extract.failed", documentExtractFailedPayloadSchema, {
    piiFields: "none",
  });
  r.multiStreamProjection({
    name: "observe-terminal-events",
    apply: { [READY]: observe, [FAILED]: observe },
  });
});

// No provider is mounted, so nobody but the test writes an extract.
const stage = ingestStage({ features: [terminalEventsFeature], dbPoolMax: 10 });
const { stack, dbOf, systemOf, runConsumers, upload, createExtract, extractsOf } = stage;
subjectKeysForEachTest();

const depsOf = (user: SessionUser) => ({
  tenantDb: dbOf(user),
  registry: stack.registry,
  actor: systemOf(user),
});
const options = {
  readyEventQn: READY,
  failedEventQn: FAILED,
  mapError: (error: string) =>
    error.startsWith(ERROR_PREFIX) ? error.slice(ERROR_PREFIX.length) : error,
};
const complete = (user: SessionUser, { id, storageKey }: UploadedFile, error?: string) =>
  completeDocumentExtract(
    depsOf(user),
    {
      fileRefId: id,
      storageKey,
      pages: PAGES,
      meta: error === undefined ? META : { ...META, error },
    },
    options,
  );

/** The terminal events consumers have seen for a file, after one more pass. */
async function terminalEventsOf(fileRefId: string) {
  await runConsumers();
  return observed.filter(({ payload }) => payload["fileRefId"] === fileRefId);
}

test("without a provider an upload is skipped as an unsupported type", async () => {
  const user = userOfNewTenant(["Admin"]);
  const { id } = await upload(user);

  await runConsumers();

  expect(await stage.ingestEvents(user)).toMatchObject({
    requested: [],
    skipped: [{ fileRefId: id, reason: "unsupported-mime-type" }],
  });
});

describe("completeDocumentExtract", () => {
  test("writes the extract and its ready event, once however often it is delivered", async () => {
    const user = userOfNewTenant(["Admin"]);
    const file = await upload(user);

    expect(await complete(user, file)).toBe("appended-ready");

    const [extract] = await extractsOf(file.id);
    const documentExtractId = extract?.id;
    const ready = { type: READY, payload: { documentExtractId, fileRefId: file.id } };
    expect(await terminalEventsOf(file.id)).toEqual([ready]);
    // The ready event is the second event of the extract; a rebuild sets the same version.
    expect(extract?.version).toBe(2);
    expect(await loadDocumentExtract({ db: dbOf(user), user: systemOf(user) }, file.id)).toEqual({
      id: String(documentExtractId),
      fileRefId: file.id,
      meta: META,
      hasError: false,
      pages: PAGES,
    });

    expect(await complete(user, file)).toBe("already-terminal");
    expect(await extractsOf(file.id)).toEqual(extract ? [extract] : []);
    expect(await terminalEventsOf(file.id)).toEqual([ready]);
  });

  test("appends the failed event with the mapped error", async () => {
    const user = userOfNewTenant(["Admin"]);
    const file = await upload(user);

    expect(await complete(user, file, `${ERROR_PREFIX}broken`)).toBe("appended-failed");

    expect(await terminalEventsOf(file.id)).toMatchObject([
      { type: FAILED, payload: { error: "broken" } },
    ]);
  });

  test("catches up the event of a delivery that wrote the extract and died", async () => {
    const user = userOfNewTenant(["Admin"]);
    const file = await upload(user);
    const documentExtractId = await createExtract(user, file.id);

    expect(await complete(user, file)).toBe("appended-ready");

    expect(await terminalEventsOf(file.id)).toMatchObject([
      { type: READY, payload: { documentExtractId } },
    ]);
    expect(await extractsOf(file.id)).toMatchObject([{ id: documentExtractId }]);
  });

  test("skips a deleted file without extract or event", async () => {
    const user = userOfNewTenant(["Admin"]);
    const file = await upload(user);
    await stage.remove.deleted(user, file.id);

    expect(await complete(user, file)).toBe("skipped-file-ref-deleted");

    expect(await extractsOf(file.id)).toEqual([]);
    expect(await terminalEventsOf(file.id)).toEqual([]);
  });
});

describe("appendMissingDocumentExtractEvent", () => {
  /** An aborted run: the extract exists, its terminal event does not. */
  async function abortedRun() {
    const user = userOfNewTenant(["Admin"]);
    const { id: fileRefId } = await upload(user);
    return { user, fileRefId, documentExtractId: await createExtract(user, fileRefId) };
  }
  const versionOf = ({ tenantId }: SessionUser, extractId: string) =>
    getStreamVersion(stack.db, extractId, tenantId);

  test.each([
    { meta: null, result: "appended-ready", type: READY, reported: {} },
    {
      meta: { error: `${ERROR_PREFIX}kaputt` },
      result: "appended-failed",
      type: FAILED,
      reported: { error: "kaputt" },
    },
    {
      // Mapped to nothing: the original error is reported instead of an empty one.
      meta: { error: ERROR_PREFIX },
      result: "appended-failed",
      type: FAILED,
      reported: { error: ERROR_PREFIX },
    },
    {
      meta: { error: { code: "x" } },
      result: "appended-failed",
      type: FAILED,
      reported: { error: '{"code":"x"}' },
    },
  ] as const)("meta $meta is caught up as $result", async ({ meta, result, type, reported }) => {
    const { user, fileRefId, documentExtractId } = await abortedRun();
    expect(await versionOf(user, documentExtractId)).toBe(1);

    const append = () =>
      appendMissingDocumentExtractEvent(
        depsOf(user),
        { id: documentExtractId, meta },
        fileRefId,
        options,
      );
    expect(await append()).toBe(result);
    expect(await append()).toBe("already-terminal");

    expect(await versionOf(user, documentExtractId)).toBe(2);
    expect(await terminalEventsOf(fileRefId)).toEqual([
      { type, payload: { documentExtractId, fileRefId, ...reported } },
    ]);
  });

  test("two concurrent runs append one event", async () => {
    const { user, fileRefId, documentExtractId } = await abortedRun();
    const existing = { id: documentExtractId, meta: null };

    const results = await Promise.all(
      [1, 2].map(() =>
        appendMissingDocumentExtractEvent(depsOf(user), existing, fileRefId, options),
      ),
    );

    expect(results.sort()).toEqual(["already-terminal", "appended-ready"]);
    expect(await versionOf(user, documentExtractId)).toBe(2);
  });

  test("refuses an unknown extract and leaves no stream behind", async () => {
    const user = userOfNewTenant(["Admin"]);
    const unknown = { id: UNKNOWN_ID, meta: null };

    await expect(
      appendMissingDocumentExtractEvent(depsOf(user), unknown, crypto.randomUUID(), options),
    ).rejects.toThrow(InternalError);

    expect(await versionOf(user, UNKNOWN_ID)).toBe(0);
  });
});

describe("the extract readers", () => {
  test("map known files to their summary and leave unknown ones out", async () => {
    const user = userOfNewTenant(["Admin"]);
    const good = await upload(user);
    const broken = await upload(user);
    await complete(user, good);
    await complete(user, broken, "broken");
    const summaryOf = async (id: string, meta: object, hasError: boolean) => [
      id,
      { id: (await extractsOf(id))[0]?.id ?? "missing", fileRefId: id, meta, hasError },
    ];

    const ids = [good.id, broken.id, UNKNOWN_ID];
    const summaries = await listDocumentExtractSummaries(dbOf(user), ids);

    expect(Object.fromEntries(summaries)).toEqual(
      Object.fromEntries([
        await summaryOf(good.id, META, false),
        await summaryOf(broken.id, { ...META, error: "broken" }, true),
      ]),
    );
    expect((await listDocumentExtractSummaries(dbOf(user), [])).size).toBe(0);
  });

  test("return no text once the record key is erased, but still the summary", async () => {
    const user = userOfNewTenant(["Admin"]);
    const { id } = await upload(user);
    const extractId = await createExtract(user, id);
    const load = (fileRefId: string) =>
      loadDocumentExtract({ db: dbOf(user), user: systemOf(user) }, fileRefId);
    expect(await load(id)).toMatchObject({ pages: PAGES });

    await eraseKey({ kind: "record", entity: "document-extract", id: extractId });

    expect(await load(id)).toBeNull();
    expect((await listDocumentExtractSummaries(dbOf(user), [id])).has(id)).toBe(true);
    expect(await load(UNKNOWN_ID)).toBeNull();
  });

  test("a rebuild restores the row from the stored events", async () => {
    const id = crypto.randomUUID();
    await createExtract(userOfNewTenant(["Admin"]), id);
    const before = await extractsOf(id);
    expect(before).toMatchObject([{ fileRefId: id }]);

    await createProjectionStateTable(stack.db);
    await rebuildProjection("document-ingest-foundation:projection:document-extract-entity", {
      db: stack.db,
      registry: stack.registry,
    });

    expect(await extractsOf(id)).toEqual(before);
  });
});

describe("reportIngestProgress", () => {
  const EIGHT_PAGES = Array.from({ length: 8 }, (_, index) => index + 1);

  test.each([
    { name: "one after the other", batches: [[1], [2]], reached: 2 },
    { name: "with the lower count last", batches: [[5], [2]], reached: 5 },
    { name: "all at once", batches: [EIGHT_PAGES], reached: 8 },
  ])("keeps one row on the highest count: $name", async ({ batches, reached }) => {
    const user = userOfNewTenant(["Admin"]);
    const report = (fileRefId: string, pagesDone: number) =>
      reportIngestProgress(dbOf(user), { fileRefId, pagesDone, pagesTotal: 8 });
    await report("other-file", 1);

    for (const batch of batches) await Promise.all(batch.map((done) => report("file", done)));

    const { tenantId } = user;
    const rows = await selectMany(stack.db, documentIngestProgressTable, { tenantId });
    expect(rows).toHaveLength(2);
    const progressOf = (fileRefId: string) => loadDocumentIngestProgress(dbOf(user), fileRefId);
    expect(await progressOf("file")).toEqual({ pagesDone: reached, pagesTotal: 8 });
    expect(await progressOf("other-file")).toEqual({ pagesDone: 1, pagesTotal: 8 });
    expect(await progressOf(UNKNOWN_ID)).toBeNull();
    // Progress is no event: the ingest stream of the file stays empty.
    const stream = documentIngestAggregateId(tenantId, "file");
    expect(await getStreamVersion(stack.db, stream, tenantId)).toBe(0);
  });
});
