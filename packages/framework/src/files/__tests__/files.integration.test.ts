import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  buildMultipartBody,
  expectErrorIncludes,
  patchFileInstanceofForBunTest,
  resetPiiSubjectKmsForTests,
  zipWithEntries,
} from "@cosmicdrift/kumiko-testing/helpers";
import {
  createRequestHelper,
  createTestDb,
  createTestRedis,
  type TestDb,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import type { Hono } from "hono";
import type { JwtHelper } from "../../api/jwt.ts";
import { buildServer } from "../../api/server.ts";
import { configurePiiSubjectKms, InMemoryKmsAdapter } from "../../crypto/index.ts";
import { selectMany } from "../../db/query.ts";
import {
  createEntity,
  createFileField,
  createImageField,
  createRegistry,
  createTextField,
  defineEntityCreateHandler,
  defineEntityDetailHandler,
  defineEntityUpdateHandler,
  defineFeature,
  type SessionUser,
} from "../../engine/index.ts";
import { loadAggregate } from "../../event-store/index.ts";
import { createTestUser, TestUsers } from "../../seeding/seed-users.ts";
import { createFilesFeature } from "../feature.ts";
import { fileRefsTable } from "../file-ref-table.ts";
import type { FileRoutesOptions } from "../file-routes.ts";
import { resolveUploadMimeType, validateFile, validateFileContent } from "../file-validation.ts";
import { createInMemoryFileProvider, type InMemoryFileProvider } from "../in-memory-provider.ts";
import { createLocalProvider } from "../local-provider.ts";
import { sniffMimeType } from "../mime-sniffing.ts";
import type { FileStorageProvider, SignedUrlOptions } from "../types.ts";
import { parseMaxSize } from "../types.ts";
import { fileUploadLedgerTable } from "../upload-ledger.ts";

// Valid v4 format so PG accepts the query; the row just isn't there.
const NONEXISTENT_UUID = "00000000-0000-4000-8000-999999999999";
const JWT_SECRET = "files-test-secret-at-least-32-characters!!";
const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const bytesOf = (signature: readonly number[], padding: number) =>
  new Uint8Array([...signature, ...Array(padding).fill(0)]);
const png = (padding: number) => bytesOf(PNG_SIGNATURE, padding);
const text = (value: string) => new TextEncoder().encode(value);
const jpegBytes = bytesOf([0xff, 0xd8, 0xff, 0xe0], 20);
const pdfBytes = text("%PDF-1.4 minimal");
const docBytes = bytesOf([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1], 20);
const docxBytes = zipWithEntries("word/document.xml");

let testDb: TestDb;
let main: Server;
let storagePath: string;
let mainRecordId = "";

const adminUser = TestUsers.admin;
const otherTenantUser = createTestUser({ id: 2, tenantId: "00000000-0000-4000-8000-000000000002" });

// A tenant feature with a logo field
const testTenantEntity = createEntity({
  name: "tenant",
  table: "test_tenants",
  fields: {
    name: createTextField({ personal: false, reason: "test_fixture", required: true }),
    logo: createImageField({ maxSize: "2mb", accept: ["png", "jpg"] }),
    strictLogo: createImageField({ maxSize: "2mb", accept: ["jpg"] }),
    importFile: createFileField({ maxSize: "2mb", accept: ["csv"] }),
  },
});

// Attaching a file to a record needs the rights to read and update that record, so the
// feature carries the generic handlers. RECORD_EDITOR_ROLE is a role no other test user has,
// which keeps "who may read the attached file" decided by the file guard, not by this role.
const RECORD_EDITOR_ROLE = "RecordEditor";

function tenantFeatureFor(roles: readonly string[]) {
  const access = { access: { roles } };
  return defineFeature("tenant", (r) => {
    r.entity(testTenantEntity);
    r.writeHandler(defineEntityCreateHandler("tenant", testTenantEntity, access));
    r.writeHandler(defineEntityUpdateHandler("tenant", testTenantEntity, access));
    r.queryHandler(defineEntityDetailHandler("tenant", testTenantEntity, access));
  });
}

const tenantFeature = tenantFeatureFor(["Admin", RECORD_EDITOR_ROLE]);
const editorOnlyTenantFeature = tenantFeatureFor([RECORD_EDITOR_ROLE]);
const recordEditor = createTestUser({
  id: 7,
  tenantId: adminUser.tenantId,
  roles: [RECORD_EDITOR_ROLE],
});

// A user of adminUser's tenant; without a role argument it may edit records.
const memberUser = (suffix: string, role = RECORD_EDITOR_ROLE): SessionUser => ({
  id: `11111111-0000-4000-8000-0000000000${suffix}`,
  tenantId: adminUser.tenantId,
  roles: [role],
});

// --- Helpers ---

type Server = { readonly app: Hono; readonly jwt: JwtHelper };

function serve(
  provider: FileStorageProvider,
  {
    db = testDb.db,
    features = [tenantFeature],
    ...extraContext
  }: {
    db?: TestDb["db"];
    features?: Parameters<typeof createRegistry>[0];
    redis?: Awaited<ReturnType<typeof createTestRedis>>["redis"];
  } = {},
) {
  return buildServer({
    registry: createRegistry(features),
    context: { db, ...extraContext, _fileProviderResolver: () => Promise.resolve(provider) },
    jwtSecret: JWT_SECRET,
  });
}

// Own database per call, so a test may register its own features and provider.
async function withIsolatedServer(
  features: Parameters<typeof createRegistry>[0],
  provider: FileStorageProvider,
  body: (server: Server, db: TestDb["db"]) => Promise<void>,
): Promise<void> {
  const isolatedDb = await createTestDb();
  try {
    await unsafePushTables(isolatedDb.db, { fileRefsTable, fileUploadLedgerTable });
    await unsafeCreateEntityTable(isolatedDb.db, testTenantEntity);
    await body(serve(provider, { db: isolatedDb.db, features }), isolatedDb.db);
  } finally {
    await isolatedDb.cleanup();
  }
}

async function createTenantRecord(server: Server, creator: SessionUser): Promise<string> {
  const created = await createRequestHelper(server.app, server.jwt).writeOk<{ id: string }>(
    "tenant:write:tenant:create",
    { name: "record" },
    creator,
  );
  return created.id;
}

const logoOf = (entityId: string, fieldName = "logo") => ({
  entityType: "tenant",
  entityId,
  fieldName,
});

async function call(
  server: Server,
  user: SessionUser,
  path: string,
  init: { method?: string; headers?: Record<string, string>; body?: BodyInit } = {},
): Promise<Response> {
  const token = await server.jwt.sign(user);
  return server.app.request(path, {
    ...init,
    headers: { ...init.headers, Authorization: `Bearer ${token}` },
  });
}

async function uploadTo(
  server: Server,
  user: SessionUser,
  fileName: string,
  content: Uint8Array,
  mimeType: string,
  extra: Record<string, string> = {},
): Promise<Response> {
  const formData = new FormData();
  formData.append("file", new File([Buffer.from(content)], fileName, { type: mimeType }));
  for (const [key, value] of Object.entries(extra)) formData.append(key, value);
  const { body, contentType } = await buildMultipartBody(formData);
  const headers = { "Content-Type": contentType };
  return call(server, user, "/api/files", { method: "POST", headers, body });
}

const uploadFile = (
  user: SessionUser,
  fileName: string,
  content: Uint8Array,
  mimeType: string,
  extra?: Record<string, string>,
) => uploadTo(main, user, fileName, content, mimeType, extra);

async function idOfCreated(upload: Promise<Response>): Promise<string> {
  const res = await upload;
  expect(res.status).toBe(201);
  return (await res.json()).id;
}

// Uploads a PNG; without an entityId the file stays unattached.
const uploadedPng = (user: SessionUser, fileName: string, entityId?: string) =>
  idOfCreated(
    uploadFile(user, fileName, png(20), "image/png", entityId ? logoOf(entityId) : undefined),
  );

const getFile = (user: SessionUser, fileId: string) => call(main, user, `/api/files/${fileId}`);
const getFileMeta = (user: SessionUser, fileId: string) =>
  call(main, user, `/api/files/${fileId}/meta`);
const getFilesMeta = (user: SessionUser, ids: readonly string[]) =>
  call(main, user, `/api/files/meta?ids=${ids.join(",")}`);
const deleteFile = (user: SessionUser, fileId: string) =>
  call(main, user, `/api/files/${fileId}`, { method: "DELETE" });
const getDownloadUrl = (server: Server, user: SessionUser, fileId: string) =>
  call(server, user, `/api/files/${fileId}/download-url`);

const dispositionOf = (res: Response) => res.headers.get("Content-Disposition") ?? "";

const hundredIds = (count = 100) =>
  Array.from(
    { length: count },
    (_, index) => `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
  );

beforeAll(async () => {
  // Bun v1.3.x bun:test: Hono's parseBody() returns cross-realm Blob objects
  // that fail `instanceof File`. Patch File[Symbol.hasInstance] with duck-typing.
  patchFileInstanceofForBunTest();

  testDb = await createTestDb();
  storagePath = await mkdtemp(join(tmpdir(), "kumiko-files-test-"));
  await unsafePushTables(testDb.db, { fileRefsTable, fileUploadLedgerTable });
  await unsafeCreateEntityTable(testDb.db, testTenantEntity);

  main = serve(createLocalProvider(storagePath));
  mainRecordId = await createTenantRecord(main, adminUser);
});

afterAll(async () => {
  await testDb.cleanup();
  await rm(storagePath, { recursive: true, force: true });
});

// --- Unit tests for validation helpers ---

function expectContentMismatch(
  result: ReturnType<typeof validateFileContent> | ReturnType<typeof resolveUploadMimeType>,
): void {
  expect(result.kind).toBe("rejected");
  expectErrorIncludes(result.kind === "rejected" ? result.error : null, "content_mismatch");
}

describe("file validation", () => {
  test("parseMaxSize converts units correctly", () => {
    expect(parseMaxSize("1kb")).toBe(1024);
    expect(parseMaxSize("2mb")).toBe(2 * 1024 * 1024);
    expect(parseMaxSize("1gb")).toBe(1024 * 1024 * 1024);
  });

  test("parseMaxSize rejects invalid format", () => {
    expect(() => parseMaxSize("abc")).toThrow();
    expect(() => parseMaxSize("10")).toThrow();
  });

  test.each([
    [
      "oversized",
      "big.pdf",
      "application/pdf",
      3 * 1024 * 1024,
      { maxSize: "2mb" },
      "file_too_large",
    ],
    [
      "wrong extension",
      "doc.exe",
      "application/exe",
      100,
      { accept: ["pdf", "jpg"] },
      "invalid_file_type",
    ],
    [
      "jpg claiming PDF",
      "sneaky.jpg",
      "application/pdf",
      500,
      { accept: ["jpg", "png"] },
      "mime_mismatch",
    ],
    [
      "csv-only excel alias on jpg",
      "photo.jpg",
      "application/vnd.ms-excel",
      100,
      { accept: ["jpg"] },
      "mime_mismatch",
    ],
    [
      "prototype-property mimeType",
      "photo.jpg",
      "constructor",
      100,
      { accept: ["jpg"] },
      "mime_mismatch",
    ],
  ])("validateFile rejects: %s", (_name, fileName, mimeType, size, options, code) => {
    expectErrorIncludes(validateFile({ fileName, mimeType, size }, options), code);
  });

  test.each([
    ["photo.jpg", "image/jpeg", 500_000, { maxSize: "2mb", accept: ["jpg", "png"] }],
    ["a.jpg", "image/jpeg", 100, { accept: ["jpg"] }],
    ["a.jpg", "image/jpg", 100, { accept: ["jpg"] }],
    ["report.doc", "application/msword", docBytes.length, { accept: ["doc", "docx"] }],
    ["report.docx", DOCX_MIME, docxBytes.length, { accept: ["doc", "docx"] }],
    ["x.constructor", "application/octet-stream", 10, { accept: ["constructor"] }],
    ["data.csv", "application/vnd.ms-excel", 100, { accept: ["csv"] }],
  ])("validateFile accepts %s as %s", (fileName, mimeType, size, options) => {
    expect(validateFile({ fileName, mimeType, size }, options)).toBeNull();
  });

  test.each([
    ["gif", text(`GIF89a${"x".repeat(20)}`), "image/gif"],
    ["webp", bytesOf([...text("RIFF"), 0, 0, 0, 0, ...text("WEBP")], 20), "image/webp"],
    ["pdf", text(`%PDF-1.4${"x".repeat(20)}`), "application/pdf"],
    ["doc (OLE)", docBytes, "application/msword"],
    ["docx (ZIP)", docxBytes, DOCX_MIME],
    ["unrecognized bytes", new Uint8Array([0x00, 0x01, 0x02]), null],
    ["too-short text", text("hello world"), null],
  ])("sniffMimeType on %s", (_name, bytes, expected) => {
    expect(sniffMimeType(bytes)).toBe(expected);
  });

  test.each([
    ["report.doc", docBytes],
    ["report.docx", docxBytes],
    // no magic-byte signature, so left unchecked
    ["data.csv", text("just plain text, not any binary format")],
    ["notes.txt", text("just plain text, not any binary format")],
    ["readme.md", text("just plain text, not any binary format")],
    ["data.json", text("just plain text, not any binary format")],
    ["logo.svg", text("just plain text, not any binary format")],
    ["file.unknownext", text("just plain text, not any binary format")],
    // prototype-property extensions are unknown, not a crash
    ["evil.constructor", docBytes],
    ["evil.__proto__", docBytes],
    ["evil.toString", docBytes],
  ])("validateFileContent is ok for %s", (fileName, bytes) => {
    expect(validateFileContent(fileName, bytes)).toEqual({ kind: "ok" });
  });

  test.each([
    [
      "plain ZIP without word/document.xml",
      "report.docx",
      new Uint8Array([0x50, 0x4b, 0x03, 0x04, ...text("xl/workbook.xml")]),
      ["docx"],
    ],
    ["text as .doc", "fake.doc", text("not actually a Word document, just text"), undefined],
    ["text as .docx", "fake.docx", text("not actually a docx, just text"), undefined],
    ["text as .pdf", "fake.pdf", text("not a PDF at all, just text"), undefined],
  ])("validateFileContent reports content_mismatch: %s", (_name, fileName, bytes, accept) => {
    expectContentMismatch(validateFileContent(fileName, bytes, accept));
  });

  test.each([
    ["PNG as .jpg, png not in accept", "photo.jpg", png(20), ["jpg"]],
    ["format outside accept altogether", "photo.jpg", pdfBytes, ["jpg", "png"]],
    ["renamed OLE binary as .csv", "data.csv", docBytes, ["csv"]],
  ])("validateFileContent rejects: %s", (_name, fileName, bytes, accept) => {
    expect(validateFileContent(fileName, bytes, accept).kind).toBe("rejected");
  });

  // No accept list (or an empty one) means there is no restriction to widen.
  test.each([
    ["png in accept", ["jpg", "png"]],
    ["no accept list", undefined],
    ["an empty accept list", []],
  ])("validateFileContent normalizes PNG bytes uploaded as .jpg with %s", (_name, accept) => {
    expect(validateFileContent("photo.jpg", png(20), accept)).toEqual({
      kind: "normalized",
      extension: "png",
      mimeType: "image/png",
    });
  });

  describe("resolveUploadMimeType", () => {
    const textCsvBytes = text("name,age\nAda,36\n");

    test.each([
      ["data.csv", "application/vnd.ms-excel", textCsvBytes, "text/csv"],
      ["data.csv", "Application/VND.MS-EXCEL; charset=utf-8", textCsvBytes, "text/csv"],
      ["data.csv", "text/plain", textCsvBytes, "text/plain"],
      // the alias is csv-only
      ["data.xls", "application/vnd.ms-excel", docBytes, "application/vnd.ms-excel"],
      // prototype properties never resolve as an alias
      ["x.constructor", "name", textCsvBytes, "name"],
      ["data.csv", "constructor", textCsvBytes, "constructor"],
    ])("%s declared as %s resolves", (fileName, declared, bytes, mimeType) => {
      expect(resolveUploadMimeType(fileName, declared, bytes)).toEqual({ kind: "ok", mimeType });
    });

    test.each([
      ["a real OLE binary", docBytes],
      ["a ZIP container (.xlsx)", docxBytes],
    ])("rejects .csv + application/vnd.ms-excel when bytes are %s", (_name, bytes) => {
      expectContentMismatch(resolveUploadMimeType("data.csv", "application/vnd.ms-excel", bytes));
    });
  });
});

// --- Integration: Upload → Download → Delete via real HTTP API ---

describe("file upload flow via API", () => {
  let uploadedFileId: string;
  const testPngContent = png(100);

  test("the upload response and the stored row carry the SHA-256 of the bytes", async () => {
    const bytes = text("sha256 probe, not a real document");
    const res = await uploadFile(adminUser, "probe.txt", bytes, "text/plain");

    expect(res.status).toBe(201);
    const body = await res.json();
    const expected = createHash("sha256").update(bytes).digest("hex");
    expect(body.contentSha256).toBe(expected);
    const [row] = await selectMany(testDb.db, fileRefsTable, { id: body.id });
    expect(row?.["contentSha256"]).toBe(expected);
  });

  test("an octet-stream XML upload is stored as application/xml", async () => {
    const xml = text('<?xml version="1.0"?><Invoice/>');
    const res = await uploadFile(adminUser, "invoice.xml", xml, "application/octet-stream");

    expect(res.status).toBe(201);
    expect((await res.json()).mimeType).toBe("application/xml");
  });

  test("a concrete declared type survives the upload unchanged", async () => {
    const xml = text("<?xml version='1.0'?><a/>");
    const res = await uploadFile(adminUser, "notes.txt", xml, "text/plain");

    expect(res.status).toBe(201);
    expect((await res.json()).mimeType).toStartWith("text/plain");
  });

  test("upload a logo image", async () => {
    const link = logoOf(mainRecordId);
    const res = await uploadFile(adminUser, "logo.png", testPngContent, "image/png", link);

    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.id).toBeDefined();
    expect(body).toMatchObject({
      fileName: "logo.png",
      mimeType: "image/png",
      size: testPngContent.length,
    });
    expect(body.storageKey).toContain(`1/tenant/${mainRecordId}/logo/`);
    uploadedFileId = body.id;
  });

  test("download the uploaded file", async () => {
    const res = await getFile(adminUser, uploadedFileId);
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("image/png");
    expect(res.headers.get("Content-Disposition")).toContain("logo.png");

    const downloaded = new Uint8Array(await res.arrayBuffer());
    expect(downloaded.length).toBe(testPngContent.length);
    expect(downloaded[0]).toBe(0x89); // PNG magic byte
  });

  test("upload emits fileRef.created to the entity stream", async () => {
    const events = await loadAggregate(testDb.db, uploadedFileId, adminUser.tenantId);

    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ type: "fileRef.created", version: 1 });
    expect(events[0]?.payload).toMatchObject({
      fileName: "logo.png",
      mimeType: "image/png",
      size: testPngContent.length,
      entityType: "tenant",
      fieldName: "logo",
      storageKey: expect.any(String),
    });
    // The binary never hits the event; the payload carries a pointer only.
    expect(events[0]?.payload).not.toHaveProperty("data");
    expect(events[0]?.payload).not.toHaveProperty("binary");
  });

  test("get file metadata", async () => {
    const res = await getFileMeta(adminUser, uploadedFileId);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ fileName: "logo.png", ...logoOf(mainRecordId) });
  });

  test("other tenant cannot access the file", async () => {
    expect((await getFile(otherTenantUser, uploadedFileId)).status).toBe(404);
  });

  test("delete the file", async () => {
    const res = await deleteFile(adminUser, uploadedFileId);
    expect(res.status).toBe(200);
    expect((await res.json()).ok).toBe(true);
    expect((await getFile(adminUser, uploadedFileId)).status).toBe(404);
  });
});

// --- Serving hardens Content-Type against a spoofed/mismatched declared MIME ---

describe("download Content-Type is sniffed from bytes, not trusted from the declared MIME", () => {
  // Bun's Request#formData() derives File#type from the filename extension, so the
  // name decides the stored mimeType. The upload itself is accepted; only serving hardens.
  test.each([
    ["real PNG bytes declared as text/html", "sneaky.html", png(50), "text/html"],
    [
      "actual HTML bytes",
      "evil.html",
      text("<html><body><script>alert(document.domain)</script></body></html>"),
      "text/html",
    ],
    [
      "an SVG whose bytes and MIME are both image/svg+xml",
      "logo.svg",
      text('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'),
      "image/svg+xml",
    ],
  ])("%s is served as an octet-stream attachment", async (_name, fileName, bytes, mimeType) => {
    const id = await idOfCreated(uploadFile(adminUser, fileName, bytes, mimeType));

    const res = await getFile(adminUser, id);
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("application/octet-stream");
    expect(res.headers.get("Content-Disposition")).toContain("attachment");
  });

  test("a correctly declared allowed image type serves with the sniffed Content-Type", async () => {
    const jpeg = bytesOf([0xff, 0xd8, 0xff, 0xe0], 50);
    const id = await idOfCreated(uploadFile(adminUser, "photo.jpg", jpeg, "image/jpeg"));

    const res = await getFile(adminUser, id);
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("image/jpeg");
  });
});

describe("download streams the stored bytes", () => {
  test("a multi-chunk file downloads byte-identical with its declared length", async () => {
    const bytes = new Uint8Array(200_000).map((_, i) => i % 251);
    bytes.set(PNG_SIGNATURE);
    const id = await idOfCreated(uploadFile(adminUser, "big.png", bytes, "image/png"));

    const res = await getFile(adminUser, id);
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("image/png");
    expect(res.headers.get("Content-Length")).toBe("200000");
    const downloaded = Buffer.from(await res.arrayBuffer());
    expect(Buffer.compare(downloaded, Buffer.from(bytes))).toBe(0);
  });

  test("upload and download work with a provider whose read() is unusable", async () => {
    const streamingDir = await mkdtemp(join(tmpdir(), "kumiko-files-stream-test-"));
    try {
      const streaming = serve({
        ...createLocalProvider(streamingDir),
        read: () => Promise.reject(new Error("download must stream")),
      });
      const bytes = png(50);
      const id = await idOfCreated(uploadTo(streaming, adminUser, "small.png", bytes, "image/png"));

      const res = await call(streaming, adminUser, `/api/files/${id}`);
      expect(res.status).toBe(200);
      expect(res.headers.get("Content-Type")).toBe("image/png");
      const downloaded = Buffer.from(await res.arrayBuffer());
      expect(Buffer.compare(downloaded, Buffer.from(bytes))).toBe(0);
    } finally {
      await rm(streamingDir, { recursive: true, force: true });
    }
  });
});

// --- Content-verification is keyed on the filename extension, not the ---
// --- declared/runtime mimeType (Option A)                              ---

describe("uploads are content-verified against magic bytes by filename extension", () => {
  test.each([
    ["real.jpg", jpegBytes, "image/jpeg"],
    ["real.png", png(20), "image/png"],
    ["real.pdf", pdfBytes, "application/pdf"],
    ["real.doc", docBytes, "application/msword"],
    ["real.docx", docxBytes, DOCX_MIME],
    // no magic-byte signature to check
    ["data.csv", text("name,age\nAda,36\n"), "text/csv"],
    ["notes.txt", text("name,age\nAda,36\n"), "text/plain"],
    // prototype-property extensions are unknown, not a 500
    ["evil.constructor", png(20), "image/png"],
    ["evil.__proto__", png(20), "image/png"],
  ])("an unattached %s upload succeeds", async (fileName, bytes, mimeType) => {
    expect((await uploadFile(adminUser, fileName, bytes, mimeType)).status).toBe(201);
  });

  // Without a fieldName the upload is unattached, so no `accept` list applies. Bun's formData()
  // derives File#type from the filename, so .csv never arrives as vnd.ms-excel here (unit tests
  // cover that alias). A zero-byte part is dropped by Bun's parser, hence one byte for "too short".
  test.each([
    ["PDF bytes as x.jpg", "x.jpg", pdfBytes, "image/jpeg", "logo", "content_mismatch"],
    [
      "PNG as x.jpg, jpg-only field",
      "x.jpg",
      png(20),
      "image/jpeg",
      "strictLogo",
      "content_mismatch",
    ],
    [
      "wrong type for the field",
      "document.pdf",
      text("fake-pdf-content"),
      "application/pdf",
      "logo",
      "invalid_file_type",
    ],
    [
      ".xls on a csv-only field",
      "legacy.xls",
      docBytes,
      "application/vnd.ms-excel",
      "importFile",
      "invalid_file_type",
    ],
    [
      "text as .doc",
      "fake.doc",
      text("plain text pretending to be a Word document"),
      "application/msword",
      undefined,
      "content_mismatch",
    ],
    [
      "too-short .png",
      "empty.png",
      new Uint8Array([0x00]),
      "image/png",
      undefined,
      "content_mismatch",
    ],
  ])("rejects %s", async (_name, fileName, bytes, mimeType, fieldName, code) => {
    const link = fieldName ? logoOf(mainRecordId, fieldName) : undefined;
    const res = await uploadFile(adminUser, fileName, bytes, mimeType, link);
    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain(code);
  });

  test.each([
    ["attached to a field accepting png", "x.jpg", "logo"],
    ["unattached", "vin.jpg", undefined],
  ])("PNG bytes uploaded as .jpg are normalized to image/png, %s", async (_n, name, field) => {
    const link = field ? logoOf(mainRecordId, field) : undefined;
    const uploadRes = await uploadFile(adminUser, name, png(20), "image/jpeg", link);
    expect(uploadRes.status).toBe(201);
    const body = await uploadRes.json();
    expect(body.fileName).toBe(name);
    expect(body.mimeType).toBe("image/png");
    expect(body.storageKey).toMatch(/\.png$/);

    const res = await getFile(adminUser, body.id);
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("image/png");
  });
});

// --- Cross-user access within a tenant (attached file owner-scope) ---

describe("attached file owner-scope", () => {
  const uploader = memberUser("42");

  test.each([
    // the old code leaked here: the tenant check alone passed
    ["another non-privileged user of the tenant", memberUser("43", "User"), 404],
    ["the uploader", uploader, 200],
    ["an Admin of the tenant", adminUser, 200],
  ])("download of an entity-attached file by %s", async (_name, reader, status) => {
    const id = await uploadedPng(uploader, "mine.png", mainRecordId);
    expect((await getFile(reader, id)).status).toBe(status);
  });
});

// --- Custom access guard + privilegedRoles ---

describe("custom file access guard", () => {
  // Route policy (accessGuard/privilegedRoles) rides on the files feature.
  async function withGuardedServer(
    options: Omit<FileRoutesOptions, "db" | "resolveProvider">,
    body: (args: {
      upload: (user: SessionUser, name: string) => Promise<string>;
      request: (user: SessionUser, fileId: string, method?: string) => Promise<number>;
    }) => Promise<void>,
  ): Promise<void> {
    const guardedPath = await mkdtemp(join(tmpdir(), "kumiko-files-custom-"));
    const features = [editorOnlyTenantFeature, createFilesFeature(options)];
    try {
      await withIsolatedServer(features, createLocalProvider(guardedPath), async (server) => {
        const link = logoOf(await createTenantRecord(server, recordEditor));
        await body({
          upload: (user, name) =>
            idOfCreated(uploadTo(server, user, name, png(30), "image/png", link)),
          request: async (user, fileId, method = "GET") =>
            (await call(server, user, `/api/files/${fileId}`, { method })).status,
        });
      });
    } finally {
      await rm(guardedPath, { recursive: true, force: true });
    }
  }

  test("an app-defined privilegedRole replaces the default Admin+SystemAdmin", async () => {
    await withGuardedServer({ privilegedRoles: ["Supervisor"] }, async ({ upload, request }) => {
      const id = await upload(memberUser("10"), "custom-role.png");

      expect(await request(memberUser("20", "Supervisor"), id)).toBe(200);
      // Admin is NO longer privileged under this config.
      expect(await request(memberUser("30", "Admin"), id)).toBe(404);
    });
  });

  test("custom accessGuard receives read/delete operation and can distinguish", async () => {
    const guardCalls: Array<{ operation: string; userId: string }> = [];
    // Everyone in the tenant can read; only the uploader can delete.
    const options: Parameters<typeof withGuardedServer>[0] = {
      accessGuard: ({ fileRef, user, operation }) => {
        guardCalls.push({ operation, userId: user.id });
        if (operation === "read") return "allow";
        return fileRef.insertedById === user.id ? "allow" : "deny";
      },
    };
    await withGuardedServer(options, async ({ upload, request }) => {
      const uploader = memberUser("40");
      const other = memberUser("41", "User");
      const id = await upload(uploader, "guard.png");

      expect(await request(other, id)).toBe(200);
      expect(await request(other, id, "DELETE")).toBe(404);
      expect(await request(uploader, id, "DELETE")).toBe(200);
      expect(guardCalls.map((c) => c.operation)).toEqual(["read", "delete", "delete"]);
    });
  });
});

// --- Tenant isolation ---

describe("tenant isolation", () => {
  test("tenant 2 uploads a file, tenant 1 cannot see it", async () => {
    const content = text("%PDF-1.4 tenant2-secret-file");
    const id = await idOfCreated(
      uploadFile(otherTenantUser, "secret.pdf", content, "application/pdf"),
    );

    expect((await getFile(adminUser, id)).status).toBe(404);
    expect((await getFile(otherTenantUser, id)).status).toBe(200);
  });
});

// --- Error handling ---

describe("error handling", () => {
  test("upload without file returns 400", async () => {
    const formData = new FormData();
    formData.append("notafile", "just text");
    const { body, contentType } = await buildMultipartBody(formData);
    const headers = { "Content-Type": contentType };
    const res = await call(main, adminUser, "/api/files", { method: "POST", headers, body });

    expect(res.status).toBe(400);
    // /files route uses its own lightweight error shape (plain string).
    expect((await res.json()).error).toContain("missing_file");
  });

  test("upload without auth returns 401", async () => {
    const formData = new FormData();
    formData.append("file", new File([new Uint8Array(10)], "test.png", { type: "image/png" }));
    const { body, contentType } = await buildMultipartBody(formData);
    const res = await main.app.request("/api/files", {
      method: "POST",
      headers: { "Content-Type": contentType },
      body,
    });
    expect(res.status).toBe(401);
  });

  test("download non-existent file returns 404", async () => {
    expect((await getFile(adminUser, NONEXISTENT_UUID)).status).toBe(404);
  });

  test("delete non-existent file returns 404", async () => {
    expect((await deleteFile(adminUser, NONEXISTENT_UUID)).status).toBe(404);
  });

  // #1950: a malformed id reached `selectMany` unchecked; Postgres rejects it with 22P02,
  // which the pooled Bun.SQL connection treated as poisoned.
  test("download with a malformed (non-UUID) id returns 404, not a DB error", async () => {
    expect((await getFile(adminUser, "not-a-uuid")).status).toBe(404);
  });

  test("a malformed id doesn't poison the pooled connection for the next request", async () => {
    await getFile(adminUser, "not-a-uuid");
    expect((await getFile(adminUser, NONEXISTENT_UUID)).status).toBe(404);
  });

  // fileRefDeleteHook's GDPR-forget decision resolves entityType/fieldName against the
  // registry, so an attachment nobody can resolve must be rejected at upload.
  test.each([
    [
      "path-traversal entityType",
      { entityType: "../../tenantB", fieldName: "logo" },
      "invalid_entityType",
    ],
    [
      "path-traversal fieldName",
      { entityType: "tenant", fieldName: "../../escape" },
      "invalid_fieldName",
    ],
    [
      "unregistered entityType",
      { entityType: "no-such-entity", fieldName: "logo" },
      "unresolvable_field",
    ],
    [
      "undeclared fieldName",
      { entityType: "tenant", fieldName: "no-such-field" },
      "unresolvable_field",
    ],
    [
      "registered non-file field",
      { entityType: "tenant", fieldName: "name" },
      "unresolvable_field",
    ],
    // not silently treated as unattached
    ["entityType without fieldName", { entityType: "tenant" }, "unresolvable_field"],
  ])("upload with %s is rejected", async (_name, link, code) => {
    const signature = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
    const extra = { entityId: mainRecordId, ...link };
    const res = await uploadFile(adminUser, "logo.png", signature, "image/png", extra);
    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain(code);
  });
});

// --- Content-Disposition hardening ---

describe("Content-Disposition header hardening", () => {
  // Unattached uploads skip the extension/mime whitelist, so any filename gets through.
  async function headerFor(fileName: string): Promise<string> {
    const res = await getFile(adminUser, await uploadedPng(adminUser, fileName));
    expect(res.status).toBe(200);
    return dispositionOf(res);
  }

  test("malicious filename cannot inject a second header parameter", async () => {
    // A raw interpolated quote would break `filename="..."` and inject a second `filename*`.
    const header = await headerFor(`normal.png"; filename*=utf-8''evil.exe`);

    // Exactly ["attachment", filename=, filename*=], no third parameter.
    expect(header.split(";")).toHaveLength(3);
    expect(header.startsWith('attachment; filename="')).toBe(true);
    const fallbackMatch = header.match(/filename="([^"]*)"/);
    expect(fallbackMatch).not.toBeNull();
    expect(fallbackMatch?.[1]).not.toContain('"');
    expect(fallbackMatch?.[1]).not.toContain(";");
    expect(header).toContain("filename*=UTF-8''");
  });

  test("unicode filename is percent-encoded in filename*", async () => {
    const header = await headerFor("測試.png");

    // ASCII fallback collapses non-ASCII to underscore.
    expect(header).toMatch(/^attachment; filename="[A-Za-z0-9._\-()]+";/);
    expect(header).toContain("filename*=UTF-8''");
    // E6 is the UTF-8 lead byte of 測.
    expect(header.toUpperCase()).toContain("%E6");
  });

  test("empty fallback (all chars stripped) falls back to 'download'", async () => {
    // Dots and ".png" survive, so the fallback is "____.png": non-empty and safe.
    const header = await headerFor("@@@###$$$.png");

    const fallbackMatch = header.match(/filename="([^"]+)"/);
    expect(fallbackMatch).not.toBeNull();
    expect(fallbackMatch?.[1]).not.toBe("");
    expect(fallbackMatch?.[1]).toMatch(/^[A-Za-z0-9._\-()]+$/);
  });
});

