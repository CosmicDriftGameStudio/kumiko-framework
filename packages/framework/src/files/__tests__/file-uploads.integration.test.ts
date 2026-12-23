// POST /api/files: what is stored, which content and targets are refused, and that a refused upload
// leaves no row, no bytes and no ledger entry.

import { beforeEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import {
  buildMultipartBody,
  colleagueOf,
  createBarrier,
  storedEvents,
  userOfNewTenant,
  zipWithEntries,
} from "@cosmicdrift/kumiko-testing/helpers";
import { setupTestStack } from "@cosmicdrift/kumiko-testing/stack";
import { buildServer } from "../../api/server.ts";
import { table as pgTable, uuid as pgUuid } from "../../db/dialect.ts";
import { insertOne, selectMany } from "../../db/query.ts";
import {
  createBooleanField,
  createEntity,
  createFileField,
  createImageField,
  defineFeature,
  EXT_USER_DATA,
  from,
} from "../../engine/index.ts";
import { UnprocessableError, writeFailure } from "../../errors/index.ts";
import { createFilesFeature, fileRefEntity } from "../feature.ts";
import { createInMemoryFileProvider, fileRefsTable } from "../index.ts";
import { fileUploadLedgerTable } from "../upload-ledger.ts";
import {
  DOCX_MIME,
  fileOf,
  filesStage,
  fromHex,
  jpegBytes,
  NOTHING_STORED,
  oleBytes,
  pdfFile,
  plainText,
  pngBytes,
  pngFile,
  requiredText,
} from "./files-stage.ts";

const dossierEntity = createEntity({
  name: "dossier",
  table: "upload_dossiers",
  fields: {
    title: requiredText,
    logo: createImageField({ maxSize: "2mb", accept: ["png", "jpg"] }),
    strictLogo: createImageField({ maxSize: "2mb", accept: ["jpg"] }),
    importFile: createFileField({ maxSize: "2mb", accept: ["csv"] }),
    cover: createImageField(),
    isSealed: createBooleanField({ default: false }),
  },
  lockedWhen: { field: "isSealed", eq: true },
});

const ownedEntity = createEntity({
  name: "owned",
  table: "upload_owned",
  fields: { ownerId: plainText, logo: createFileField() },
  access: { write: { Admin: from("user:id", "ownerId") } },
});

const uploadLogTable = pgTable("read_upload_log", {
  fileRefId: pgUuid("file_ref_id").primaryKey(),
  tenantId: pgUuid("tenant_id").notNull(),
});
const FAILING_FILE_NAME = "projection-explodes.pdf";
const projectionCalls: string[] = [];

const uploadFeature = defineFeature("uploads", (r) => {
  const access = {
    write: { access: { roles: ["Admin"] } },
    read: { access: { roles: ["Admin", "User"] } },
  };
  r.crud(dossierEntity, access);
  r.crud(ownedEntity, access);
  r.projection({
    name: "upload-log",
    source: "fileRef",
    table: uploadLogTable,
    apply: {
      "fileRef.created": async ({ aggregateId, tenantId, payload }, tx) => {
        projectionCalls.push(aggregateId);
        if (payload["fileName"] === FAILING_FILE_NAME) throw new Error("failed on purpose");
        await insertOne(tx, uploadLogTable, { fileRefId: aggregateId, tenantId });
      },
    },
  });
});

const lockedTenants = new Set<string>();
// The bytes are written after the upload's access check and before its row insert.
let beforeBytesLand: (() => Promise<void>) | undefined;

const files = filesStage({
  features: [uploadFeature],
  routes: {
    uploadCheck: async ({ user }) =>
      lockedTenants.has(user.tenantId)
        ? writeFailure(new UnprocessableError("tenant_locked", { i18nKey: "app:errors.locked" }))
        : null,
  },
  provider: (storage) => ({
    ...storage,
    write: async (key, data, mimeType) => {
      await beforeBytesLand?.();
      return storage.write(key, data, mimeType);
    },
  }),
});
const dossiers = files.records("uploads", "dossier");

beforeEach(() => {
  beforeBytesLand = undefined;
  projectionCalls.length = 0;
});

const logoOf = (entityId: string, fieldName = "logo") => ({
  entityType: "dossier",
  entityId,
  fieldName,
});

async function adminWithDossier(values: Record<string, unknown> = {}) {
  const admin = userOfNewTenant(["Admin"]);
  return { admin, id: await dossiers.create(admin, { title: "record", ...values }) };
}

describe("an accepted upload", () => {
  test("answer, row and event describe the file, none holds its bytes", async () => {
    const { admin, id: entityId } = await adminWithDossier();
    const bytes = pngBytes(108);
    const file = {
      ...logoOf(entityId),
      fileName: "logo.png",
      mimeType: "image/png",
      size: bytes.length,
    };

    const body = await files.uploaded(admin, pngFile("logo.png", bytes), logoOf(entityId));

    const contentSha256 = createHash("sha256").update(bytes).digest("hex");
    const { fileName, mimeType, size } = file;
    expect(body).toMatchObject({ fileName, mimeType, size, contentSha256 });
    expect(body.storageKey).toContain(`${admin.tenantId}/dossier/${entityId}/logo/`);
    expect(await files.fileRow(body.id)).toMatchObject({ ...file, contentSha256 });
    const events = await storedEvents(files.stack.db, { aggregateId: body.id });
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      type: "fileRef.created",
      version: 1,
      payload: { ...file, storageKey: body.storageKey },
    });
    expect(events[0]?.payload).not.toHaveProperty("data");
    expect(events[0]?.payload).not.toHaveProperty("binary");
    const meta = await files.request(admin, `${body.id}/meta`);
    expect(await meta.json()).toMatchObject(file);
    const download = await files.request(admin, body.id);
    expect(await download.bytes()).toEqual(bytes);
    expect(await files.stored(admin)).toEqual({
      rowIds: [body.id],
      keys: [body.storageKey],
      ledgerKeys: [],
    });
  });

  test("a deleted file is gone for its uploader", async () => {
    const admin = userOfNewTenant(["Admin"]);
    const id = await files.upload(admin, pngFile());

    const deleted = await files.request(admin, id, { method: "DELETE" });

    expect(deleted.status).toBe(200);
    expect((await deleted.json()).ok).toBe(true);
    expect(await files.statuses(id, admin)).toEqual([404]);
    expect(await files.statuses(`${id}/meta`, admin)).toEqual([404]);
  });

  test("an octet-stream XML upload is stored as application/xml", async () => {
    const xml = fileOf(
      "invoice.xml",
      "application/octet-stream",
      "<?xml version='1.0'?><Invoice/>",
    );
    const { mimeType } = await files.uploaded(userOfNewTenant(), xml);
    expect(mimeType).toBe("application/xml");
  });

  test("a concrete declared type survives the upload unchanged", async () => {
    const notes = fileOf("notes.txt", "text/plain", "<?xml version='1.0'?><a/>");
    expect((await files.uploaded(userOfNewTenant(), notes)).mimeType).toStartWith("text/plain");
  });

  test("PNG bytes named .jpg are normalized to image/png, attached or not", async () => {
    const { admin, id } = await adminWithDossier();
    for (const target of [logoOf(id), undefined]) {
      const body = await files.uploaded(admin, fileOf("x.jpg", "image/jpeg", pngBytes()), target);

      expect(body).toMatchObject({ fileName: "x.jpg", mimeType: "image/png" });
      expect(body.storageKey).toMatch(/\.png$/);
      const download = await files.request(admin, body.id);
      expect(download.status).toBe(200);
      expect(download.headers.get("Content-Type")).toBe("image/png");
    }
  });
});

