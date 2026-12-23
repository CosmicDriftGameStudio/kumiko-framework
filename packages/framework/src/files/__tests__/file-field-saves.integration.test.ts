// Saving file ids into the file fields of a record: which ids a save accepts, and that it binds the
// file to the record.

import { describe, expect, test } from "bun:test";
import { colleagueOf, userOfNewTenant } from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { createEventStoreExecutor } from "../../db/event-store-executor.ts";
import { buildEntityTable } from "../../db/table-builder.ts";
import {
  createEntity,
  createFileField,
  createFilesField,
  createImageField,
  createImagesField,
  defineFeature,
  type SessionUser,
} from "../../engine/index.ts";
import { createSystemUser } from "../../engine/system-user.ts";
import {
  filesStage,
  NONEXISTENT_ID,
  PDF_TEXT,
  pdfFile,
  pngFile,
  requiredText,
} from "./files-stage.ts";

const documentEntity = createEntity({
  name: "document",
  table: "field_save_documents",
  fields: {
    title: requiredText,
    attachment: createFileField(),
    alt: createFileField(),
    cover: createImageField(),
    photos: createImagesField(),
    docs: createFilesField(),
    cappedDocs: createFilesField({ maxCount: 2 }),
  },
});

const saves = defineFeature("saves", (r) => {
  const executor = createEventStoreExecutor(buildEntityTable(documentEntity), documentEntity, {
    entityName: "document",
  });
  const writers = { access: { roles: ["Admin", "SystemAdmin"] } };
  r.crud(documentEntity, { write: writers, read: { access: { roles: ["Admin", "User"] } } });
  r.writeHandler({
    ...writers,
    name: "document:attach",
    schema: z.object({ id: z.uuid(), version: z.number(), attachment: z.string() }),
    handler: async ({ payload: { attachment, ...record }, user }, ctx) =>
      executor.update({ ...record, changes: { attachment } }, user, ctx.db),
  });
  // A file picked in this footer form uploads as the field of its `uploadEntity`.
  r.screen({
    id: "document-detail",
    type: "projectionDetail",
    dormant: true,
    query: "saves:query:document:detail",
    layout: {
      sections: [
        { title: "Facts", fields: ["title"] },
        {
          kind: "writeForm",
          placement: "footer",
          uploadEntity: "document",
          fieldDefs: { attachment: createFileField() },
          fields: ["attachment"],
          actions: [{ id: "attach", label: "Attach", handler: "saves:write:document:attach" }],
        },
      ],
    },
  });
});

const files = filesStage({ features: [saves] });
const documents = files.records("saves", "document");
const newAdmin = () => userOfNewTenant(["Admin"]);
const ATTACHMENT = { entityType: "document", fieldName: "attachment" };

async function uploads(user: SessionUser, count: number): Promise<string[]> {
  const ids: string[] = [];
  for (let index = 0; index < count; index++) ids.push(await files.upload(user, pdfFile()));
  return ids;
}
const boundTo = async (fileRefId: string) => (await files.fileRow(fileRefId))?.entityId;

describe("the ids of a record's file fields", () => {
  test("single fields come back as saved, and an update swaps them", async () => {
    const admin = newAdmin();
    const [attachment, replacement] = await uploads(admin, 2);
    const cover = await files.upload(admin, pngFile());

    const id = await documents.create(admin, { title: "Annual report", attachment, cover });

    expect(await documents.detail(admin, id)).toMatchObject({
      id,
      title: "Annual report",
      attachment,
      cover,
    });
    await documents.update(admin, id, { attachment: replacement });
    expect(await documents.detail(admin, id)).toMatchObject({ attachment: replacement, cover });
  });

  test("lists keep the saved order; an update adds, drops and reorders", async () => {
    const admin = newAdmin();
    const [first, second, third, doc, addedDoc] = await uploads(admin, 5);
    const photos = [first, second];
    const id = await documents.create(admin, { title: "Gallery", photos, docs: [doc] });
    expect(await documents.detail(admin, id)).toMatchObject({
      photos,
      docs: [doc],
      cappedDocs: [],
    });

    const changes = { photos: [third, first], docs: [doc, addedDoc] };
    await documents.update(admin, id, changes);

    expect(await documents.detail(admin, id)).toMatchObject(changes);
  });

  test("maxCount is the most a files field takes", async () => {
    const admin = newAdmin();
    const ids = await uploads(admin, 3);
    const error = await documents.createErr(admin, { title: "Too many", cappedDocs: ids });
    expect(error.code).toBe("validation_error");
    await documents.create(admin, { title: "At the cap", cappedDocs: ids.slice(0, 2) });
  });

  test("a file moved to another field and later removed there is disposed", async () => {
    const admin = newAdmin();
    const attachment = await files.upload(admin, pdfFile(), ATTACHMENT);
    const id = await documents.create(admin, { title: "Moved", attachment });

    await documents.update(admin, id, { attachment: null, docs: [attachment] });
    expect(await files.statuses(attachment, admin)).toEqual([200]);

    await documents.update(admin, id, { docs: [] }, 2);
    expect(await files.statuses(attachment, admin)).toEqual([404]);
  });
});

