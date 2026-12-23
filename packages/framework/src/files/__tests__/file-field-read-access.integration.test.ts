// A record reader without read access on the file's field must not get the file through the
// file routes: the field is stripped from the record, so its file stays closed too. Real stack,
// real HTTP calls.

import { beforeAll, describe, expect, test } from "bun:test";
import {
  buildMultipartBody,
  patchFileInstanceofForBunTest,
  setupTestStackForSuite,
} from "@cosmicdrift/kumiko-testing/helpers";
import { selectMany } from "../../db/query.ts";
import {
  createEmbeddedField,
  createEmbeddedListField,
  createEntity,
  createFileField,
  createFilesField,
  createTextField,
  defineFeature,
  from,
} from "../../engine/index.ts";
import type { SessionUser } from "../../engine/types/index.ts";
import { createTestUser, TestUsers, testTenantId } from "../../seeding/seed-users.ts";
import { createFilesFeature } from "../feature.ts";
import { fileRefsTable } from "../file-ref-table.ts";
import { createInMemoryFileProvider } from "../in-memory-provider.ts";

const FIELD_READERS = ["Admin", "Auditor"];
const restrictedFieldAccess = { read: FIELD_READERS, write: ["Admin"] };

const dossierEntity = createEntity({
  name: "dossier",
  table: "field_read_dossiers",
  fields: {
    title: createTextField({ personal: false, reason: "test_fixture", required: true }),
    scan: createFileField({ access: restrictedFieldAccess }),
    docs: createFilesField({ access: restrictedFieldAccess }),
    cover: createFileField(),
    checks: createEmbeddedListField(
      { photos: { type: "files", access: restrictedFieldAccess }, sketches: { type: "files" } },
      { personal: false, reason: "is_business_data" },
    ),
  },
});

const sealedEntity = createEntity({
  name: "sealed",
  table: "field_read_sealed",
  attachedFileAccess: "record-only",
  fields: {
    title: createTextField({ personal: false, reason: "test_fixture", required: true }),
    scan: createFileField({ access: restrictedFieldAccess }),
  },
});

const surveyEntity = createEntity({
  name: "survey",
  table: "field_read_surveys",
  fields: {
    title: createTextField({ personal: false, reason: "test_fixture", required: true }),
    check: createEmbeddedField(
      { photos: { type: "files", access: restrictedFieldAccess }, sketches: { type: "files" } },
      { personal: false, reason: "is_business_data" },
    ),
  },
});

// Each check row is read by its own inspector, so the row decides who reads its photos.
const inspectionEntity = createEntity({
  name: "inspection",
  table: "field_read_inspections",
  fields: {
    title: createTextField({ personal: false, reason: "test_fixture", required: true }),
    checks: createEmbeddedListField(
      {
        inspector: { type: "text" },
        photos: {
          type: "files",
          access: { read: { Admin: "all", Clerk: from("user:id", "inspector") } },
        },
      },
      { personal: false, reason: "is_business_data" },
    ),
  },
});

// Read by role only, so every row of the list has the same readers.
const folderEntity = createEntity({
  name: "folder",
  table: "field_read_folders",
  fields: {
    title: createTextField({ personal: false, reason: "test_fixture", required: true }),
    sheets: createEmbeddedListField(
      { note: { type: "text" }, scans: { type: "files", access: { read: FIELD_READERS } } },
      { personal: false, reason: "is_business_data" },
    ),
    openSheets: createEmbeddedListField(
      { scans: { type: "files", access: { read: [] } } },
      { personal: false, reason: "is_business_data" },
    ),
  },
});

const RECORD_READERS = { access: { roles: ["Admin", "User", "Auditor", "TenantAdmin"] } } as const;
const RECORD_WRITERS = { access: { roles: ["Admin", "Clerk", "TenantAdmin"] } } as const;

