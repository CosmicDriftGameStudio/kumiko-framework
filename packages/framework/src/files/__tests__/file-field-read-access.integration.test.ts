// A record reader without read access on the file's field must not get the file through the
// file routes: the field is stripped from the record, so its file stays closed too. Real stack,
// real HTTP calls.

import { beforeAll, describe, expect, test } from "bun:test";
import { colleagueOf, userOfNewTenant } from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import {
  createEmbeddedField,
  createEmbeddedListField,
  createEntity,
  createFileField,
  createFilesField,
  defineFeature,
  from,
  type SessionUser,
} from "../../engine/index.ts";
import { filesStage, PDF_TEXT, pdfFile, requiredText } from "./files-stage.ts";

const FIELD_READERS = ["Admin", "Auditor"];
const restrictedFieldAccess = { read: FIELD_READERS, write: ["Admin"] };
const businessData = { personal: false, reason: "is_business_data" } as const;

const dossierEntity = createEntity({
  name: "dossier",
  table: "field_read_dossiers",
  fields: {
    title: requiredText,
    scan: createFileField({ access: restrictedFieldAccess }),
    docs: createFilesField({ access: restrictedFieldAccess }),
    cover: createFileField(),
    checks: createEmbeddedListField(
      { photos: { type: "files", access: restrictedFieldAccess }, sketches: { type: "files" } },
      businessData,
    ),
  },
});

const sealedEntity = createEntity({
  name: "sealed",
  table: "field_read_sealed",
  attachedFileAccess: "record-only",
  fields: {
    title: requiredText,
    scan: createFileField({ access: restrictedFieldAccess }),
  },
});

const surveyEntity = createEntity({
  name: "survey",
  table: "field_read_surveys",
  fields: {
    title: requiredText,
    check: createEmbeddedField(
      { photos: { type: "files", access: restrictedFieldAccess }, sketches: { type: "files" } },
      businessData,
    ),
  },
});

// Each check row is read by its own inspector, so the row decides who reads its photos.
const inspectionEntity = createEntity({
  name: "inspection",
  table: "field_read_inspections",
  fields: {
    title: requiredText,
    checks: createEmbeddedListField(
      {
        inspector: { type: "text" },
        photos: {
          type: "files",
          access: { read: { Admin: "all", Clerk: from("user:id", "inspector") } },
        },
      },
      businessData,
    ),
  },
});

// Read by role only, so every row of the list has the same readers.
const folderEntity = createEntity({
  name: "folder",
  table: "field_read_folders",
  fields: {
    title: requiredText,
    sheets: createEmbeddedListField(
      { note: { type: "text" }, scans: { type: "files", access: { read: FIELD_READERS } } },
      businessData,
    ),
    openSheets: createEmbeddedListField(
      { scans: { type: "files", access: { read: [] } } },
      businessData,
    ),
  },
});

const RECORD_READERS = { access: { roles: ["Admin", "User", "Auditor", "TenantAdmin"] } } as const;
const RECORD_WRITERS = { access: { roles: ["Admin", "Clerk", "TenantAdmin"] } } as const;

const fieldReadFeature = defineFeature("field-read", (r) => {
  const access = { write: RECORD_WRITERS, read: RECORD_READERS };
  r.crud(dossierEntity, access);
  r.crud(sealedEntity, access);
  r.crud(inspectionEntity, access);
  r.crud(surveyEntity, access);
  r.crud(folderEntity, access);
  r.writeHandler({
    name: "dossier:update-as-admin",
    schema: z.record(z.string(), z.unknown()),
    access: RECORD_WRITERS.access,
    escapeHatch: { reason: "edits a dossier for a clerk", grants: ["systemIdentity"] },
    handler: ({ payload }, ctx) =>
      ctx.dispatch.writeAs(uploader, "field-read:write:dossier:update", payload),
  });
});