// ISO media files open with a box naming their brand and the brands they are compatible with.
const AVIF = fromHex("0000001c6674797061766966000000006d696631617669666d696166");
const MP4 = fromHex("000000206674797069736f6d0000020069736f6d69736f32617663316d703431");
const HEIC = fromHex("000000186674797068656963");
const MIF1_COMPATIBLE_WITH_HEIC = fromHex("00000018667479706d696631000000006d69663168656963");

// The type is told from the bytes and the file name's extension, never from the declared type.
describe("content checks", () => {
  test.each([
    ["real.jpg", "image/jpeg", jpegBytes],
    ["real.png", "image/png", pngBytes()],
    ["real.pdf", "application/pdf", "%PDF-1.4 minimal"],
    ["real.doc", "application/msword", oleBytes],
    ["real.docx", DOCX_MIME, zipWithEntries("word/document.xml")],
    // no magic-byte signature to check
    ["data.csv", "text/csv", "name,age\nAda,36\n"],
    ["notes.txt", "text/plain", "name,age\nAda,36\n"],
    // prototype-property extensions are unknown, not a 500
    ["evil.constructor", "image/png", pngBytes()],
    ["evil.__proto__", "image/png", pngBytes()],
  ])("an unattached %s upload succeeds", async (fileName, mimeType, content) => {
    const user = userOfNewTenant();
    const id = await files.upload(user, fileOf(fileName, mimeType, content));
    expect((await files.stored(user)).rowIds).toEqual([id]);
  });

  test.each([
    ["a heic", "photo.heic", "image/heic", HEIC],
    [
      "a heic that names heic only as compatible brand",
      "photo.heic",
      "image/heic",
      MIF1_COMPATIBLE_WITH_HEIC,
    ],
    ["an avif", "photo.avif", "image/avif", AVIF],
  ])("an image field without accept takes %s", async (_name, fileName, mimeType, content) => {
    const cover = { entityType: "dossier", fieldName: "cover" };
    const admin = userOfNewTenant(["Admin"]);
    const body = await files.uploaded(admin, fileOf(fileName, mimeType, content), cover);
    expect(body.mimeType).toBe(mimeType);
  });

  // Bun's formData() derives File#type from the file name, so .csv never arrives as vnd.ms-excel
  // here (file-validation.test.ts covers that alias).
  test.each([
    ["PDF bytes as .jpg", "logo", "x.jpg", "image/jpeg", "%PDF-1.4 minimal", "content_mismatch"],
    ["PNG as .jpg", "strictLogo", "x.jpg", "image/jpeg", pngBytes(), "content_mismatch"],
    ["a PDF", "logo", "doc.pdf", "application/pdf", "fake-pdf-content", "invalid_file_type"],
    ["an .xls", "importFile", "old.xls", "application/vnd.ms-excel", oleBytes, "invalid_file_type"],
    ["an svg", "cover", "logo.svg", "image/svg+xml", "<svg/>", "invalid_file_type"],
    ["an mp4 as .heic", "cover", "clip.heic", "image/heic", MP4, "content_mismatch"],
  ])("refuses %s for the field %s", async (_name, fieldName, fileName, mimeType, content, code) => {
    const { admin, id } = await adminWithDossier();

    const response = await files.post(
      admin,
      fileOf(fileName, mimeType, content),
      logoOf(id, fieldName),
    );

    expect(response.status).toBe(400);
    expect((await response.json()).error).toContain(code);
    expect(await files.stored(admin)).toEqual(NOTHING_STORED);
  });

  // Bun's parser drops a zero-byte part, hence one byte for "too short".
  test.each([
    ["text as .doc", fileOf("fake.doc", "application/msword", "plain text, no Word document")],
    ["a too-short .png", pngFile("empty.png", new Uint8Array([0x00]))],
  ])("refuses %s without any field", async (_name, file) => {
    const user = userOfNewTenant();

    const response = await files.post(user, file);

    expect(response.status).toBe(400);
    expect((await response.json()).error).toContain("content_mismatch");
    expect(await files.stored(user)).toEqual(NOTHING_STORED);
  });
});