// --- Download-URL endpoint ---

describe("download-url endpoint", () => {
  // The in-memory provider implements getSignedUrl, the local one does not.
  async function withSigningServer(
    body: (args: {
      server: Server;
      recordId: string;
      upload: (user: SessionUser) => Promise<string>;
    }) => Promise<void>,
  ): Promise<void> {
    await withIsolatedServer([tenantFeature], createInMemoryFileProvider(), async (server) => {
      const recordId = await createTenantRecord(server, adminUser);
      const upload = (user: SessionUser) =>
        idOfCreated(uploadTo(server, user, "photo.png", png(40), "image/png", logoOf(recordId)));
      await body({ server, recordId, upload });
    });
  }

  test("returns signed URL + expiresAt for authorized caller", async () => {
    await withSigningServer(async ({ server, recordId, upload }) => {
      const before = Date.now();
      const id = await upload(adminUser);

      const res = await getDownloadUrl(server, adminUser, id);
      expect(res.status).toBe(200);
      const body = await res.json();
      // memory:// with key + expiry proves the route wired the provider through.
      expect(body.url).toMatch(/^memory:\/\//);
      expect(body.url).toContain(`${adminUser.tenantId}/tenant/${recordId}/logo/`);
      expect(body.url).toContain("expires=900");
      const expiresAtMs = Date.parse(body.expiresAt);
      expect(expiresAtMs).toBeGreaterThan(before + 14 * 60 * 1000);
      expect(expiresAtMs).toBeLessThan(before + 16 * 60 * 1000);
    });
  });

  test("returns 404 for nonexistent file", async () => {
    await withSigningServer(async ({ server }) => {
      expect((await getDownloadUrl(server, adminUser, NONEXISTENT_UUID)).status).toBe(404);
    });
  });

  test.each([
    ["another tenant", adminUser, otherTenantUser],
    ["a non-uploader without privileges", memberUser("50"), memberUser("51", "User")],
  ])("returns 404 to %s", async (_name, uploader, caller) => {
    await withSigningServer(async ({ server, upload }) => {
      const id = await upload(uploader);
      expect((await getDownloadUrl(server, caller, id)).status).toBe(404);
    });
  });

  test("returns 501 when provider has no getSignedUrl (local filesystem)", async () => {
    const id = await uploadedPng(adminUser, "no-signed.png", mainRecordId);

    const res = await getDownloadUrl(main, adminUser, id);
    expect(res.status).toBe(501);
    expect((await res.json()).error).toContain("signed_urls_not_supported");
  });
});

// --- Routes with field-level PII encryption active ---

describe("routes with field-encrypted fileName", () => {
  let kms: InMemoryKmsAdapter;

  beforeEach(() => {
    kms = new InMemoryKmsAdapter();
    configurePiiSubjectKms(kms);
  });
  // configurePiiSubjectKms is process-global, so it must be left clean.
  afterEach(() => {
    resetPiiSubjectKmsForTests();
  });

  test("meta returns the decrypted fileName instead of 500 pii_ciphertext_leak", async () => {
    const id = await uploadedPng(adminUser, "Krankheitsattest-Mai.png", mainRecordId);

    // The column really is ciphertext, so the fileName below proves decryption.
    const [rawRow] = await selectMany<{ fileName: string }>(testDb.db, fileRefsTable, { id });
    expect(rawRow?.fileName.startsWith("kumiko-pii:")).toBe(true);

    const res = await getFileMeta(adminUser, id);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      fileName: "Krankheitsattest-Mai.png",
      mimeType: "image/png",
      size: png(20).length,
      entityType: "tenant",
      fieldName: "logo",
    });
  });

  test("non-privileged uploader reads own meta, a non-uploader gets 404", async () => {
    const uploader = memberUser("60");
    const id = await uploadedPng(uploader, "own-meta.png", mainRecordId);

    const ownRes = await getFileMeta(uploader, id);
    expect(ownRes.status).toBe(200);
    expect((await ownRes.json()).fileName).toBe("own-meta.png");
    expect((await getFileMeta(memberUser("61", "User"), id)).status).toBe(404);
  });

  test("meta still gives another tenant 404", async () => {
    const id = await uploadedPng(adminUser, "cross-tenant.png", mainRecordId);
    expect((await getFileMeta(otherTenantUser, id)).status).toBe(404);
  });

  test("meta 404s a malformed id instead of hitting the raw UUID column", async () => {
    expect((await getFileMeta(adminUser, "not-a-uuid")).status).toBe(404);
  });

  test("soft-deleted file's meta still 404s", async () => {
    const id = await uploadedPng(adminUser, "trashed.png", mainRecordId);
    expect((await deleteFile(adminUser, id)).status).toBe(200);
    expect((await getFileMeta(adminUser, id)).status).toBe(404);
  });

  test("GET /files/:id serves the decrypted fileName in Content-Disposition", async () => {
    const id = await uploadedPng(adminUser, "Krankheitsattest-Mai.png", mainRecordId);

    const res = await getFile(adminUser, id);
    expect(res.status).toBe(200);
    const header = dispositionOf(res);
    expect(header).toContain('filename="Krankheitsattest-Mai.png"');
    expect(header).not.toContain("kumiko-pii");
  });

  test.each([
    [
      "after the subject key is erased",
      "to-be-erased.png",
      ["__erased__"],
      (id: string) => kms.eraseKey({ kind: "user", userId: id }),
    ],
    [
      "when no subject KMS is configured any more",
      "no-kms-later.png",
      ["kumiko-pii", "no-kms-later"],
      async (_id: string) => resetPiiSubjectKmsForTests(),
    ],
  ])("GET /files/:id serves a neutral filename %s", async (_name, fileName, hidden, loseKey) => {
    const id = await uploadedPng(adminUser, fileName, mainRecordId);
    await loseKey(id);

    const res = await getFile(adminUser, id);
    expect(res.status).toBe(200);
    const header = dispositionOf(res);
    expect(header).toContain('filename="download"');
    for (const leaked of hidden) expect(header).not.toContain(leaked);
  });

  test("download-url hints a neutral mime-derived name, never plaintext or ciphertext", async () => {
    let capturedDisposition: string | undefined;
    const capturingProvider = {
      ...createInMemoryFileProvider(),
      async getSignedUrl(key: string, expiresInSeconds: number, options?: SignedUrlOptions) {
        capturedDisposition = options?.contentDisposition;
        return `memory://${key}?expires=${expiresInSeconds}`;
      },
    };

    await withIsolatedServer([tenantFeature], capturingProvider, async (server) => {
      const link = logoOf(await createTenantRecord(server, adminUser));
      const name = "Krankheitsattest-Mai.png";
      const id = await idOfCreated(uploadTo(server, adminUser, name, png(20), "image/png", link));

      expect((await getDownloadUrl(server, adminUser, id)).status).toBe(200);
      expect(capturedDisposition).toContain('filename="download.png"');
      expect(capturedDisposition ?? "").not.toContain("Krankheitsattest");
      expect(capturedDisposition ?? "").not.toContain("kumiko-pii");
    });
  });
});

