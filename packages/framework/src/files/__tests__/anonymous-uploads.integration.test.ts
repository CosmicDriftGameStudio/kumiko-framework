// Visitors without a session: where they may upload and how much, and that only the claim in the
// upload's handle lets them put the file into a record. All visitors share one user id, so
// ownership cannot rest on it.

import { describe, expect, test } from "bun:test";
import {
  probeWriteHandler,
  storedEvents,
  userOfNewTenant,
} from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { TENANT_HEADER_NAME } from "../../api/api-constants.ts";
import { AUTH_COOKIE_BASE } from "../../api/session-cookies.ts";
import { createEventStoreExecutor } from "../../db/event-store-executor.ts";
import { selectMany } from "../../db/query.ts";
import { buildEntityTable } from "../../db/table-builder.ts";
import {
  createEntity,
  createFileField,
  createFilesField,
  createSystemUser,
  defineFeature,
  SYSTEM_ROLE,
} from "../../engine/index.ts";
import { createFileRefFromBytes } from "../create-file-ref-from-bytes.ts";
import { ANONYMOUS_UPLOADS_PER_WINDOW } from "../file-routes.ts";
import {
  fileOf,
  filesStage,
  NONEXISTENT_ID,
  NOTHING_STORED,
  PDF_TEXT,
  paddedPdf,
  pdfFile,
  textBytes,
} from "./files-stage.ts";

const photoEntity = createEntity({
  name: "photo",
  table: "anonymous_uploads_photos",
  fields: {
    shot: createFileField({ anonymousUpload: true, accept: ["pdf"], maxSize: "1kb" }),
    gallery: createFilesField({
      anonymousUpload: true,
      accept: ["pdf"],
      maxSize: "1kb",
      maxCount: 3,
    }),
    closed: createFileField({ accept: ["pdf"], maxSize: "50mb" }),
  },
});
const badgeEntity = createEntity({
  name: "badge",
  table: "anonymous_uploads_badges",
  fields: { logo: createFileField({ accept: ["pdf"] }) },
});
const photoTable = buildEntityTable(photoEntity);
const badgeTable = buildEntityTable(badgeEntity);
const SHOT = { entityType: "photo", fieldName: "shot" };
const GALLERY = { entityType: "photo", fieldName: "gallery" };
const LOGO = { entityType: "badge", fieldName: "logo" };

const intakeFeature = defineFeature("intake", (r) => {
  const access = {
    roles: ["anonymous", SYSTEM_ROLE],
    personalData: "public-intake" as const,
  };
  const photos = createEventStoreExecutor(photoTable, photoEntity, { entityName: "photo" });
  const badges = createEventStoreExecutor(badgeTable, badgeEntity, { entityName: "badge" });
  const photoFiles = z.object({
    shot: z.string().optional(),
    gallery: z.array(z.string()).optional(),
  });
  r.entity(photoEntity);
  r.entity(badgeEntity);
  r.writeHandler({
    name: "create-photo",
    schema: photoFiles,
    access,
    handler: ({ payload, user }, ctx) => photos.create(payload, user, ctx.db),
  });
  r.writeHandler({
    name: "send-photo",
    schema: photoFiles,
    access,
    handler: ({ payload }, ctx) => ctx.dispatch.write("intake:write:create-photo", payload),
  });
  r.writeHandler({
    name: "update-photo",
    schema: z.object({ id: z.string(), version: z.number(), changes: photoFiles }),
    access,
    handler: ({ payload, user }, ctx) => photos.update(payload, user, ctx.db),
  });
  r.writeHandler({
    name: "create-badge",
    schema: z.object({ logo: z.string() }),
    access,
    handler: ({ payload, user }, ctx) => badges.create(payload, user, ctx.db),
  });
  r.writeHandler({
    name: "generate-logo",
    schema: z.object({}),
    access,
    handler: (_event, ctx) =>
      createFileRefFromBytes(ctx, {
        fileName: "logo.pdf",
        mimeType: "application/pdf",
        data: textBytes(PDF_TEXT),
        attachTo: LOGO,
      }),
  });
  r.writeHandler(probeWriteHandler("contact", z.object({}), async () => ({}), ["anonymous"]));
  r.screen({
    id: "contact-form",
    type: "actionForm",
    dormant: true,
    handler: "intake:write:contact",
    fields: { docs: createFileField({ accept: ["pdf"] }) },
    layout: { sections: [{ fields: ["docs"] }] },
  });
});

