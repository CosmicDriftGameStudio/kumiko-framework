// Uploads into a files field of an actionForm: the file is pending under the screen's qualified
// name until the form's handler binds it.

import { describe, expect, test } from "bun:test";
import { userOfNewTenant } from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import {
  createEntity,
  createFileField,
  createFilesField,
  defineFeature,
} from "../../engine/index.ts";
import { createTestUser, testTenantId } from "../../seeding/seed-users.ts";
import { bindPendingFileRef } from "../bind-pending-file-refs.ts";
import {
  filesStage,
  NOTHING_STORED,
  paddedPdf,
  pdfFile,
  plainText,
  pngFile,
} from "./files-stage.ts";

const FORM = "formprobe:screen:submit-form";
const docsOf = (actionForm: string) => ({ actionForm, fieldName: "docs" });
const PENDING = { entityType: FORM, fieldName: "docs", entityId: null };
const accepted = async () => ({ isSuccess: true as const, data: {} });

const probeFeature = defineFeature("formprobe", (r) => {
  r.entity(
    createEntity({
      name: "doc",
      table: "form_probe_docs",
      fields: { copy: createFileField({ accept: ["pdf"] }) },
    }),
  );
  r.writeHandler({
    name: "submit",
    schema: z.object({}),
    access: { roles: ["Admin"] },
    handler: accepted,
  });
  r.writeHandler({
    name: "contact",
    schema: z.object({}),
    access: { roles: ["anonymous"] },
    handler: accepted,
  });
  r.writeHandler({
    name: "bind-copy",
    schema: z.object({ fileRefId: z.string(), entityId: z.string() }),
    access: { roles: ["Admin"] },
    handler: async ({ payload, user }, ctx) => {
      const outcome = await bindPendingFileRef({
        ...payload,
        entityName: FORM,
        fieldName: "docs",
        bindTo: { entityName: "doc", fieldName: "copy" },
        registry: ctx.registry,
        user,
        db: ctx.db,
      });
      return { isSuccess: true as const, data: { outcome } };
    },
  });
  r.screen({
    id: "submit-form",
    type: "actionForm",
    dormant: true,
    handler: "formprobe:write:submit",
    fields: {
      docs: createFilesField({ accept: ["pdf", "png"], maxCount: 3 }),
      big: createFilesField({ accept: ["pdf"], maxSize: "200kb" }),
      note: plainText,
    },
    layout: { sections: [{ fields: ["docs", "big", "note"] }] },
  });
  r.screen({
    id: "staff-form",
    type: "actionForm",
    dormant: true,
    handler: "formprobe:write:submit",
    access: { roles: ["SystemAdmin"] },
    fields: { docs: createFilesField({ accept: ["pdf"] }) },
    layout: { sections: [{ fields: ["docs"] }] },
  });
  r.screen({
    id: "contact-form",
    type: "actionForm",
    dormant: true,
    handler: "formprobe:write:contact",
    fields: { docs: createFilesField({ accept: ["pdf"] }) },
    layout: { sections: [{ fields: ["docs"] }] },
  });
  r.screen({
    id: "plain",
    type: "custom",
    dormant: true,
    renderer: { react: { __component: "plain" } },
  });
});

const anonymousTenant = testTenantId(1);
const files = filesStage({
  features: [probeFeature],
  routes: { maxUploadSize: "1kb" },
  anonymousAccess: { defaultTenantId: anonymousTenant },
});