describe("refused requests", () => {
  test("without a file part: 400 missing_file", async () => {
    const response = await files.post(userOfNewTenant(), undefined, { notafile: "just text" });
    expect(response.status).toBe(400);
    expect((await response.json()).error).toContain("missing_file");
  });

  test("without a session: 401", async () => {
    expect((await files.post(undefined, pngFile())).status).toBe(401);
  });

  // Deleting a user's data resolves entityType and fieldName against the registry, so a target
  // nobody can resolve must not get in.
  test.each([
    [{ entityType: "../../tenantB", fieldName: "logo" }, "invalid_entityType"],
    [{ entityType: "dossier", fieldName: "../../escape" }, "invalid_fieldName"],
    [{ entityType: "no-such-entity", fieldName: "logo" }, "unresolvable_field"],
    [{ entityType: "dossier", fieldName: "no-such-field" }, "unresolvable_field"],
    [{ entityType: "dossier", fieldName: "title" }, "unresolvable_field"],
    // not silently treated as unattached
    [{ entityType: "dossier" }, "unresolvable_field"],
  ])("the target %j: 400 %s", async (target, code) => {
    const { admin, id: entityId } = await adminWithDossier();

    const response = await files.post(admin, pngFile(), { entityId, ...target });

    expect(response.status).toBe(400);
    expect((await response.json()).error).toContain(code);
    expect(await files.stored(admin)).toEqual(NOTHING_STORED);
  });

  test("an entityId without an entityType: 400", async () => {
    const admin = userOfNewTenant(["Admin"]);
    const response = await files.post(admin, pngFile(), { entityId: crypto.randomUUID() });
    expect(response.status).toBe(400);
    expect(await files.stored(admin)).toEqual(NOTHING_STORED);
  });
});