const systemWriterFeature = defineFeature("intakesystem", (r) => {
  r.systemScope();
  r.writeHandler({
    name: "create-photo",
    schema: z.record(z.string(), z.unknown()),
    access: { roles: ["anonymous"], personalData: "public-intake" },
    handler: ({ payload, user }, ctx) =>
      ctx.dispatch.writeAs(createSystemUser(user.tenantId), "intake:write:create-photo", payload),
  });
});

const visitorsAllowed = {
  anonymousAccess: { tenantExists: async () => true },
  trustedProxyHops: 1,
};
const files = filesStage({
  ...visitorsAllowed,
  features: [intakeFeature, systemWriterFeature],
});
const withoutOpenField = filesStage({
  ...visitorsAllowed,
  features: [
    defineFeature("closedintake", (r) => {
      r.entity(
        createEntity({
          name: "photo",
          table: "anonymous_uploads_closed_photos",
          fields: { closed: createFileField({ accept: ["pdf"], maxSize: "50mb" }) },
        }),
      );
    }),
  ],
});

const withOpenGuard = filesStage({
  ...visitorsAllowed,
  routes: { accessGuard: () => "allow" },
  features: [intakeFeature],
});

let lastAddress = 0;
/** Headers of a visitor of the tenant, from an own address: the limit is per address. */
function visitorOf(tenantId: string) {
  lastAddress += 1;
  return { [TENANT_HEADER_NAME]: tenantId, "x-forwarded-for": `10.0.0.${lastAddress}` };
}
/** A visitor of a new tenant; `user` names the tenant for `files.stored`. */
function newVisitor() {
  const user = userOfNewTenant();
  return { user, headers: visitorOf(user.tenantId) };
}

describe("an upload without a session", () => {
  const refusal = async (response: Response) => {
    const { code }: { code?: string } = await response.json();
    return { status: response.status, code };
  };

  test("is stored for a field that allows it and waits for its record", async () => {
    const { user, headers } = newVisitor();
    const { id } = await files.uploadedAnonymously(pdfFile(), SHOT, headers);
    expect(await files.fileRow(id)).toMatchObject({ ...SHOT, entityId: null });
    expect((await files.stored(user)).rowIds).toEqual([id]);
  });

  // The largest field of the app takes 50 MB; a visitor's body is capped by the open fields.
  test.each([
    ["a type the field does not accept", fileOf("note.txt", "text/plain", "not a pdf"), 400],
    ["a file above the field's maxSize", pdfFile("big.pdf", paddedPdf(1025)), 400],
    ["a body above the cap for visitors", pdfFile("huge.pdf", paddedPdf(512 * 1024)), 413],
  ])("%s is refused and not stored", async (_name, file, status) => {
    const { user, headers } = newVisitor();
    expect((await files.post(undefined, file, SHOT, headers)).status).toBe(status);
    expect(await files.stored(user)).toEqual(NOTHING_STORED);
  });

  test.each([
    ["a field that does not allow it", { entityType: "photo", fieldName: "closed" }],
    ["an existing record", { ...SHOT, entityId: NONEXISTENT_ID }],
    ["an action form", { actionForm: "intake:screen:contact-form", fieldName: "docs" }],
    ["no field at all", {}],
  ])("for %s asks the visitor to sign in", async (_name, fields) => {
    const { user, headers } = newVisitor();
    const response = await files.post(undefined, pdfFile(), fields, headers);
    expect(await refusal(response)).toEqual({ status: 401, code: "sign_in_required" });
    expect(await files.stored(user)).toEqual(NOTHING_STORED);
  });

  test("with a session cookie that is no longer valid says that the session ended", async () => {
    const { user, headers } = newVisitor();
    const response = await files.post(
      undefined,
      pdfFile(),
      {},
      { ...headers, Cookie: `${AUTH_COOKIE_BASE}=stale-token` },
    );
    expect(await refusal(response)).toEqual({ status: 401, code: "unauthenticated" });
    expect(await files.stored(user)).toEqual(NOTHING_STORED);
  });

  test("asks to sign in, not for a smaller file, when no field of the app allows it", async () => {
    const { user, headers } = newVisitor();
    const response = await withoutOpenField.post(
      undefined,
      pdfFile("huge.pdf", paddedPdf(512 * 1024)),
      { entityType: "photo", fieldName: "closed" },
      headers,
    );
    expect(await refusal(response)).toEqual({ status: 401, code: "sign_in_required" });
    expect(await withoutOpenField.stored(user)).toEqual(NOTHING_STORED);
  });

  test("is limited per address", async () => {
    const { user, headers } = newVisitor();
    for (let count = 0; count < ANONYMOUS_UPLOADS_PER_WINDOW; count += 1) {
      await files.uploadedAnonymously(pdfFile(), SHOT, headers);
    }

    const blocked = await files.post(undefined, pdfFile(), SHOT, headers);
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get("Retry-After")).toMatch(/^\d+$/);
    expect((await files.stored(user)).rowIds).toHaveLength(ANONYMOUS_UPLOADS_PER_WINDOW);

    await files.uploadedAnonymously(pdfFile(), SHOT, visitorOf(user.tenantId));
  });
});