describe("upload with actionForm", () => {
  test("is stored pending under the screen, without the screen in the storage key", async () => {
    const { id, storageKey } = await files.uploaded(
      userOfNewTenant(["Admin"]),
      pdfFile(),
      docsOf(FORM),
    );
    expect(storageKey).toContain("action-form");
    expect(storageKey).not.toContain("formprobe");
    expect(await files.fileRow(id)).toMatchObject(PENDING);
  });

  // A React Native client percent-encodes the multipart file name.
  test.each([
    [{ fileName: "Bericht 07.12.pdf" }, "Bericht 07.12.pdf"],
    [{ fileName: "" }, "Bericht%2007.12.pdf"],
    [{}, "Bericht%2007.12.pdf"],
  ])("with the fields %j the file is named %s", async (fields, fileName) => {
    const user = userOfNewTenant(["Admin"]);
    const id = await files.upload(user, pdfFile("Bericht%2007.12.pdf"), {
      ...docsOf(FORM),
      ...fields,
    });
    const meta = await files.request(user, `${id}/meta`);
    expect(meta.status).toBe(200);
    expect((await meta.json()).fileName).toBe(fileName);
  });

  test("a field maxSize above the default passes the body limit", async () => {
    const scan = pdfFile("scan.pdf", paddedPdf(150 * 1024));
    const admin = userOfNewTenant(["Admin"]);
    const body = await files.uploaded(admin, scan, { actionForm: FORM, fieldName: "big" });
    expect(body.size).toBe(scan.size);
  });

  const onForm = (fieldName: string) => ({ actionForm: FORM, fieldName });
  test.each<[string, number, Record<string, string>, File]>([
    ["a file above maxSize", 400, onForm("docs"), pdfFile("big.pdf", paddedPdf(2048))],
    ["a type the field does not accept", 400, onForm("big"), pngFile()],
    ["content that is no pdf", 400, onForm("docs"), pdfFile("fake.pdf", "plain text, not a pdf")],
    ["an unknown screen", 400, docsOf("formprobe:screen:missing"), pdfFile()],
    ["a screen that is no actionForm", 400, docsOf("formprobe:screen:plain"), pdfFile()],
    ["a field that holds no file", 400, onForm("note"), pdfFile()],
    ["an unknown field", 400, onForm("nope"), pdfFile()],
    ["no field", 400, { actionForm: FORM }, pdfFile()],
    ["a malformed screen name", 400, docsOf("not a qn"), pdfFile()],
    ["an entityType as well", 400, { ...docsOf(FORM), entityType: "doc" }, pdfFile()],
    [
      "an entity and its id as well",
      400,
      { ...docsOf(FORM), entityType: "doc", entityId: crypto.randomUUID() },
      pdfFile(),
    ],
    ["a screen closed to the caller", 403, docsOf("formprobe:screen:staff-form"), pdfFile()],
  ])("refuses %s with %i and stores nothing", async (_name, status, fields, file) => {
    const user = userOfNewTenant(["Admin"]);
    expect((await files.post(user, file, fields)).status).toBe(status);
    expect(await files.stored(user)).toEqual(NOTHING_STORED);
  });

  test("a caller without access to the form's handler: 403 and nothing is stored", async () => {
    const user = userOfNewTenant(["User"]);
    expect((await files.post(user, pdfFile(), docsOf(FORM))).status).toBe(403);
    expect(await files.stored(user)).toEqual(NOTHING_STORED);
  });

  // The form itself is open to anonymous visitors, uploading is not.
  test.each([
    ["the open form", docsOf("formprobe:screen:contact-form")],
    ["no target", {}],
    ["a record", { entityType: "doc", entityId: crypto.randomUUID(), fieldName: "copy" }],
  ])("an anonymous upload to %s: 401 sign_in_required", async (_name, fields) => {
    const response = await files.post(undefined, pdfFile(), fields);
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({
      error: "unauthenticated: sign in to upload files",
      code: "sign_in_required",
    });
    const visitor = createTestUser({ id: 1, tenantId: anonymousTenant, roles: ["anonymous"] });
    expect(await files.stored(visitor)).toEqual(NOTHING_STORED);
  });
});

describe("bindPendingFileRef with bindTo", () => {
  const BIND = "formprobe:write:bind-copy";

  test("moves the upload onto the field of the target entity", async () => {
    const user = userOfNewTenant(["Admin"]);
    const fileRefId = await files.upload(user, pdfFile(), docsOf(FORM));
    const entityId = crypto.randomUUID();

    const answer = await files.stack.http.writeOk(BIND, { fileRefId, entityId }, user);

    expect(answer).toEqual({ outcome: "bound" });
    const bound = { entityType: "doc", fieldName: "copy", entityId };
    expect(await files.fileRow(fileRefId)).toMatchObject(bound);
  });

  test("a target stricter than the form field refuses the upload", async () => {
    const user = userOfNewTenant(["Admin"]);
    const fileRefId = await files.upload(user, pngFile(), docsOf(FORM));
    const payload = { fileRefId, entityId: crypto.randomUUID() };

    const error = await files.stack.http.writeErr(BIND, payload, user);

    expect(error.code).toBe("unprocessable");
    expect(await files.fileRow(fileRefId)).toMatchObject(PENDING);
  });
});