const uploader = userOfNewTenant(["Admin"]);
const auditor = colleagueOf(uploader, ["Auditor"]);
const recordReader = colleagueOf(uploader, ["User"]);
const tenantAdmin = colleagueOf(uploader, ["TenantAdmin"]);
// Writes the record and its open fields, but may not read the restricted ones.
const clerk = colleagueOf(uploader, ["User", "Clerk"]);
const otherInspector = colleagueOf(uploader, ["User", "Clerk"]);
const otherTenantAdmin = userOfNewTenant(["Admin"]);

let dossierId: string;
const files = { scan: "", docsA: "", docsB: "", cover: "", photo: "", sealedScan: "" };

const stage = filesStage({ features: [fieldReadFeature] });
const dossiers = stage.records("field-read", "dossier");
const inspections = stage.records("field-read", "inspection");
const folders = stage.records("field-read", "folder");

/** Uploads a PDF meant for a field; `checks.photos` names an embedded file sub-field. */
function upload(entityType: string, field: string, entityId?: string): Promise<string> {
  const [fieldName = "", subField] = field.split(".");
  return stage.upload(uploader, pdfFile(), {
    entityType,
    fieldName,
    ...(subField && { subField }),
    ...(entityId && { entityId }),
  });
}

const downloadStatus = async (user: SessionUser, fileRefId: string) =>
  (await stage.request(user, fileRefId)).status;

function expectRejected(err: Awaited<ReturnType<typeof dossiers.updateErr>>, reason: string): void {
  expect(err.code).toBe("validation_error");
  expect(JSON.stringify(err.details)).toContain(reason);
}

beforeAll(async () => {
  files.scan = await upload("dossier", "scan");
  files.docsA = await upload("dossier", "docs");
  files.docsB = await upload("dossier", "docs");
  files.cover = await upload("dossier", "cover");
  files.photo = await upload("dossier", "checks.photos");
  dossierId = await dossiers.create(uploader, {
    title: "Roof",
    scan: files.scan,
    docs: [files.docsA, files.docsB],
    cover: files.cover,
    checks: [{ photos: [files.photo] }],
  });

  files.sealedScan = await upload("sealed", "scan");
  await stage
    .records("field-read", "sealed")
    .create(uploader, { title: "Sealed", scan: files.sealedScan });
});