describe("a file a visitor uploaded", () => {
  const CREATE_PHOTO = "intake:write:create-photo";
  const CREATE_PHOTO_AS_SYSTEM = "intakesystem:write:create-photo";
  const UPDATE_PHOTO = "intake:write:update-photo";
  const CREATE_BADGE = "intake:write:create-badge";

  /** A visitor with an upload, and what later visitors of the same tenant do with it. */
  async function uploadedPhoto(field = SHOT) {
    const { user, headers } = newVisitor();
    const { tenantId } = user;
    const upload = (target = field) =>
      files.uploadedAnonymously(pdfFile(), target, visitorOf(tenantId));
    const write = async (type: string, payload: Record<string, unknown>) => {
      const command = { type, payload };
      const response = await files.stack.http.raw("POST", "/api/write", command, headers);
      return { status: response.status, text: await response.text() };
    };
    return {
      ...(await upload()),
      user,
      headers,
      upload,
      write,
      async save(type: string, payload: Record<string, unknown>) {
        expect(await write(type, payload)).toMatchObject({ status: 200 });
      },
      async expectRefused(type: string, payload: Record<string, unknown>) {
        const { status, text } = await write(type, payload);
        expect(status).toBe(400);
        expect(text).toContain("invalid_element");
      },
      photos: () =>
        selectMany<{ id: string; version: number; shot: string | null; gallery: string[] | null }>(
          files.stack.db,
          photoTable,
          { tenantId },
        ),
      badges: () => selectMany(files.stack.db, badgeTable, { tenantId }),
    };
  }
  const boundTo = async (id: string) => (await files.fileRow(id))?.entityId;

  test("cannot be read or deleted by another visitor", async () => {
    const { id, user } = await uploadedPhoto();
    const headers = visitorOf(user.tenantId);
    const before = await files.stored(user);

    for (const path of [id, `${id}/meta`, `meta?ids=${id}`]) {
      expect((await files.request(undefined, path, { headers })).status).toBe(404);
    }
    const deleting = { method: "DELETE", headers };
    expect((await files.request(undefined, id, deleting)).status).toBe(404);

    expect(await files.fileRow(id)).toMatchObject({ isDeleted: false });
    expect(await files.stored(user)).toEqual(before);
  });

  test("stays closed to visitors when the app's own guard would allow them", async () => {
    const { user, headers } = newVisitor();
    const { id } = await withOpenGuard.uploadedAnonymously(pdfFile(), SHOT, headers);
    for (const method of ["GET", "DELETE"]) {
      const init = { method, headers: visitorOf(user.tenantId) };
      expect((await withOpenGuard.request(undefined, id, init)).status).toBe(404);
    }
    expect((await withOpenGuard.request(user, id)).status).toBe(200);
  });

  test("is refused in a record when only its id is named, whoever writes", async () => {
    const { id, upload, expectRefused, photos } = await uploadedPhoto();
    const listed = await upload(GALLERY);

    await expectRefused(CREATE_PHOTO, { shot: id });
    await expectRefused(CREATE_PHOTO_AS_SYSTEM, { shot: id });
    await expectRefused(CREATE_PHOTO, { gallery: [listed.id] });

    expect(await photos()).toEqual([]);
    expect([await boundTo(id), await boundTo(listed.id)]).toStrictEqual([null, null]);
  });

  test("is refused by its id as well when a handler stored it for the visitor", async () => {
    const { user, write, expectRefused, badges, id: uploadedId } = await uploadedPhoto();
    expect(await write("intake:write:generate-logo", {})).toMatchObject({ status: 200 });
    const { rowIds } = await files.stored(user);
    const [logo = ""] = rowIds.filter((id) => id !== uploadedId);

    await expectRefused(CREATE_BADGE, { logo });

    expect(await badges()).toEqual([]);
    expect(await files.fileRow(logo)).toMatchObject({ ...LOGO, entityId: null });
  });

  test("is refused with a wrong claim", async () => {
    const { id, expectRefused, photos } = await uploadedPhoto();
    await expectRefused(CREATE_PHOTO, { shot: `${id}.${"A".repeat(43)}` });
    expect(await photos()).toEqual([]);
    expect(await boundTo(id)).toBeNull();
  });

  test.each([CREATE_PHOTO, CREATE_PHOTO_AS_SYSTEM, "intake:write:send-photo"])(
    "is bound by its handle, and the claim is stored nowhere (%s)",
    async (type) => {
      const { id, handle, user, save, photos } = await uploadedPhoto();
      expect(handle).toStartWith(`${id}.`);
      const claim = handle.slice(id.length + 1);
      expect(claim).not.toBe("");

      await save(type, { shot: handle });

      const saved = await photos();
      expect(saved).toMatchObject([{ shot: id }]);
      const fileRow = await files.fileRow(id);
      expect(fileRow?.entityId).toBe(saved[0]?.id ?? "no photo");
      const { tenantId } = user;
      const events = await storedEvents(files.stack.db, { tenantId });
      expect(events.length).toBeGreaterThanOrEqual(3);
      const everythingStored = JSON.stringify({ events, saved, fileRow }, (_key, value) =>
        typeof value === "bigint" ? String(value) : value,
      );
      expect(everythingStored).toContain(id);
      expect(everythingStored).not.toContain(claim);
    },
  );

  test("is bound by its handle in a list as well", async () => {
    const { id, handle, save, photos } = await uploadedPhoto(GALLERY);
    await save(CREATE_PHOTO, { gallery: [handle] });
    const saved = await photos();
    expect(saved).toMatchObject([{ gallery: [id] }]);
    expect(await boundTo(id)).toBe(saved[0]?.id ?? "no photo");
  });

  test("stays with its first record: only that one may name the handle again", async () => {
    const { id, handle, upload, save, expectRefused, photos } = await uploadedPhoto();
    await save(CREATE_PHOTO, { shot: handle });
    const [first] = await photos();
    if (!first) throw new Error("the photo was not saved");

    await expectRefused(CREATE_PHOTO, { shot: handle });
    expect(await photos()).toHaveLength(1);

    const changes = { shot: handle };
    await save(UPDATE_PHOTO, { id: first.id, version: Number(first.version), changes });

    const other = await upload();
    await save(CREATE_PHOTO, { shot: other.handle });
    const second = (await photos()).find(({ shot }) => shot === other.id);
    if (!second) throw new Error("the second photo was not saved");
    await expectRefused(UPDATE_PHOTO, {
      id: second.id,
      version: Number(second.version),
      changes,
    });
    expect([await boundTo(id), await boundTo(other.id)]).toStrictEqual([first.id, second.id]);
  });

  test("is refused in any other field and stays usable for its own", async () => {
    const { id, handle, save, expectRefused, photos, badges } = await uploadedPhoto();

    await expectRefused(CREATE_PHOTO, { gallery: [handle] });
    await expectRefused(CREATE_BADGE, { logo: handle });

    expect([await photos(), await badges()]).toEqual([[], []]);
    expect(await files.fileRow(id)).toMatchObject({
      entityId: null,
      claimHash: expect.any(String),
    });
    await save(CREATE_PHOTO, { shot: handle });
    expect(await photos()).toMatchObject([{ shot: id }]);
  });
});