const fieldReadFeature = defineFeature("field-read", (r) => {
  r.crud(dossierEntity, { write: RECORD_WRITERS, read: RECORD_READERS });
  r.crud(sealedEntity, { write: RECORD_WRITERS, read: RECORD_READERS });
  r.crud(inspectionEntity, { write: RECORD_WRITERS, read: RECORD_READERS });
  r.crud(surveyEntity, { write: RECORD_WRITERS, read: RECORD_READERS });
  r.crud(folderEntity, { write: RECORD_WRITERS, read: RECORD_READERS });
});

const tenant = testTenantId(1);
const uploader = TestUsers.admin;
const auditor = createTestUser({ id: 21, tenantId: tenant, roles: ["Auditor"] });
const recordReader = createTestUser({ id: 22, tenantId: tenant, roles: ["User"] });
const tenantAdmin = createTestUser({ id: 23, tenantId: tenant, roles: ["TenantAdmin"] });
// Writes the record and its open fields, but may not read the restricted ones.
const clerk = createTestUser({ id: 24, tenantId: tenant, roles: ["User", "Clerk"] });
const otherInspector = createTestUser({ id: 25, tenantId: tenant, roles: ["User", "Clerk"] });
const otherTenantAdmin = TestUsers.otherTenant;

const PDF_BYTES = "%PDF-1.4 field read";

let dossierId: string;
const files = {
  scan: "",
  docsA: "",
  docsB: "",
  cover: "",
  photo: "",
  sealedScan: "",
};

async function upload(
  target:
    | { entityType: string; fieldName: string; subField?: string; entityId?: string }
    | undefined,
): Promise<string> {
  const fd = new FormData();
  for (const [key, value] of Object.entries(target ?? {})) fd.append(key, value);
  fd.append("file", new File([Buffer.from(PDF_BYTES)], "doc.pdf", { type: "application/pdf" }));
  const { body, contentType } = await buildMultipartBody(fd);
  const res = await stack.app.request("/api/files", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${await stack.jwt.sign(uploader)}`,
      "Content-Type": contentType,
    },
    body,
  });
  expect(res.status).toBe(201);
  return ((await res.json()) as { id: string }).id;
}

async function get(as: SessionUser, path: string): Promise<Response> {
  return stack.app.request(`/api/files/${path}`, {
    headers: { Authorization: `Bearer ${await stack.jwt.sign(as)}` },
  });
}

async function downloadStatus(as: SessionUser, fileRefId: string): Promise<number> {
  return (await get(as, fileRefId)).status;
}

const stack = setupTestStackForSuite(() => {
  patchFileInstanceofForBunTest();

  return {
    features: [createFilesFeature(), fieldReadFeature],
    files: {
      storageProvider: {
        ...createInMemoryFileProvider(),
        getSignedUrl: async (storageKey) => `https://files.example.test/${storageKey}`,
      },
    },
  };
});

type Entity = "dossier" | "sealed" | "inspection" | "survey" | "folder";

async function create(entity: Entity, values: Record<string, unknown>): Promise<string> {
  const created = await stack.http.writeOk<{ id: string }>(
    `field-read:write:${entity}:create`,
    values,
    uploader,
  );
  return created.id;
}

// Every updated record is at version 1: each case creates its own.
const updatePayload = (id: string, changes: Record<string, unknown>) => ({
  id,
  version: 1,
  changes,
});

async function update(
  entity: Entity,
  id: string,
  changes: Record<string, unknown>,
  as: SessionUser,
): Promise<void> {
  await stack.http.writeOk(`field-read:write:${entity}:update`, updatePayload(id, changes), as);
}

const updateErr = (entity: Entity, id: string, changes: Record<string, unknown>, as: SessionUser) =>
  stack.http.writeErr(`field-read:write:${entity}:update`, updatePayload(id, changes), as);

function expectRejected(err: Awaited<ReturnType<typeof updateErr>>, reason: string): void {
  expect(err.code).toBe("validation_error");
  expect(JSON.stringify(err.details)).toContain(reason);
}

