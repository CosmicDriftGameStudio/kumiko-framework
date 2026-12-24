// Files a handler or a job creates itself, from bytes or from a stream: checked like an upload over
// HTTP, served by the same route, and nothing stays behind when a step fails.

import { beforeEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { storedEvents, userOfNewTenant } from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { entityEventName } from "../../db/index.ts";
import {
  createEmbeddedListField,
  createEntity,
  createFileField,
  defineFeature,
  defineWriteHandler,
  type SessionUser,
  type WriteResult,
} from "../../engine/index.ts";
import {
  createFileRefFromBytes,
  createFileRefFromStream,
  createFileRefFromUploadedBytes,
  uploadFileBytesBeforeTransaction,
} from "../create-file-ref-from-bytes.ts";
import { tenantKeyCategoryPrefix } from "../storage-keys.ts";
import {
  DOCX_MIME,
  filesStage,
  NOTHING_STORED,
  PDF_TEXT,
  paddedBytes,
  paddedPdf,
  pngBytes,
  textBytes,
} from "./files-stage.ts";

const KB = 1024;
const MB = 1024 * KB;
const PDF_BYTES = textBytes(PDF_TEXT);
const ZIP_LEAD = Uint8Array.of(0x50, 0x4b, 0x03, 0x04);
const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

const reportEntity = createEntity({
  name: "report",
  table: "file_ref_from_bytes_reports",
  fields: {
    scan: createFileField({ maxSize: "1kb", accept: ["png"] }),
    // bmp has no signature, so only the check of the declared type can catch mismatching bytes.
    rawScan: createFileField({ accept: ["bmp"] }),
    checks: createEmbeddedListField(
      { photos: { type: "images", accept: ["png"] } },
      { personal: false, reason: "is_business_data" },
    ),
  },
});

const generatedFile = z.object({
  fileName: z.string(),
  mimeType: z.string(),
  /** First bytes of the content; `size` pads it with zeros. */
  lead: z.array(z.number()),
  size: z.number().optional(),
  maxSize: z.number().optional(),
  keyCategory: z.string().optional(),
  attachTo: z
    .object({
      entityType: z.string(),
      fieldName: z.string(),
      subField: z.string().optional(),
      entityId: z.string().optional(),
    })
    .optional(),
});
const generatedStream = generatedFile.extend({
  size: z.number(),
  chunkSize: z.number(),
  failAfterFirstChunk: z.boolean().default(false),
});

let streamCancelled = false;
let storageRefusesStreams = false;
let beforeTransaction: { storageKey: string; release: () => unknown } | undefined;
beforeEach(() => {
  streamCancelled = false;
  storageRefusesStreams = false;
  beforeTransaction = undefined;
});

function streamOf(content: Uint8Array, chunkSize: number, failAfterFirstChunk: boolean) {
  let produced = 0;
  return new ReadableStream<Uint8Array>({
    cancel() {
      streamCancelled = true;
    },
    pull(controller) {
      if (failAfterFirstChunk && produced > 0) {
        controller.error(new Error("upstream answered 403"));
        return;
      }
      if (produced >= content.byteLength) {
        controller.close();
        return;
      }
      const chunk = content.slice(produced, produced + chunkSize);
      produced += chunk.byteLength;
      controller.enqueue(chunk);
    },
  });
}

const pdfReport = { fileName: "report.pdf", mimeType: "application/pdf" };

const generatorFeature = defineFeature("generator", (r) => {
  const access = { openToAll: { reason: "test fixture: every signed-in user may store bytes" } };
  r.entity(reportEntity);
  r.writeHandler({
    name: "store",
    schema: generatedFile,
    access,
    handler: ({ payload: { lead, size = lead.length, ...input } }, ctx) =>
      createFileRefFromBytes(ctx, { ...input, data: paddedBytes(lead, size) }),
  });
  r.writeHandler({
    name: "store-stream",
    schema: generatedStream,
    access,
    handler: ({ payload: { lead, size, chunkSize, failAfterFirstChunk, ...input } }, ctx) => {
      const stream = streamOf(paddedBytes(lead, size), chunkSize, failAfterFirstChunk);
      return createFileRefFromStream(ctx, { ...input, stream });
    },
  });
  r.writeHandler({
    name: "store-uploaded",
    schema: z.object({
      storageKey: z.string(),
      fileName: z.string(),
      mimeType: z.string(),
      size: z.number(),
      contentSha256: z.string(),
    }),
    access,
    handler: ({ payload }, ctx) => createFileRefFromUploadedBytes(ctx, payload),
  });
  r.writeHandler(
    defineWriteHandler({
      name: "store-two-phase",
      schema: z.object({ writeRow: z.boolean() }),
      access,
      beforeTransaction: async (_event, ctx) => {
        const uploaded = await uploadFileBytesBeforeTransaction(ctx, {
          ...pdfReport,
          data: PDF_BYTES,
        });
        if (uploaded.isSuccess && uploaded.release) {
          const { storageKey } = uploaded.data;
          beforeTransaction = { storageKey, release: uploaded.release };
        }
        return uploaded;
      },
      handler: async ({ payload, prepared }, ctx): Promise<WriteResult> =>
        payload.writeRow
          ? createFileRefFromUploadedBytes(ctx, prepared)
          : { isSuccess: true, data: {} },
    }),
  );
  r.job({
    name: "store-from-job",
    trigger: { manual: true },
    retries: 0,
    handler: async (_payload, ctx) => {
      const context = { ...ctx, user: ctx.systemUser };
      const stored = await createFileRefFromBytes(context, { ...pdfReport, data: PDF_BYTES });
      if (!stored.isSuccess) throw new Error(stored.error.message);
    },
  });
});

const files = filesStage({
  features: [generatorFeature],
  jobs: { consumerLane: "worker" },
  provider: (storage) => ({
    ...storage,
    writeStream: async (...write: Parameters<typeof storage.writeStream>) => {
      if (storageRefusesStreams) throw new Error("storage down");
      return storage.writeStream(...write);
    },
  }),
});

const STORE = "generator:write:store";
const STORE_STREAM = "generator:write:store-stream";
const STORE_UPLOADED = "generator:write:store-uploaded";
const STORE_TWO_PHASE = "generator:write:store-two-phase";

type Stored = { id: string; mimeType: string; size: number; storageKey: string };

const store = (user: SessionUser, file: z.input<typeof generatedFile>) =>
  files.stack.http.writeOk<Stored>(STORE, file, user);
const storeStream = (user: SessionUser, file: z.input<typeof generatedStream>) =>
  files.stack.http.writeOk<Stored & { contentSha256: string }>(STORE_STREAM, file, user);

async function served(user: SessionUser, id: string) {
  const response = await files.request(user, id);
  return {
    status: response.status,
    type: response.headers.get("Content-Type"),
    bytes: new Uint8Array(await response.arrayBuffer()),
  };
}

/** Runs a write that must be refused with 422 and must leave nothing in a tenant of its own. */
async function refusal(type: string, payload: Record<string, unknown>): Promise<string> {
  const user = userOfNewTenant();
  const refused = await files.stack.http.writeErr(type, payload, user);
  expect(refused.httpStatus).toBe(422);
  expect(await files.stored(user)).toEqual(NOTHING_STORED);
  return JSON.stringify(refused.details);
}

const png = { fileName: "scan.png", mimeType: "image/png", lead: [...pngBytes()] };
const pdf = { ...pdfReport, lead: [...PDF_BYTES] };
const pdfAsBmp = { ...pdf, fileName: "scan.bmp", mimeType: "image/png" };
const scanField = { entityType: "report", fieldName: "scan" };
const rawScanField = { entityType: "report", fieldName: "rawScan" };
const checksField = { entityType: "report", fieldName: "checks" };

describe("createFileRefFromBytes", () => {
  test.each([
    ["PNG", png, "image/png", pngBytes()],
    ["PDF", pdf, "application/pdf", PDF_BYTES],
  ])("%s is served as it was stored, only in its own tenant", async (_name, file, type, bytes) => {
    const user = userOfNewTenant();
    const { id, size, storageKey } = await store(user, file);

    expect(size).toBe(bytes.byteLength);
    expect(storageKey).toStartWith(`${user.tenantId}/`);
    expect(await served(user, id)).toEqual({ status: 200, type, bytes });
    expect(await files.statuses(id, userOfNewTenant())).toEqual([404]);
  });

  test("the event names the storage key and does not carry the bytes", async () => {
    const user = userOfNewTenant();
    const { id, storageKey } = await store(user, pdf);

    const events = await storedEvents(files.stack.db, { aggregateId: id });
    expect(events).toMatchObject([
      { type: entityEventName("fileRef", "created"), payload: { storageKey } },
    ]);
    expect(events[0]?.payload).not.toHaveProperty("bytes");
    expect(await files.stored(user)).toEqual({ rowIds: [id], keys: [storageKey], ledgerKeys: [] });
  });

  test("a file for a sub-field belongs to the embedded field", async () => {
    const attachTo = { ...checksField, subField: "photos" };
    const { id } = await store(userOfNewTenant(), { ...png, attachTo });
    expect(await files.fileRow(id)).toMatchObject({ fieldName: "checks" });
  });

  test("only a keyCategory puts a key under the category prefix, not an entity", async () => {
    const user = userOfNewTenant();
    const reportPrefix = tenantKeyCategoryPrefix(user.tenantId, "report");

    const exported = await store(user, { ...png, keyCategory: "media-export" });
    const plain = await store(user, { ...png, attachTo: scanField });
    const categorized = await store(user, { ...png, keyCategory: "report" });

    expect(exported.storageKey).toStartWith(tenantKeyCategoryPrefix(user.tenantId, "media-export"));
    expect(plain.storageKey).toStartWith(`${user.tenantId}/report/`);
    const { keys } = await files.stored(user);
    expect(keys).toHaveLength(3);
    expect(keys.filter((key) => key.startsWith(reportPrefix))).toEqual([categorized.storageKey]);
  });

  test.each([
    [
      "an unknown sub-field",
      { ...png, attachTo: { ...checksField, subField: "nope" } },
      "unresolvable_field",
    ],
    ["a type the field refuses", { ...pdf, attachTo: scanField }, "invalid_file_type"],
    ["more than the field's maxSize", { ...png, size: 2 * KB, attachTo: scanField }, "too_large"],
    ["PDF bytes as image/png", { ...pdfAsBmp, attachTo: rawScanField }, "content_mismatch"],
    [
      "a path in an identifier",
      { ...png, attachTo: { ...scanField, entityId: "../other-tenant" } },
      "invalid_entityId",
    ],
    [
      "an unknown field",
      { ...png, attachTo: { entityType: "report", fieldName: "doesNotExist" } },
      "unresolvable_field",
    ],
    ["an invalid keyCategory", { ...png, keyCategory: "Bad/Cat" }, "invalid_keyCategory"],
    ["more than the default limit", { ...pdf, size: 11 * MB }, "file_too_large"],
    ["more than its own limit", { ...pdf, size: 26 * MB, maxSize: 25 * MB }, "file_too_large"],
  ])("%s is refused and leaves nothing behind", async (_name, file, reason) => {
    expect(await refusal(STORE, file)).toContain(reason);
  });

  test("maxSize replaces the default limit of 10 MB", async () => {
    const stored = await store(userOfNewTenant(), { ...pdf, size: 11 * MB, maxSize: 25 * MB });
    expect(stored.size).toBe(11 * MB);
  });

  test.each([
    ["HTML declared as image/png", "scan", "image/png", "<html><script>alert(1)</script></html>"],
    ["text declared as PDF", "notes.txt", "application/pdf", "just some notes"],
  ])("%s is stored and served as unknown bytes", async (_name, fileName, mimeType, text) => {
    const user = userOfNewTenant();
    const stored = await store(user, { fileName, mimeType, lead: [...textBytes(text)] });

    expect(stored.mimeType).toBe("application/octet-stream");
    const response = await served(user, stored.id);
    expect(response).toMatchObject({ status: 200, type: "application/octet-stream" });
  });

  test("the key of unknown bytes ends in .bin, that of a PDF declared as PNG in .pdf", async () => {
    const user = userOfNewTenant();
    const html = { fileName: "scan", mimeType: "image/png", lead: [...textBytes("<html></html>")] };

    expect((await store(user, html)).storageKey).toEndWith(".bin");
    const storedPdf = await store(user, { ...pdf, mimeType: "image/png" });
    expect(storedPdf.mimeType).toBe("application/pdf");
    expect(storedPdf.storageKey).toEndWith(".pdf");
  });

  test("a job stores into the tenant it runs for", async () => {
    const user = userOfNewTenant();
    const { tenantId } = user;
    await files.stack.jobRunner?.dispatch("generator:job:store-from-job", { tenantId });
    await files.stack.drainJobs();

    const { rowIds } = await files.stored(user);
    expect(rowIds).toHaveLength(1);
    const [id = ""] = rowIds;
    expect(await served(user, id)).toMatchObject({ status: 200, type: "application/pdf" });
    expect(await files.statuses(id, userOfNewTenant())).toEqual([404]);
  });
});

describe("createFileRefFromStream", () => {
  const clip = {
    fileName: "clip.mp4",
    mimeType: "video/mp4",
    lead: [...PDF_BYTES],
    size: 300 * KB,
    chunkSize: 64 * KB,
    maxSize: 2 * MB,
  };
  const zip = { fileName: "archive.zip", mimeType: "application/zip", lead: [...ZIP_LEAD] };
  const docx = { ...zip, fileName: "letter.docx", mimeType: DOCX_MIME };

  test.each([
    ["many chunks", 3 * MB + 17, 256 * KB],
    ["less than the checked head", PDF_BYTES.byteLength, 4],
  ])("%s become one file with size, hash and content", async (_name, size, chunkSize) => {
    const user = userOfNewTenant();
    const bytes = paddedPdf(size);
    const stored = await storeStream(user, { ...pdf, size, chunkSize, maxSize: 25 * MB });

    const mimeType = "application/pdf";
    expect(stored).toMatchObject({ size, mimeType, contentSha256: sha256(bytes) });
    expect(await served(user, stored.id)).toEqual({ status: 200, type: mimeType, bytes });
  });

  test.each([
    ["a zip archive", { ...zip, size: MB, chunkSize: 128 * KB, maxSize: 2 * MB }],
    ["a video", clip],
  ])("%s longer than the checked head passes", async (_name, file) => {
    const user = userOfNewTenant();
    const { id, size, mimeType } = await storeStream(user, file);
    expect({ size, mimeType }).toEqual({ size: file.size, mimeType: file.mimeType });
    expect((await served(user, id)).bytes.byteLength).toBe(file.size);
  });

  test.each([
    [
      "bytes that contradict the declared type",
      { ...pdfAsBmp, size: KB, chunkSize: 100, attachTo: rawScanField },
      "content_mismatch",
    ],
    [
      "one chunk beyond maxSize",
      { ...pdf, size: 4 * MB, chunkSize: 4 * MB, maxSize: MB },
      "file_too_large",
    ],
    [
      "too many bytes, noticed while writing,",
      { ...pdf, size: 5 * MB, chunkSize: 512 * KB, maxSize: MB },
      "file_too_large",
    ],
    // A docx is told from other zips by its entries, which a stream only shows in its head.
    [
      "a docx beyond the head",
      { ...docx, size: 200 * KB, chunkSize: 32 * KB },
      "stream_unverifiable",
    ],
    [
      "a docx beyond the head in one chunk",
      { ...docx, size: 100 * KB, chunkSize: 100 * KB },
      "stream_unverifiable",
    ],
    ["a small zip as docx", { ...docx, size: KB, chunkSize: 512 }, "without word/ entries"],
    [
      "a small zip as docx in one chunk",
      { ...docx, size: 40 * KB, chunkSize: 40 * KB },
      "without word/ entries",
    ],
  ])("%s is refused and leaves nothing behind", async (_name, file, reason) => {
    expect(await refusal(STORE_STREAM, file)).toContain(reason);
  });

  test("a storage that fails before reading cancels the source, nothing stays behind", async () => {
    const user = userOfNewTenant();
    storageRefusesStreams = true;
    const file = { ...pdf, size: 200 * KB, chunkSize: 32 * KB };

    expect((await files.stack.http.write(STORE_STREAM, file, user)).status).toBe(500);

    expect(streamCancelled).toBe(true);
    expect(await files.stored(user)).toEqual(NOTHING_STORED);
  });

  test("a source that fails after its first chunk leaves nothing behind", async () => {
    const user = userOfNewTenant();
    const file = { ...clip, failAfterFirstChunk: true };
    expect((await files.stack.http.write(STORE_STREAM, file, user)).status).toBe(500);
    expect(await files.stored(user)).toEqual(NOTHING_STORED);
  });
});

describe("bytes uploaded before the transaction", () => {
  test("are served once the transaction has written the row", async () => {
    const user = userOfNewTenant();
    const { id } = await files.stack.http.writeOk<Stored>(
      STORE_TWO_PHASE,
      { writeRow: true },
      user,
    );
    expect(await served(user, id)).toMatchObject({ status: 200, bytes: PDF_BYTES });
  });

  test("release deletes them only when no row was committed", async () => {
    const keysAroundRelease = async (writeRow: boolean) => {
      const user = userOfNewTenant();
      await files.stack.http.writeOk(STORE_TWO_PHASE, { writeRow }, user);
      if (!beforeTransaction) throw new Error("nothing was uploaded before the transaction");
      const { storageKey, release } = beforeTransaction;
      expect((await files.stored(user)).keys).toEqual([storageKey]);
      await release();
      return { storageKey, afterwards: (await files.stored(user)).keys };
    };

    const committed = await keysAroundRelease(true);
    expect(committed.afterwards).toEqual([committed.storageKey]);
    expect((await keysAroundRelease(false)).afterwards).toEqual([]);
  });

  test("a storage key outside the caller's tenant is refused without a row", async () => {
    const user = userOfNewTenant();
    const foreign = userOfNewTenant().tenantId;
    const refused = async (storageKey: string) => {
      const uploaded = { ...pdfReport, storageKey, size: 1, contentSha256: sha256(PDF_BYTES) };
      const error = await files.stack.http.writeErr(STORE_UPLOADED, uploaded, user);
      expect(error.httpStatus).toBe(500);
      expect(await files.stored(user)).toEqual(NOTHING_STORED);
      return error;
    };

    const foreignKey = await refused(`${foreign}/unattached/none/file/stolen.pdf`);
    expect(foreignKey.message).toContain("outside the caller's tenant prefix");
    const traversal = await refused(`${user.tenantId}/unattached/../${foreign}/file/stolen.pdf`);
    expect(traversal.message).toContain("unsafe storageKey");
    expect(JSON.stringify(traversal.details)).toContain("path-traversal segment");
  });
});