describe("file download honours the read access of the file's field", () => {
  test("the record reader sees the record, but not the restricted fields", async () => {
    const record = await dossiers.detail(recordReader, dossierId);
    expect(record["title"]).toBe("Roof");
    expect(record["cover"]).toBe(files.cover);
    expect(record["scan"]).toBeUndefined();
    expect(record["docs"]).toBeUndefined();
    expect(record["checks"]).toEqual([{}]);
  });

  test("a caller who may read the field gets the file", async () => {
    const res = await stage.request(auditor, files.scan);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe(PDF_TEXT);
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

  test("a files field opens each file to the field reader only", async () => {
    expect(await stage.statuses(files.docsA, auditor, recordReader)).toEqual([200, 404]);
    expect(await stage.statuses(files.docsB, auditor, recordReader)).toEqual([200, 404]);
  });

  test("an embedded file sub-field with its own read access", async () => {
    expect(await stage.statuses(files.photo, auditor, recordReader)).toEqual([200, 404]);
  });

  test("record-only entity: the field rule applies to the privileged role as well", async () => {
    const users = [auditor, tenantAdmin, recordReader];
    expect(await stage.statuses(files.sealedScan, ...users)).toEqual([200, 404, 404]);
  });
});

// The earlier probe uploaded without a target field and then saved the id into the record.
describe("an upload without a target field stays unbound after the save", () => {
  test("no record reader gets it, whatever the field rule says", async () => {
    const unbound = await stage.upload(uploader, pdfFile());
    await dossiers.create(uploader, { title: "Probe", scan: unbound });
    expect(await stage.fileRow(unbound)).toMatchObject({
      entityType: null,
      entityId: null,
      fieldName: null,
    });
    const users = [auditor, recordReader, uploader];
    expect(await stage.statuses(unbound, ...users)).toEqual([404, 404, 200]);
  });
});

// A save may move an id between the record's own file fields while file_refs.fieldName stays at
// the field it was uploaded for, so the decision follows the field that holds the file now.
describe("a file moved to another field of the record", () => {
  async function createAndMove(
    from: "scan" | "cover",
    to: "scan" | "cover",
  ): Promise<{ fileRefId: string; recordId: string }> {
    const fileRefId = await upload("dossier", from);
    const recordId = await dossiers.create(uploader, { title: "Moved", [from]: fileRefId });
    await dossiers.update(uploader, recordId, { [from]: null, [to]: fileRefId });
    expect((await stage.fileRow(fileRefId))?.fieldName).toBe(from);
    return { fileRefId, recordId };
  }

  test("from an unrestricted into a restricted field: closed for the record reader", async () => {
    const { fileRefId, recordId } = await createAndMove("cover", "scan");
    const record = await dossiers.detail(recordReader, recordId);
    expect(record["cover"]).toBeNull();
    expect(record["scan"]).toBeUndefined();
    expect(await stage.statuses(fileRefId, recordReader, auditor)).toEqual([404, 200]);
  });

  test("from a restricted into an unrestricted field: open to every record reader", async () => {
    const { fileRefId, recordId } = await createAndMove("scan", "cover");
    const record = await dossiers.detail(recordReader, recordId);
    expect(record["cover"]).toBe(fileRefId);
    expect(await stage.statuses(fileRefId, recordReader, auditor)).toEqual([200, 200]);
  });
});

// The field that holds a file decides who reads it, so naming a restricted field's file in an open
// field would hand it to every record reader. Only a writer who may read the source may move it.
describe("a writer who may not read a field cannot move its file into an open one", () => {
  async function restrictedDossier(): Promise<{
    recordId: string;
    scan: string;
    docs: string;
    photo: string;
  }> {
    const scan = await upload("dossier", "scan");
    const docs = await upload("dossier", "docs");
    const photo = await upload("dossier", "checks.photos");
    const recordId = await dossiers.create(uploader, {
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

      const err = await dossiers.updateErr(clerk, dossier.recordId, { cover: fileRefId });

      expectRejected(err, "invalid_element");
      expect((await dossiers.detail(recordReader, dossier.recordId))["cover"]).toBeNull();
      expect(await downloadStatus(recordReader, fileRefId)).toBe(404);
    },
  );

  test("through a handler that hands on the result of an admin's update: rejected", async () => {
    const { recordId, scan } = await restrictedDossier();
    const payload = { id: recordId, version: 1, changes: { cover: scan } };

    const err = await stage.stack.http.writeErr(
      "field-read:write:dossier:update-as-admin",
      payload,
      clerk,
    );

    expectRejected(err, "invalid_element");
    expect(await downloadStatus(recordReader, scan)).toBe(404);
  });

  test("from a restricted embedded sub-field into an open sibling: rejected", async () => {
    const dossier = await restrictedDossier();
    const checks = [{ photos: [dossier.photo], sketches: [dossier.photo] }];

    const err = await dossiers.updateErr(clerk, dossier.recordId, { checks });

    expectRejected(err, "invalid_element");
    expect(await downloadStatus(recordReader, dossier.photo)).toBe(404);
  });

  // Uploaded straight onto the record for the restricted field and not saved into it yet: no field
  // holds it, so the record shows it to nobody but the uploader and privileged roles.
  test("from an upload bound to the restricted field but not saved yet: rejected", async () => {
    const { recordId } = await restrictedDossier();
    const unsaved = await upload("dossier", "scan", recordId);

    const err = await dossiers.updateErr(clerk, recordId, { cover: unsaved });

    expectRejected(err, "invalid_element");
    expect(await downloadStatus(recordReader, unsaved)).toBe(404);
  });

  // file_refs keeps only the top-level field, so the sub-field of such an upload is unknown.
  test.each([
    [
      "an open sibling in the list",
      "dossier",
      "checks.photos",
      (id: string) => ({ checks: [{ sketches: [id] }] }),
    ],
    ["an open top-level field", "dossier", "checks.photos", (id: string) => ({ cover: id })],
    [
      "an open sibling in a single embedded object",
      "survey",
      "check.photos",
      (id: string) => ({ check: { sketches: [id] } }),
    ],
  ] as const)(
    "from an upload bound to a restricted file sub-field into %s: rejected",
    async (_name, entityType, field, changesNaming) => {
      const records = stage.records("field-read", entityType);
      const recordId = await records.create(uploader, { title: "Bound" });
      const unsaved = await upload(entityType, field, recordId);
      expect(await downloadStatus(recordReader, unsaved)).toBe(404);

      const err = await records.updateErr(clerk, recordId, changesNaming(unsaved));

      expectRejected(err, "invalid_element");
      expect(await downloadStatus(recordReader, unsaved)).toBe(404);
    },
  );

  test("the uploader still saves his upload bound to a restricted file sub-field", async () => {
    const recordId = await dossiers.create(uploader, { title: "Bound" });
    const unsaved = await upload("dossier", "checks.photos", recordId);

    await dossiers.update(uploader, recordId, { checks: [{ photos: [unsaved] }] });
    expect(await stage.statuses(unsaved, auditor, recordReader)).toEqual([200, 404]);
  });

  // The privileged role downloads the file, but the move would open it to every record reader.
  test("a privileged writer without the field rule is rejected as well", async () => {
    const dossier = await restrictedDossier();
    expect(await downloadStatus(tenantAdmin, dossier.scan)).toBe(200);

    const err = await dossiers.updateErr(tenantAdmin, dossier.recordId, { cover: dossier.scan });

    expect(err.code).toBe("validation_error");
    expect(await downloadStatus(recordReader, dossier.scan)).toBe(404);
  });

  test("the same writer keeps saving the open field's own file", async () => {
    const cover = await upload("dossier", "cover");
    const recordId = await dossiers.create(uploader, { title: "Open", cover });

    await dossiers.update(clerk, recordId, { title: "Open again", cover });
    expect(await dossiers.detail(uploader, recordId)).toMatchObject({ title: "Open again", cover });
  });
});

// A sub-field rule that reads its own row decides per row, so all rows share the sub-field but a
// row the writer may not read is a source of its own.
describe("a writer cannot move a file from a list row he may not read into one he may", () => {
  const row = (inspector: string, ...photos: string[]) => ({ inspector, photos });

  async function inspectionWithPhoto(
    checksFor: (photo: string) => ReturnType<typeof row>[],
  ): Promise<{ recordId: string; photo: string }> {
    const photo = await upload("inspection", "checks.photos");
    const recordId = await inspections.create(uploader, {
      title: "Rows",
      checks: checksFor(photo),
    });
    return { recordId, photo };
  }

  const inspectionWithForeignPhoto = () =>
    inspectionWithPhoto((photo) => [row(clerk.id), row("someone-else", photo)]);

  test("copying the photo into the writer's own row is rejected", async () => {
    const { recordId, photo } = await inspectionWithForeignPhoto();
    expect(await downloadStatus(clerk, photo)).toBe(404);
    const checks = [row(clerk.id, photo), row("someone-else", photo)];

    const err = await inspections.updateErr(clerk, recordId, { checks });

    expectRejected(err, "invalid_element");
    expect(await downloadStatus(clerk, photo)).toBe(404);
  });

  test("leaving the photo in its row still saves", async () => {
    const { recordId, photo } = await inspectionWithForeignPhoto();
    const checks = [row(clerk.id), row("someone-else", photo)];

    await inspections.update(clerk, recordId, { checks });
    expect(await downloadStatus(clerk, photo)).toBe(404);
  });

  const photoInFirstRow = (photo: string) => [row("someone-else", photo), row(otherInspector.id)];
  const photoInSecondRow = (photo: string) => [row("someone-else"), row(otherInspector.id, photo)];

  // Rows have no stable id, so a file the writer may not read keeps its row index.
  test("moving the photo between two rows the writer may not read is rejected", async () => {
    const { recordId, photo } = await inspectionWithPhoto(photoInFirstRow);
    expect(await downloadStatus(otherInspector, photo)).toBe(404);
    const changes = { checks: photoInSecondRow(photo) };

    const err = await inspections.updateErr(clerk, recordId, changes);

    expectRejected(err, "hidden_row_changed");
    const record = await inspections.detail(uploader, recordId);
    expect(record["checks"]).toEqual(photoInFirstRow(photo));
    expect(await downloadStatus(otherInspector, photo)).toBe(404);
  });

  test("a writer who may read the photo still moves it between rows", async () => {
    const { recordId, photo } = await inspectionWithPhoto(photoInFirstRow);

    await inspections.update(uploader, recordId, { checks: photoInSecondRow(photo) });
    expect(await downloadStatus(otherInspector, photo)).toBe(200);
  });
});

describe("a file sub-field read by role only", () => {
  const sheetsFor = (scan: string) => [
    { note: "first", scans: [] },
    { note: "second", scans: [scan] },
  ];

  async function shiftWithScan(): Promise<{ recordId: string; scan: string }> {
    const scan = await upload("folder", "sheets.scans");
    const recordId = await folders.create(uploader, { title: "Shift", sheets: sheetsFor(scan) });
    return { recordId, scan };
  }

  const withoutFirstRow = (scan: string) => ({ sheets: [{ note: "second", scans: [scan] }] });

  // The hidden scan would have to change its row index, which the writer cannot do for a value he
  // may not read; without the refusal the scan would be lost.
  test("a writer who may not read it cannot remove the row before the file", async () => {
    const { recordId, scan } = await shiftWithScan();

    const err = await folders.updateErr(clerk, recordId, withoutFirstRow(scan));

    expectRejected(err, "hidden_row_removed");
    expect((await folders.detail(auditor, recordId))["sheets"]).toEqual(sheetsFor(scan));
    expect(await downloadStatus(auditor, scan)).toBe(200);
  });

  test("a writer who may read it removes the row before the file: saved", async () => {
    const { recordId, scan } = await shiftWithScan();

    await folders.update(uploader, recordId, withoutFirstRow(scan));
    expect(await downloadStatus(auditor, scan)).toBe(200);
  });

  test("an empty read list is public: another writer saves a bound upload", async () => {
    const recordId = await folders.create(uploader, { title: "Open" });
    const unsaved = await upload("folder", "openSheets.scans", recordId);

    await folders.update(clerk, recordId, { openSheets: [{ scans: [unsaved] }] });
    expect(await downloadStatus(recordReader, unsaved)).toBe(200);
  });
});

describe("the other routes that serve a file by its id apply the same rule", () => {
  test("GET /files/:id/meta", async () => {
    expect(await stage.statuses(`${files.scan}/meta`, auditor, recordReader)).toEqual([200, 404]);
  });

  test("GET /files/meta?ids= leaves the unreadable file out", async () => {
    const res = await stage.request(recordReader, `meta?ids=${files.scan},${files.cover}`);
    expect(res.status).toBe(200);
    expect((await res.json()).files).toEqual([expect.objectContaining({ id: files.cover })]);
  });

  test("GET /files/:id/download-url", async () => {
    expect(await stage.statuses(`${files.scan}/download-url`, auditor, recordReader)).toEqual([
      200, 404,
    ]);
  });
});