const detail = (entity: Entity, id: string, as: SessionUser) =>
  stack.http.queryOk<Record<string, unknown>>(`field-read:query:${entity}:detail`, { id }, as);

async function fileRefRow(id: string): Promise<Record<string, unknown> | undefined> {
  const [row] = await selectMany<Record<string, unknown>>(stack.db, fileRefsTable, { id });
  return row;
}

async function downloadStatuses(fileRefId: string, ...users: SessionUser[]): Promise<number[]> {
  const statuses: number[] = [];
  for (const user of users) statuses.push(await downloadStatus(user, fileRefId));
  return statuses;
}

beforeAll(async () => {
  files.scan = await upload({ entityType: "dossier", fieldName: "scan" });
  files.docsA = await upload({ entityType: "dossier", fieldName: "docs" });
  files.docsB = await upload({ entityType: "dossier", fieldName: "docs" });
  files.cover = await upload({ entityType: "dossier", fieldName: "cover" });
  files.photo = await upload({ entityType: "dossier", fieldName: "checks", subField: "photos" });
  dossierId = await create("dossier", {
    title: "Roof",
    scan: files.scan,
    docs: [files.docsA, files.docsB],
    cover: files.cover,
    checks: [{ photos: [files.photo] }],
  });

  files.sealedScan = await upload({ entityType: "sealed", fieldName: "scan" });
  await create("sealed", { title: "Sealed", scan: files.sealedScan });
});

describe("file download honours the read access of the file's field", () => {
  test("the record reader sees the record, but not the restricted fields", async () => {
    const record = await detail("dossier", dossierId, recordReader);
    expect(record["title"]).toBe("Roof");
    expect(record["cover"]).toBe(files.cover);
    expect(record["scan"]).toBeUndefined();
    expect(record["docs"]).toBeUndefined();
    expect(record["checks"]).toEqual([{}]);
  });

  test("a caller who may read the field gets the file", async () => {
    const res = await get(auditor, files.scan);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe(PDF_BYTES);
  });

  test.each([
    ["a record reader without read access on the field is denied", recordReader, "scan", 404],
    ["an unrestricted file field stays open to every record reader", recordReader, "cover", 200],
    ["the uploader keeps the file", uploader, "scan", 200],
    ["a privileged role keeps the file", tenantAdmin, "scan", 200],
    ["another tenant is denied", otherTenantAdmin, "scan", 404],
  ] as const)("%s", async (_name, user, file, status) => {
    expect(await downloadStatus(user, files[file])).toBe(status);
  });

  test("a files field: both files open for the field reader, closed for the record reader", async () => {
    expect(await downloadStatuses(files.docsA, auditor, recordReader)).toEqual([200, 404]);
    expect(await downloadStatuses(files.docsB, auditor, recordReader)).toEqual([200, 404]);
  });

  test("an embedded file sub-field with its own read access", async () => {
    expect(await downloadStatuses(files.photo, auditor, recordReader)).toEqual([200, 404]);
  });

  test("record-only entity: the field rule applies to the privileged role as well", async () => {
    const users = [auditor, tenantAdmin, recordReader];
    expect(await downloadStatuses(files.sealedScan, ...users)).toEqual([200, 404, 404]);
  });
});

// The earlier probe uploaded without a target field and then saved the id into the record.
describe("an upload without a target field stays unbound after the save", () => {
  test("no record reader gets it, whatever the field rule says", async () => {
    const unbound = await upload(undefined);
    await create("dossier", { title: "Probe", scan: unbound });
    const row = await fileRefRow(unbound);
    expect([row?.["entityType"], row?.["entityId"], row?.["fieldName"]]).toEqual([
      null,
      null,
      null,
    ]);
    const users = [auditor, recordReader, uploader];
    expect(await downloadStatuses(unbound, ...users)).toEqual([404, 404, 200]);
  });
});

