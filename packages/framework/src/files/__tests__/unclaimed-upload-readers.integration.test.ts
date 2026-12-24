// unclaimedUploadReaders: roles that may read uploads without a target field, as in an inbox.

import { describe, expect, test } from "bun:test";
import { colleagueOf, userOfNewTenant } from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { createEntity, createFileField, defineFeature } from "../../engine/index.ts";
import { createSystemUser, SYSTEM_ROLE } from "../../engine/system-user.ts";
import { createFileRefFromBytes } from "../create-file-ref-from-bytes.ts";
import { filesStage, PDF_TEXT, pdfFile, requiredText, textBytes } from "./files-stage.ts";

const inboxFeature = defineFeature("inbox", (r) => {
  const readers = ["Admin", "User", "SystemAdmin"];
  // A Clerk creates notes but does not read other people's: their files must not leak to the role.
  r.crud(
    createEntity({
      name: "note",
      table: "unclaimed_notes",
      fields: { title: requiredText, attachment: createFileField() },
    }),
    { write: { access: { roles: [...readers, "Clerk"] } }, read: { access: { roles: readers } } },
  );
  // Like a rendered letter: it has no target field either, but nobody uploaded it.
  r.writeHandler({
    name: "render",
    schema: z.object({}),
    access: { roles: [SYSTEM_ROLE] },
    handler: (_event, ctx) =>
      createFileRefFromBytes(ctx, {
        fileName: "rendered.pdf",
        mimeType: "application/pdf",
        data: textBytes(PDF_TEXT),
      }),
  });
});

const NOTE_FIELD = { entityType: "note", fieldName: "attachment" };
const withReaders = filesStage({
  features: [inboxFeature],
  routes: { unclaimedUploadReaders: ["Clerk"] },
  provider: (storage) => ({
    ...storage,
    getSignedUrl: async (key) => `https://files.example.test/${key}`,
  }),
});
const withoutReaders = filesStage({ features: [inboxFeature] });
const notes = withReaders.records("inbox", "note");

/** An uploader, a clerk of the same tenant and one of another. */
function people() {
  const uploader = userOfNewTenant(["User"]);
  return {
    uploader,
    clerk: colleagueOf(uploader, ["Clerk"]),
    foreignClerk: userOfNewTenant(["Clerk"]),
  };
}

describe("unclaimedUploadReaders", () => {
  test("the role reads an upload without a target, nobody else does", async () => {
    const { uploader, clerk, foreignClerk } = people();
    const id = await withReaders.upload(uploader, pdfFile());
    const readers = [uploader, clerk, colleagueOf(uploader, ["User"]), foreignClerk];

    for (const path of [id, `${id}/meta`, `${id}/download-url`]) {
      expect(await withReaders.statuses(path, ...readers)).toEqual([200, 200, 404, 404]);
    }
    const hidden = await withReaders.request(foreignClerk, id);
    expect((await hidden.json()).error).toBe("not_found");
  });

  test("the role cannot delete it", async () => {
    const { uploader, clerk } = people();
    const id = await withReaders.upload(uploader, pdfFile());
    const before = await withReaders.stored(uploader);

    expect((await withReaders.request(clerk, id, { method: "DELETE" })).status).toBe(404);

    expect(await withReaders.statuses(id, uploader)).toEqual([200]);
    expect(await withReaders.fileRow(id)).toMatchObject({ isDeleted: false });
    expect(await withReaders.stored(uploader)).toEqual(before);
  });

  test("an upload for a field stays private, before and after its record is saved", async () => {
    const { uploader, clerk } = people();
    const attachment = await withReaders.upload(uploader, pdfFile(), NOTE_FIELD);
    expect(await withReaders.statuses(attachment, clerk, uploader)).toEqual([404, 200]);

    await notes.create(uploader, { title: "Private", attachment });
    expect(await withReaders.statuses(attachment, clerk, uploader)).toEqual([404, 200]);
  });

  test("the role cannot attach the upload to a record of its own", async () => {
    const { uploader, clerk } = people();
    const attachment = await withReaders.upload(uploader, pdfFile());

    const refused = await notes.createErr(clerk, { title: "Clerk note", attachment });

    expect(refused.code).toBe("validation_error");
    expect(await withReaders.fileRow(attachment)).toMatchObject({ entityId: null });
    expect(await withReaders.statuses(attachment, uploader)).toEqual([200]);
  });

  test("a document the system generated is no inbox upload", async () => {
    const { uploader, clerk } = people();
    const system = createSystemUser(uploader.tenantId);
    const rendered = await withReaders.stack.dispatcher.write("inbox:write:render", {}, system);
    expect(rendered.isSuccess).toBe(true);
    const [id = ""] = (await withReaders.stored(uploader)).rowIds;
    const admin = colleagueOf(uploader, ["Admin"]);

    expect(await withReaders.statuses(id, clerk, admin)).toEqual([404, 200]);
    expect(await withReaders.statuses(`${id}/meta`, clerk, admin)).toEqual([404, 200]);
  });
});

test("without the option a clerk cannot read someone else's unclaimed upload", async () => {
  const { uploader, clerk } = people();
  const id = await withoutReaders.upload(uploader, pdfFile());
  expect(await withoutReaders.statuses(id, clerk, uploader)).toEqual([404, 200]);
});