// Attaching a file to a stored record needs the same rights as saving that record: update handler
// access, row and field write rules, and no lock.
describe("an upload onto a stored record", () => {
  test("a user who may update the record attaches a file", async () => {
    const { admin, id } = await adminWithDossier();
    await files.upload(admin, pngFile(), logoOf(id));
    expect((await files.stored(admin)).keys).toHaveLength(1);
  });

  test("an upload for the field without a record waits for the save", async () => {
    const admin = userOfNewTenant(["Admin"]);
    const target = { entityType: "dossier", fieldName: "logo" };
    await files.upload(admin, pngFile(), target);
    expect((await files.stored(admin)).keys).toHaveLength(1);
  });

  test("another tenant's record and a missing one answer identically with 404", async () => {
    const { id } = await adminWithDossier();
    const stranger = userOfNewTenant(["Admin"]);

    const foreign = await files.post(stranger, pngFile(), logoOf(id));
    const missing = await files.post(stranger, pngFile(), logoOf(crypto.randomUUID()));

    expect([foreign.status, missing.status]).toEqual([404, 404]);
    expect(await foreign.json()).toEqual(await missing.json());
    expect(await files.stored(stranger)).toEqual(NOTHING_STORED);
  });

  test("a role that may read but not update the record: 403", async () => {
    const { admin, id } = await adminWithDossier();
    const response = await files.post(colleagueOf(admin, ["User"]), pngFile(), logoOf(id));
    expect(response.status).toBe(403);
    expect(await files.stored(admin)).toEqual(NOTHING_STORED);
  });

  test("a write rule of the entity that denies the user: 403, its owner attaches", async () => {
    const owner = userOfNewTenant(["Admin"]);
    const entityId = await files.records("uploads", "owned").create(owner, { ownerId: owner.id });
    const target = { entityType: "owned", entityId, fieldName: "logo" };

    const response = await files.post(colleagueOf(owner, ["Admin"]), pngFile(), target);

    expect(response.status).toBe(403);
    expect(await files.stored(owner)).toEqual(NOTHING_STORED);
    await files.upload(owner, pngFile(), target);
  });

  test("a locked record: 409 record_locked", async () => {
    const { admin, id } = await adminWithDossier({ isSealed: true });
    const response = await files.post(admin, pngFile(), logoOf(id));
    expect(response.status).toBe(409);
    expect(await response.text()).toContain("record_locked");
    expect(await files.stored(admin)).toEqual(NOTHING_STORED);
  });

  test("a record locked while the bytes upload: 409 record_locked", async () => {
    const { admin, id } = await adminWithDossier();
    const uploadReachedBytes = createBarrier({ expected: 2 });
    const recordLocked = createBarrier({ expected: 2 });
    beforeBytesLand = async () => {
      await uploadReachedBytes.arrive();
      await recordLocked.arrive();
    };

    const racing = files.post(admin, pngFile(), logoOf(id));
    await uploadReachedBytes.arrive();
    await dossiers.update(admin, id, { isSealed: true });
    await recordLocked.arrive();
    const response = await racing;

    expect(response.status).toBe(409);
    expect(await response.text()).toContain("record_locked");
    expect(await files.stored(admin)).toEqual(NOTHING_STORED);
  });
});

test("uploadCheck refuses only the locked tenant, with its own text", async () => {
  const locked = userOfNewTenant();
  lockedTenants.add(locked.tenantId);

  const refused = await files.post(locked, pdfFile());

  expect(refused.status).toBe(422);
  expect(await refused.json()).toEqual({ error: "unprocessable", i18nKey: "app:errors.locked" });
  expect(await files.stored(locked)).toEqual(NOTHING_STORED);
  await files.upload(userOfNewTenant(), pdfFile());
  lockedTenants.delete(locked.tenantId);
  await files.upload(locked, pdfFile());
});

// Projections on the file entity run in the upload's transaction.
describe("a custom projection on fileRef.created", () => {
  test("runs exactly once for the uploaded file", async () => {
    const id = await files.upload(userOfNewTenant(), pdfFile());
    expect(projectionCalls).toEqual([id]);
    const logged = await selectMany(files.stack.db, uploadLogTable, { fileRefId: id });
    expect(logged).toHaveLength(1);
  });

  test("that throws rolls the upload back: 500 and nothing is left", async () => {
    const user = userOfNewTenant();
    expect((await files.post(user, pdfFile(FAILING_FILE_NAME))).status).toBe(500);
    expect(projectionCalls).toHaveLength(1);
    expect(await files.stored(user)).toEqual(NOTHING_STORED);
  });
});