// A save may move an id between the record's own file fields while file_refs.fieldName stays at
// the field it was uploaded for, so the decision follows the field that holds the file now.
describe("a file moved to another field of the record", () => {
  async function createAndMove(
    from: "scan" | "cover",
    to: "scan" | "cover",
  ): Promise<{ fileRefId: string; recordId: string }> {
    const fileRefId = await upload({ entityType: "dossier", fieldName: from });
    const recordId = await create("dossier", { title: "Moved", [from]: fileRefId });
    await update("dossier", recordId, { [from]: null, [to]: fileRefId }, uploader);
    expect((await fileRefRow(fileRefId))?.["fieldName"]).toBe(from);
    return { fileRefId, recordId };
  }

  test("from an unrestricted into a restricted field: closed for the record reader", async () => {
    const { fileRefId, recordId } = await createAndMove("cover", "scan");
    const record = await detail("dossier", recordId, recordReader);
    expect(record["cover"]).toBeNull();
    expect(record["scan"]).toBeUndefined();
    expect(await downloadStatuses(fileRefId, recordReader, auditor)).toEqual([404, 200]);
  });

  test("from a restricted into an unrestricted field: open to every record reader", async () => {
    const { fileRefId, recordId } = await createAndMove("scan", "cover");
    const record = await detail("dossier", recordId, recordReader);
    expect(record["cover"]).toBe(fileRefId);
    expect(await downloadStatuses(fileRefId, recordReader, auditor)).toEqual([200, 200]);
  });
});

// The field that holds a file decides who reads it, so naming a restricted field's file in an open
// field would hand it to every record reader. Only a writer who may read the source field may move it.
describe("a writer who may not read the source field cannot move its file into an open field", () => {
  async function restrictedDossier(): Promise<{
    recordId: string;
    scan: string;
    docs: string;
    photo: string;
  }> {
    const scan = await upload({ entityType: "dossier", fieldName: "scan" });
    const docs = await upload({ entityType: "dossier", fieldName: "docs" });
    const photo = await upload({ entityType: "dossier", fieldName: "checks", subField: "photos" });
    const recordId = await create("dossier", {
      title: "Locked",
      scan,
      docs: [docs],
      checks: [{ photos: [photo] }],
    });
    return { recordId, scan, docs, photo };
  }

  test.each([
    ["a file field", "scan"],
    ["a files field", "docs"],
    ["an embedded file sub-field", "photo"],
  ] as const)(
    "from %s: rejected, the file stays closed to the record reader",
    async (_, source) => {
      const dossier = await restrictedDossier();
      const fileRefId = dossier[source];

      const err = await updateErr("dossier", dossier.recordId, { cover: fileRefId }, clerk);

      expectRejected(err, "invalid_element");
      expect((await detail("dossier", dossier.recordId, recordReader))["cover"]).toBeNull();
      expect(await downloadStatus(recordReader, fileRefId)).toBe(404);
    },
  );

  test("from a restricted embedded sub-field into an open sibling: rejected", async () => {
    const dossier = await restrictedDossier();
    const checks = [{ photos: [dossier.photo], sketches: [dossier.photo] }];

    const err = await updateErr("dossier", dossier.recordId, { checks }, clerk);

    expectRejected(err, "invalid_element");
    expect(await downloadStatus(recordReader, dossier.photo)).toBe(404);
  });

  // Uploaded straight onto the record for the restricted field and not saved into it yet: no field
  // holds it, so the record shows it to nobody but the uploader and privileged roles.
  test("from an upload bound to the record's restricted field that no field holds yet: rejected", async () => {
    const { recordId } = await restrictedDossier();
    const unsaved = await upload({ entityType: "dossier", fieldName: "scan", entityId: recordId });

    const err = await updateErr("dossier", recordId, { cover: unsaved }, clerk);

    expectRejected(err, "invalid_element");
    expect(await downloadStatus(recordReader, unsaved)).toBe(404);
  });

  // file_refs keeps only the top-level field, so the sub-field such an upload was meant for is unknown.
  test.each([
    [
      "an open sibling in the list",
      "dossier",
      "checks",
      (id: string) => ({ checks: [{ sketches: [id] }] }),
    ],
    ["an open top-level field", "dossier", "checks", (id: string) => ({ cover: id })],
    [
      "an open sibling in a single embedded object",
      "survey",
      "check",
      (id: string) => ({ check: { sketches: [id] } }),
    ],
  ] as const)(
    "from an upload bound to a restricted file sub-field into %s: rejected",
    async (_, entityType, fieldName, changesNaming) => {
      const recordId = await create(entityType, { title: "Bound" });
      const target = { entityType, fieldName, subField: "photos", entityId: recordId };
      const unsaved = await upload(target);
      expect(await downloadStatus(recordReader, unsaved)).toBe(404);

      const err = await updateErr(entityType, recordId, changesNaming(unsaved), clerk);

      expectRejected(err, "invalid_element");
      expect(await downloadStatus(recordReader, unsaved)).toBe(404);
    },
  );

  test("the uploader still saves his upload bound to a restricted file sub-field", async () => {
    const recordId = await create("dossier", { title: "Bound" });
    const target = { entityType: "dossier", fieldName: "checks", subField: "photos" };
    const unsaved = await upload({ ...target, entityId: recordId });

    await update("dossier", recordId, { checks: [{ photos: [unsaved] }] }, uploader);
    expect(await downloadStatuses(unsaved, auditor, recordReader)).toEqual([200, 404]);
  });

  // The privileged role still downloads the file, but the move would open it to every record reader.
  test("a privileged writer without the field rule is rejected as well", async () => {
    const dossier = await restrictedDossier();
    expect(await downloadStatus(tenantAdmin, dossier.scan)).toBe(200);

    const err = await updateErr("dossier", dossier.recordId, { cover: dossier.scan }, tenantAdmin);

    expect(err.code).toBe("validation_error");
    expect(await downloadStatus(recordReader, dossier.scan)).toBe(404);
  });

  test("the same writer keeps saving the open field's own file", async () => {
    const cover = await upload({ entityType: "dossier", fieldName: "cover" });
    const recordId = await create("dossier", { title: "Open", cover });

    await update("dossier", recordId, { title: "Open again", cover }, clerk);
  });
});