describe("batch meta route", () => {
  test("returns only readable files: foreign, guard-denied, malformed, duplicate ids are left out", async () => {
    const uploader = memberUser("70");
    const adminFile = await uploadedPng(adminUser, "batch-admin.png", mainRecordId);
    const memberFile = await uploadedPng(uploader, "batch-member.png", mainRecordId);
    const foreignFile = await uploadedPng(otherTenantUser, "batch-foreign.png");

    const ids = [adminFile, memberFile, foreignFile, NONEXISTENT_UUID, "not-a-uuid", adminFile];
    const adminRes = await getFilesMeta(adminUser, ids);
    expect(adminRes.status).toBe(200);
    const { files } = await adminRes.json();
    const idsOf = (list: { id: string }[]) => list.map((file) => file.id).sort();
    expect(idsOf(files)).toEqual([adminFile, memberFile].sort());
    expect(files.find((file: { id: string }) => file.id === adminFile)).toMatchObject({
      fileName: "batch-admin.png",
      mimeType: "image/png",
      entityType: "tenant",
      fieldName: "logo",
    });

    // The default guard lets a non-privileged user read only the unattached files they uploaded.
    const adminOwn = await uploadedPng(adminUser, "batch-admin-own.png");
    const memberOwn = await uploadedPng(uploader, "batch-member-own.png");
    const memberBody = await (await getFilesMeta(uploader, [adminOwn, memberOwn])).json();
    expect(idsOf(memberBody.files)).toEqual([memberOwn]);
  });

  test("more than 100 ids is refused with too_many_ids", async () => {
    const ids = hundredIds(101);
    const res = await getFilesMeta(adminUser, ids);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "too_many_ids" });
    expect((await getFilesMeta(adminUser, ids.slice(0, 100))).status).toBe(200);
  });

  test("the route does not shadow /files/:id", async () => {
    const id = await uploadedPng(adminUser, "batch-shadow.png", mainRecordId);
    expect((await getFile(adminUser, id)).status).toBe(200);
    expect((await getFileMeta(adminUser, id)).status).toBe(200);
  });
});

