// The extract follows its file: gone when the file is deleted or forgotten, written anew when it is
// restored, whichever consumer or provider job comes first.

import { beforeEach, describe, expect, test } from "bun:test";
import {
  buildAgentManifest,
  buildToolCatalog,
  dispatchToolCall,
  toolNameForQn,
} from "@cosmicdrift/kumiko-bundled-features/agent-tools";
import { PII_ERASED_SENTINEL } from "@cosmicdrift/kumiko-framework/crypto";
import { createEventStoreExecutor, selectMany } from "@cosmicdrift/kumiko-framework/db";
import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { eventsTable, type StoredEvent } from "@cosmicdrift/kumiko-framework/event-store";
import { fileRefEntity, fileRefsTable } from "@cosmicdrift/kumiko-framework/files";
import { eventConsumerStateTable } from "@cosmicdrift/kumiko-framework/pipeline";
import { subjectKeysForEachTest, userOfNewTenant } from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { documentIngestRequestedPayloadSchema } from "../events.ts";
import { writeIngestPages } from "../pages.ts";
import { documentIngestProviderTrigger, EXT_DOCUMENT_INGEST_PROVIDER } from "../providers.ts";
import { writeDocumentExtractForLiveFileRef } from "../write-document-extract.ts";
import { decrypted, ingestStage, META, PAGES, pdfFile, textFile } from "./ingest-stage.ts";

/** The files the provider worked through, once per request. */
const processed: string[] = [];

const providerFeature = defineFeature("test-ingest-provider", (r) => {
  r.requires({ features: ["document-ingest-foundation"] });
  r.applyExtension({
    name: EXT_DOCUMENT_INGEST_PROVIDER,
    entity: "test-provider",
    mimeTypes: ["application/pdf"],
    maxFileBytes: 200,
  });
  r.job({
    name: "test-provider-worker",
    trigger: documentIngestProviderTrigger("test-provider"),
    runIn: "worker",
    handler: async (rawPayload, ctx) => {
      const { fileRefId, storageKey } = documentIngestRequestedPayloadSchema.parse(rawPayload);
      // No existence check of its own on purpose: a redelivery and the race of delete and restore
      // are the job of the helper.
      await writeDocumentExtractForLiveFileRef({
        tenantDb: ctx.db,
        actor: ctx.systemUser,
        fileRefId,
        storageKey,
        pages: PAGES,
        meta: META,
      });
      processed.push(fileRefId);
    },
  });
});

const fileRefExecutor = createEventStoreExecutor(fileRefsTable, fileRefEntity, {
  entityName: "fileRef",
});
// A tool of the agent, not the DELETE route: the event gets a real entry handler, and the consumer
// that forgets the extract must not be stopped by the check for irreversible operations.
const agentToolFeature = defineFeature("test-agent-files", (r) => {
  r.writeHandler({
    name: "delete-file",
    schema: z.object({ id: z.uuid() }),
    handler: async (event, ctx) =>
      fileRefExecutor.delete({ id: event.payload.id }, event.user, ctx.db),
    access: { roles: ["Admin"] },
    description: "Soft-delete a fileRef (mid risk, default agent exposure).",
  });
});

const stage = ingestStage({
  features: [providerFeature, agentToolFeature],
  jobs: { consumerLane: "worker" },
});
const { stack, runConsumers, upload, remove, restore, createExtract, extractsOf } = stage;

const cleanupConsumer = async () =>
  (
    await selectMany(stack.db, eventConsumerStateTable, {
      name: "document-ingest-foundation:projection:forget-extract-with-file-ref",
    })
  )[0];

beforeEach(async () => {
  // The jobs outlive the test that caused them; settled here, none of them runs with the subject
  // keys of the next test.
  await stack.drainJobs();
});

describe.each(["deleted", "forgotten"] as const)("a file that is %s", (removal) => {
  describe("with subject keys", () => {
    subjectKeysForEachTest();

    test("takes its extract and the stored text with it and leaves other files alone", async () => {
      const user = userOfNewTenant(["Admin"]);
      const file = await upload(user);
      const extractId = await createExtract(user, file.id);
      const other = await upload(user, pdfFile("other.pdf"));
      const otherExtractId = await createExtract(user, other.id);
      const text = writeIngestPages(PAGES);
      const storedText = async (id: string) =>
        decrypted(await stage.pagesInCreatedEvent(id), "pages");
      expect(await storedText(extractId)).toBe(text);

      await remove[removal](user, file.id);
      await runConsumers();

      expect(await extractsOf(file.id)).toEqual([]);
      expect(await storedText(extractId)).toBe(PII_ERASED_SENTINEL);
      expect(await extractsOf(other.id)).toMatchObject([{ id: otherExtractId }]);
      expect(await storedText(otherExtractId)).toBe(text);
    });
  });

  test("loses an extract written past the helper after the removal was processed", async () => {
    const user = userOfNewTenant(["Admin"]);
    const { id } = await upload(user);
    await remove[removal](user, id);
    await stack.drainJobs();

    await createExtract(user, id);
    expect(await extractsOf(id)).toHaveLength(1);
    await runConsumers();

    expect(await extractsOf(id)).toEqual([]);
  });

  test("gets no extract through the helper, a live file gets one", async () => {
    const user = userOfNewTenant(["Admin"]);
    const { id, storageKey } = await upload(user);
    const live = await upload(user, pdfFile("live.pdf"));
    await remove[removal](user, id);

    const context = { tenantDb: stage.dbOf(user), actor: stage.systemOf(user) };
    const extract = { ...context, pages: PAGES, meta: META };
    expect(
      await writeDocumentExtractForLiveFileRef({ ...extract, fileRefId: id, storageKey }),
    ).toEqual({ kind: "skipped", reason: "file_ref_deleted" });
    expect(await extractsOf(id)).toEqual([]);

    const written = await writeDocumentExtractForLiveFileRef({
      ...extract,
      fileRefId: live.id,
      storageKey: live.storageKey,
    });
    expect(written).toMatchObject({ kind: "written" });
    expect(await extractsOf(live.id)).toHaveLength(1);
  });
});