test("a plain provider resolver: the ledger row lives until the bytes are in", async () => {
  const user = userOfNewTenant();
  const { db, registry } = files.stack;
  const storage = createInMemoryFileProvider();
  const ledgerKeys = async () =>
    (
      await selectMany<{ storageKey: string }>(db, fileUploadLedgerTable, {
        tenantId: user.tenantId,
      })
    ).map(({ storageKey }) => storageKey);
  const ledgerKeysSeenAtWrite: string[][] = [];
  const provider = {
    ...storage,
    write: async (...args: Parameters<typeof storage.write>) => {
      ledgerKeysSeenAtWrite.push(await ledgerKeys());
      await storage.write(...args);
    },
  };
  // The stack wraps its provider with the ledger; a server built by hand does not.
  const server = buildServer({
    registry,
    context: { db, _fileProviderResolver: () => Promise.resolve(provider) },
    jwtSecret: "files-test-secret-at-least-32-characters!!",
  });
  const formData = new FormData();
  formData.append("file", pngFile());
  const { body, contentType } = await buildMultipartBody(formData);

  const response = await server.app.request("/api/files", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${await server.jwt.sign(user)}`,
      "Content-Type": contentType,
    },
    body,
  });

  expect(response.status).toBe(201);
  expect(storage.keys()).toHaveLength(1);
  expect(ledgerKeysSeenAtWrite).toEqual([[...storage.keys()]]);
  expect(await ledgerKeys()).toEqual([]);
});

// The limit before parsing is maxUploadSize plus a fixed multipart margin of 64 KiB.
describe("body-size limit", () => {
  const limited = filesStage({ routes: { maxUploadSize: "1kb" } });
  const tooLarge = pngFile("big.png", pngBytes(200 * 1024));

  async function expectTooLarge(response: Response): Promise<void> {
    expect(response.status).toBe(413);
    expect((await response.json()).error).toContain("request_too_large");
    expect(limited.storage.keys()).toEqual([]);
  }

  test("a Content-Length above the limit is refused", async () => {
    await expectTooLarge(await limited.post(userOfNewTenant(), tooLarge));
  });

  test("a chunked body above the limit is refused while streaming", async () => {
    const formData = new FormData();
    formData.append("file", tooLarge);
    const multipart = await buildMultipartBody(formData);
    const bytes = await new Response(multipart.body).bytes();
    // A stream has no known length, so the limit has to count instead of reading Content-Length.
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        const chunkSize = 8 * 1024;
        for (let offset = 0; offset < bytes.length; offset += chunkSize) {
          controller.enqueue(bytes.subarray(offset, offset + chunkSize));
        }
        controller.close();
      },
    });
    const request = new Request("http://localhost/api/files", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${await limited.stack.jwt.sign(userOfNewTenant())}`,
        "Content-Type": multipart.contentType,
      },
      body,
      duplex: "half",
    } as RequestInit);
    expect(request.headers.get("content-length")).toBeNull();
    await expectTooLarge(await limited.stack.app.request(request));
  });

  test("an upload within the limit succeeds", async () => {
    const user = userOfNewTenant();
    await limited.upload(user, pngFile("small.png", pngBytes(128)));
    expect((await limited.stored(user)).keys).toHaveLength(1);
  });
});

describe("the fileRef entity", () => {
  test("names the table it is stored in, and its file name is personal data", () => {
    expect(fileRefEntity).toMatchObject({
      table: "file_refs",
      fields: { fileName: { pii: true } },
    });
  });

  // Reading or erasing a user's data goes through the entity, so each field needs a column.
  test("every field of the entity is a column of the table", () => {
    const columns = Object.keys(Reflect.get(fileRefsTable, Symbol.for("kumiko:schema:Columns")));
    const critical = ["storageKey", "fileName", "mimeType", "size"];
    expect(columns).toEqual(expect.arrayContaining(critical));
    expect(columns).toEqual(expect.arrayContaining(Object.keys(fileRefEntity.fields)));
  });

  // Whether the entity exists is not the boot's business: an extension may name any app's entity.
  test.each([
    ["the file entity", "fileRef", [createFilesFeature()]],
    ["an entity nobody registers", "ghostEntity", []],
  ])("a feature that extends %s boots", async (_name, entity, features) => {
    const consumer = defineFeature("consumer", (r) => {
      r.applyExtension({
        name: EXT_USER_DATA,
        entity,
        export: async () => null,
        delete: async () => undefined,
      });
    });
    const stack = await setupTestStack({ features: [...features, consumer] });
    try {
      expect(stack.registry.getExtensionUsages(EXT_USER_DATA)).toContainEqual(
        expect.objectContaining({ entityName: entity }),
      );
    } finally {
      await stack.cleanup();
    }
  });
});