describe("a save refuses an id the writer may not use", () => {
  test.each([
    ["another tenant's file", () => files.upload(newAdmin(), pdfFile())],
    ["an id that does not exist", async () => NONEXISTENT_ID],
    ["a malformed id", async () => "not-a-uuid"],
  ])("%s: on create and update, single and in a list", async (_name, unusableId) => {
    const admin = newAdmin();
    const [own] = await uploads(admin, 1);
    const id = await documents.create(admin, { title: "Keep", attachment: own, docs: [own] });
    const unusable = await unusableId();

    for (const values of [{ attachment: unusable }, { docs: [own, unusable] }]) {
      const onCreate = await documents.createErr(admin, { title: "Steal", ...values });
      const onUpdate = await documents.updateErr(admin, id, values);
      expect([onCreate.code, onUpdate.code]).toEqual(["validation_error", "validation_error"]);
    }

    const list = await files.stack.http.queryOk<{ rows: unknown[] }>(
      "saves:query:document:list",
      {},
      admin,
    );
    expect(list.rows).toEqual([expect.objectContaining({ id, attachment: own, docs: [own] })]);
  });

  test("the error does not tell whether the id exists in another tenant", async () => {
    const admin = newAdmin();
    const foreign = await files.upload(newAdmin(), pdfFile());
    const foreignError = await documents.createErr(admin, { title: "x", attachment: foreign });
    const missingError = await documents.createErr(admin, {
      title: "x",
      attachment: NONEXISTENT_ID,
    });
    expect(foreignError.details).toEqual(missingError.details);
    expect(JSON.stringify(foreignError)).not.toContain(foreign);
  });

  test("a system user cannot use a user's pending upload, its uploader can", async () => {
    const admin = newAdmin();
    const [attachment] = await uploads(admin, 1);
    const systemUser = createSystemUser(admin.tenantId, ["SystemAdmin"]);
    const values = { title: "By job", attachment };

    const result = await files.stack.dispatcher.write(
      "saves:write:document:create",
      values,
      systemUser,
    );

    expect(result.isSuccess).toBe(false);
    await documents.create(admin, values);
  });
});

describe("a saved file belongs to its record", () => {
  async function documentWithFile() {
    const admin = newAdmin();
    const attachment = await files.upload(admin, pdfFile(), ATTACHMENT);
    expect(await boundTo(attachment)).toBeNull();
    const id = await documents.create(admin, { title: "A", attachment });
    expect(await boundTo(attachment)).toBe(id);
    return { admin, id, attachment };
  }

  test("another record cannot name it: invalid_element, and it stays where it is", async () => {
    const { admin, id, attachment } = await documentWithFile();
    const otherId = await documents.create(admin, { title: "B" });

    const errors = [
      await documents.createErr(admin, { title: "C", attachment }),
      await documents.updateErr(admin, otherId, { alt: attachment }),
      await documents.updateErr(admin, otherId, { docs: [attachment] }),
    ];

    for (const error of errors) {
      expect(error.code).toBe("validation_error");
      expect(JSON.stringify(error.details)).toContain("invalid_element");
      expect(JSON.stringify(error)).not.toContain(id);
    }
    expect(await boundTo(attachment)).toBe(id);
  });

  test.each([
    ["repeat its id", (attachment: string) => ({ attachment, title: "A2" })],
    ["name it in another field", (attachment: string) => ({ alt: attachment })],
  ])("the record itself may %s", async (_name, changesFor) => {
    const { admin, id, attachment } = await documentWithFile();
    await documents.update(admin, id, changesFor(attachment));
    expect(await boundTo(attachment)).toBe(id);
  });

  test("saved by a detail screen's footer form, it opens to the record's readers", async () => {
    const admin = newAdmin();
    const reader = colleagueOf(admin, ["User"]);
    const attachment = await files.upload(admin, pdfFile(), ATTACHMENT);
    const id = await documents.create(admin, { title: "Roof" });
    expect(await files.statuses(attachment, reader)).toEqual([404]);

    const payload = { id, version: 1, attachment };
    await files.stack.http.writeOk("saves:write:document:attach", payload, admin);

    expect(await files.fileRow(attachment)).toMatchObject({ ...ATTACHMENT, entityId: id });
    const download = await files.request(reader, attachment);
    expect(download.status).toBe(200);
    expect(await download.text()).toBe(PDF_TEXT);
  });
});