test("deleting a file that has no extract leaves the cleanup consumer healthy", async () => {
  const user = userOfNewTenant(["Admin"]);
  const { id } = await upload(user, textFile());
  await remove.deleted(user, id);
  const [deleted] = await selectMany<StoredEvent>(stack.db, eventsTable, {
    aggregateId: id,
    type: "fileRef.deleted",
  });

  await runConsumers();

  const consumer = await cleanupConsumer();
  expect(consumer).toMatchObject({ lastError: null });
  // The cursor stands at or behind the deletion: it was processed, not just an earlier event.
  expect(BigInt(String(consumer?.["lastProcessedEventId"]))).toBeGreaterThanOrEqual(
    BigInt(deleted?.id ?? "missing"),
  );
});

describe("a restored file", () => {
  test("is requested again and gets a fresh extract", async () => {
    const user = userOfNewTenant(["Admin"]);
    const { id } = await upload(user);
    await stack.drainJobs();
    const [first] = await extractsOf(id);
    expect(first).toBeDefined();
    await remove.deleted(user, id);
    await runConsumers();
    expect(await extractsOf(id)).toEqual([]);

    expect(await restore(user, id)).toMatchObject({ isSuccess: true });
    await stack.drainJobs();

    const fresh = await extractsOf(id);
    expect(fresh).toHaveLength(1);
    expect(fresh[0]?.id).not.toBe(first?.id);
    const { requested } = await stage.ingestEvents(user);
    expect(requested).toHaveLength(2);
    expect(requested[0]).toMatchObject({ fileRefId: id, provider: "test-provider" });
    expect(requested[1]).toEqual(requested[0]);
  });

  // The cleanup consumer has a cursor of its own: it may see the deletion only when the file is
  // live again.
  test("keeps exactly one extract when no consumer ran since the deletion", async () => {
    const user = userOfNewTenant(["Admin"]);
    const { id } = await upload(user);
    await stack.drainJobs();

    await remove.deleted(user, id);
    expect(await restore(user, id)).toMatchObject({ isSuccess: true });
    await stack.drainJobs();

    expect(processed.filter((fileRefId) => fileRefId === id)).toHaveLength(2);
    expect(await extractsOf(id)).toHaveLength(1);
  });

  test("keeps the extract of a provider that was faster than the cleanup", async () => {
    const user = userOfNewTenant(["Admin"]);
    const { id } = await upload(user);
    const extractId = await createExtract(user, id);

    await remove.deleted(user, id);
    expect(await restore(user, id)).toMatchObject({ isSuccess: true });
    await runConsumers();

    expect(await extractsOf(id)).toMatchObject([{ id: extractId }]);
  });

  test("of an unsupported type is skipped a second time", async () => {
    const user = userOfNewTenant(["Admin"]);
    const { id } = await upload(user, textFile());
    await runConsumers();
    const skipped = { fileRefId: id, reason: "unsupported-mime-type" };
    expect((await stage.ingestEvents(user)).skipped).toMatchObject([skipped]);

    await remove.deleted(user, id);
    expect(await restore(user, id)).toMatchObject({ isSuccess: true });
    await runConsumers();

    expect((await stage.ingestEvents(user)).skipped).toMatchObject([skipped, skipped]);
  });

  test("cannot be one that was forgotten: it is not found and requested no second time", async () => {
    const user = userOfNewTenant(["Admin"]);
    const { id } = await upload(user);
    await stack.drainJobs();
    expect(await extractsOf(id)).toHaveLength(1);
    await remove.forgotten(user, id);
    await runConsumers();

    expect(await restore(user, id)).toMatchObject({
      isSuccess: false,
      error: { code: "not_found" },
    });
    await stack.drainJobs();

    expect((await stage.ingestEvents(user)).requested).toHaveLength(1);
    expect(await extractsOf(id)).toEqual([]);
  });

  test("may have been deleted by an agent tool, which forgets the extract as well", async () => {
    const user = userOfNewTenant(["Admin"]);
    const { id } = await upload(user);
    await stack.drainJobs();
    expect(await extractsOf(id)).toHaveLength(1);

    const manifest = buildAgentManifest(stack.registry, { locale: "en", roles: user.roles });
    const { dispatchTable } = buildToolCatalog(stack.registry, manifest, { mode: "edit" });
    const deletion = await dispatchToolCall({
      dispatcher: stack.dispatcher,
      user,
      toolName: toolNameForQn("test-agent-files:write:delete-file"),
      input: { id },
      dispatchTable,
      runId: "run-delete-file",
      toolCallId: `call-delete-file-${id}`,
    });
    expect(deletion).toMatchObject({ ok: true });
    await runConsumers();

    expect(await cleanupConsumer()).toMatchObject({ lastError: null });
    expect(await extractsOf(id)).toEqual([]);

    expect(await restore(user, id)).toMatchObject({ isSuccess: true });
    await stack.drainJobs();
    expect(await extractsOf(id)).toHaveLength(1);
  });
});