// A sub-field rule that reads its own row decides per row, so all rows share the sub-field but a
// row the writer may not read is a source of its own.
describe("a writer cannot move a file from a list row he may not read into one he may", () => {
  const row = (inspector: string, ...photos: string[]) => ({ inspector, photos });

  async function inspectionWithPhoto(
    checksFor: (photo: string) => ReturnType<typeof row>[],
  ): Promise<{ recordId: string; photo: string }> {
    const target = { entityType: "inspection", fieldName: "checks", subField: "photos" };
    const photo = await upload(target);
    const recordId = await create("inspection", { title: "Rows", checks: checksFor(photo) });
    return { recordId, photo };
  }

  const inspectionWithForeignPhoto = () =>
    inspectionWithPhoto((photo) => [row(clerk.id), row("someone-else", photo)]);

  test("copying the photo into the writer's own row is rejected", async () => {
    const { recordId, photo } = await inspectionWithForeignPhoto();
    expect(await downloadStatus(clerk, photo)).toBe(404);
    const checks = [row(clerk.id, photo), row("someone-else", photo)];

    const err = await updateErr("inspection", recordId, { checks }, clerk);

    expectRejected(err, "invalid_element");
    expect(await downloadStatus(clerk, photo)).toBe(404);
  });

  test("leaving the photo in its row still saves", async () => {
    const { recordId, photo } = await inspectionWithForeignPhoto();
    const checks = [row(clerk.id), row("someone-else", photo)];

    await update("inspection", recordId, { checks }, clerk);
    expect(await downloadStatus(clerk, photo)).toBe(404);
  });

  const photoInFirstRow = (photo: string) => [row("someone-else", photo), row(otherInspector.id)];
  const photoInSecondRow = (photo: string) => [row("someone-else"), row(otherInspector.id, photo)];

  // Rows have no stable id, so a file the writer may not read keeps its row index.
  test("moving the photo between two rows the writer may not read is rejected", async () => {
    const { recordId, photo } = await inspectionWithPhoto(photoInFirstRow);
    expect(await downloadStatus(otherInspector, photo)).toBe(404);
    const changes = { checks: photoInSecondRow(photo) };

    const err = await updateErr("inspection", recordId, changes, clerk);

    expectRejected(err, "hidden_row_changed");
    const record = await detail("inspection", recordId, uploader);
    expect(record["checks"]).toEqual(photoInFirstRow(photo));
    expect(await downloadStatus(otherInspector, photo)).toBe(404);
  });

  test("a writer who may read the photo still moves it between rows", async () => {
    const { recordId, photo } = await inspectionWithPhoto(photoInFirstRow);

    await update("inspection", recordId, { checks: photoInSecondRow(photo) }, uploader);
    expect(await downloadStatus(otherInspector, photo)).toBe(200);
  });
});