describe("upload body-size limit", () => {
  // Small on purpose: the pre-parseBody limit is maxUploadSize + a fixed
  // multipart margin, so a tiny maxUploadSize keeps the payloads small.
  const OVER_LIMIT_FILE_BYTES = 200 * 1024;

  async function withSizeLimitedServer(
    body: (server: Server, provider: InMemoryFileProvider) => Promise<void>,
  ): Promise<void> {
    const provider = createInMemoryFileProvider();
    const features = [createFilesFeature({ maxUploadSize: "1kb" })];
    await withIsolatedServer(features, provider, (server) => body(server, provider));
  }

  const uploadOfSize = (server: Server, size: number) =>
    uploadTo(server, adminUser, "big.png", png(size - PNG_SIGNATURE.length), "image/png");

  async function expectTooLarge(res: Response, provider: InMemoryFileProvider): Promise<void> {
    expect(res.status).toBe(413);
    expectErrorIncludes((await res.json()).error, "request_too_large");
    expect(provider.keys()).toEqual([]);
  }

  test("Content-Length above the limit is rejected without writing to storage", async () => {
    await withSizeLimitedServer(async (server, provider) => {
      await expectTooLarge(await uploadOfSize(server, OVER_LIMIT_FILE_BYTES), provider);
    });
  });

  test("a chunked body without Content-Length above the limit is rejected while streaming", async () => {
    await withSizeLimitedServer(async (server, provider) => {
      const fd = new FormData();
      const content = Buffer.from(png(OVER_LIMIT_FILE_BYTES));
      fd.append("file", new File([content], "big.png", { type: "image/png" }));
      const multipart = await buildMultipartBody(fd);
      const bytes = multipart.body as Uint8Array;
      // A ReadableStream has no known length, which drives bodyLimit's counting
      // branch instead of its Content-Length shortcut.
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          const chunkSize = 8 * 1024;
          for (let offset = 0; offset < bytes.length; offset += chunkSize) {
            controller.enqueue(bytes.subarray(offset, offset + chunkSize));
          }
          controller.close();
        },
      });
      const req = new Request("http://localhost/api/files", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${await server.jwt.sign(adminUser)}`,
          "Content-Type": multipart.contentType,
        },
        body: stream,
        duplex: "half",
      } as RequestInit);
      expect(req.headers.get("content-length")).toBeNull();
      await expectTooLarge(await server.app.request(req), provider);
    });
  });

  test("an upload within the limit still succeeds", async () => {
    await withSizeLimitedServer(async (server, provider) => {
      expect((await uploadOfSize(server, 128)).status).toBe(201);
      expect(provider.keys().length).toBe(1);
    });
  });
});

describe("upload through a plain provider resolver", () => {
  test("records the ledger row before the bytes are written and consumes it on commit", async () => {
    const inner = createInMemoryFileProvider();
    const ledgerKeysSeenAtWrite: string[][] = [];
    let ledgerDb: TestDb["db"];
    const ledgerRows = () =>
      selectMany<{ storageKey: string }>(ledgerDb, fileUploadLedgerTable, {});
    const provider: InMemoryFileProvider = {
      ...inner,
      write: async (key, bytes, mimeType) => {
        ledgerKeysSeenAtWrite.push((await ledgerRows()).map((r) => r.storageKey));
        await inner.write(key, bytes, mimeType);
      },
    };

    await withIsolatedServer([createFilesFeature()], provider, async (server, db) => {
      ledgerDb = db;
      const res = await uploadTo(server, adminUser, "a.png", png(0), "image/png");
      expect(res.status).toBe(201);
      expect(inner.keys()).toHaveLength(1);
      expect(ledgerKeysSeenAtWrite).toEqual([[...inner.keys()]]);
      expect(await ledgerRows()).toHaveLength(0);
    });
  });
});

describe("GET /files/meta charge by id count", () => {
  test("a user who spends the id budget in a few requests is answered 429, another user is not", async () => {
    const testRedis = await createTestRedis();
    try {
      const limited = serve(createLocalProvider(storagePath), { redis: testRedis.redis });
      const path = `/api/files/meta?ids=${hundredIds().join(",")}`;
      const getMeta = async (user: SessionUser) => (await call(limited, user, path)).status;

      for (let request = 0; request < 10; request++) {
        expect(await getMeta(adminUser)).toBe(200);
      }
      expect(await getMeta(adminUser)).toBe(429);
      expect(await getMeta({ ...adminUser, id: "11111111-0000-4000-8000-000000000071" })).toBe(200);
    } finally {
      await testRedis.cleanup();
    }
  });
});