describe("a file sub-field read by role only", () => {
  const sheetsFor = (scan: string) => [
    { note: "first", scans: [] },
    { note: "second", scans: [scan] },
  ];

  async function shiftWithScan(): Promise<{ recordId: string; scan: string }> {
    const scan = await upload({ entityType: "folder", fieldName: "sheets", subField: "scans" });
    const recordId = await create("folder", { title: "Shift", sheets: sheetsFor(scan) });
    return { recordId, scan };
  }

  const withoutFirstRow = (scan: string) => ({ sheets: [{ note: "second", scans: [scan] }] });

  // The hidden scan would have to change its row index, which the writer cannot do for a value he
  // may not read; without the refusal the scan would be lost.
  test("a writer who may not read it removes the row before the file: refused, the file stays readable", async () => {
    const { recordId, scan } = await shiftWithScan();

    const err = await updateErr("folder", recordId, withoutFirstRow(scan), clerk);

    expectRejected(err, "hidden_row_removed");
    expect((await detail("folder", recordId, auditor))["sheets"]).toEqual(sheetsFor(scan));
    expect(await downloadStatus(auditor, scan)).toBe(200);
  });

  test("a writer who may read it removes the row before the file: saved", async () => {
    const { recordId, scan } = await shiftWithScan();

    await update("folder", recordId, withoutFirstRow(scan), uploader);
    expect(await downloadStatus(auditor, scan)).toBe(200);
  });

  test("an empty read list is public: another writer saves an upload bound to that sub-field", async () => {
    const recordId = await create("folder", { title: "Open" });
    const target = { entityType: "folder", fieldName: "openSheets", subField: "scans" };
    const unsaved = await upload({ ...target, entityId: recordId });

    await update("folder", recordId, { openSheets: [{ scans: [unsaved] }] }, clerk);
    expect(await downloadStatus(recordReader, unsaved)).toBe(200);
  });
});

describe("the other routes that serve a file by its id apply the same rule", () => {
  const statusesOf = async (path: string) => [
    (await get(auditor, path)).status,
    (await get(recordReader, path)).status,
  ];

  test("GET /files/:id/meta", async () => {
    expect(await statusesOf(`${files.scan}/meta`)).toEqual([200, 404]);
  });

  test("GET /files/meta?ids= leaves the unreadable file out", async () => {
    const res = await get(recordReader, `meta?ids=${files.scan},${files.cover}`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { files: ReadonlyArray<{ id: string }> };
    expect(body.files.map((file) => file.id)).toEqual([files.cover]);
  });

  test("GET /files/:id/download-url", async () => {
    expect(await statusesOf(`${files.scan}/download-url`)).toEqual([200, 404]);
  });
});
