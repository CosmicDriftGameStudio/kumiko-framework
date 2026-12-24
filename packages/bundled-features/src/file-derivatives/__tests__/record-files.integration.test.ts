// A file belongs to its record once the upload, a create or an update names it: then whoever may
// read the record reads the file, and a QR overlay resolves against that record. Until then it is
// private to its uploader and admins. Uploads are built from the real edit form's hints.

import { describe, expect, test } from "bun:test";
import { defineFeature, type SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import { InternalError, writeFailure } from "@cosmicdrift/kumiko-framework/errors";
import { createFileRefFromBytes } from "@cosmicdrift/kumiko-framework/files";
import { computeEditViewModel } from "@cosmicdrift/kumiko-renderer/headless";
import { buildFileUploadFormData } from "@cosmicdrift/kumiko-renderer/web";
import { colleagueOf, userOfNewTenant } from "@cosmicdrift/kumiko-testing/helpers";
import sharp from "sharp";
import * as z from "zod";
import { createDerivativesSharpFeature } from "../../derivatives-sharp/index.ts";
import {
  CARD_VARIANT,
  derivativesStage,
  gadgetEntity,
  JPEG_BYTES,
  jpegFile,
} from "./derivatives-stage.ts";

const admin = userOfNewTenant(["Admin"]);
const otherAdmin = colleagueOf(admin, ["Admin"]);
const technician = colleagueOf(admin, ["Technician"]);
const otherTechnician = colleagueOf(admin, ["Technician"]);
const editor = colleagueOf(admin, ["Editor"]);
const guest = colleagueOf(admin, ["Guest"]);

const GADGET_UPDATE = "shop:write:gadget:update";

const robotFeature = defineFeature("robot", (r) => {
  r.requires({ features: ["shop"] });
  const access = { roles: ["Admin"] };
  r.writeHandler({
    name: "attach-photo",
    schema: z.object({ id: z.uuid() }),
    access,
    handler: async ({ payload: { id } }, ctx) => {
      const photo = await createFileRefFromBytes(ctx, {
        fileName: "generated.jpg",
        mimeType: "image/jpeg",
        data: JPEG_BYTES,
        attachTo: { entityType: "gadget", fieldName: "photo" },
      });
      if (!photo.isSuccess) return photo;
      const changes = { photo: photo.data.id };
      const updated = await ctx.dispatch.write(GADGET_UPDATE, { id, version: 1, changes });
      return updated.isSuccess ? { isSuccess: true as const, data: photo.data.id } : updated;
    },
  });
  r.writeHandler({
    name: "render-card",
    schema: z.object({ photo: z.uuid() }),
    access,
    handler: async ({ payload: { photo } }, { services: { derivatives } }) => {
      if (!derivatives) return writeFailure(new InternalError({ message: "no derivatives" }));
      try {
        await derivatives.variant(photo, CARD_VARIANT, "card");
        return { isSuccess: true as const, data: "rendered" };
      } catch (error) {
        if (!(error instanceof InternalError)) throw error;
        return { isSuccess: true as const, data: "internal error" };
      }
    },
  });
  r.writeHandler({
    name: "draw-thumb",
    schema: z.object({}),
    access,
    handler: async (_event, ctx) => {
      if (!ctx.services.derivatives) {
        return writeFailure(new InternalError({ message: "no derivatives" }));
      }
      const background = { r: 200, g: 60, b: 60 };
      const drawing = sharp({ create: { width: 400, height: 300, channels: 3, background } });
      const drawn = await createFileRefFromBytes(ctx, {
        fileName: "generated.png",
        mimeType: "image/png",
        data: new Uint8Array(await drawing.png().toBuffer()),
      });
      if (!drawn.isSuccess) return drawn;
      const spec = { maxEdge: 100, fit: "inside", format: "webp" } as const;
      const thumb = await ctx.services.derivatives.variant(drawn.data.id, spec, "thumb");
      return { isSuccess: true as const, data: thumb.storageKey };
    },
  });
});

const { stack, storage, seen, create, upload, request, statuses } = derivativesStage({
  features: [createDerivativesSharpFeature(), robotFeature],
});

/** An upload as the edit form sends it: of a new record, or of `entityId`. */
async function formUpload(
  user: SessionUser,
  fieldName: "photo" | "gallery" = "photo",
  entityId?: string,
): Promise<string> {
  const { sections } = computeEditViewModel({
    screen: {
      id: "shop:screen:gadget-edit",
      type: "entityEdit",
      entity: "gadget",
      layout: { sections: [{ fields: ["title", "photo", "gallery"] }] },
    },
    entity: gadgetEntity,
    values: {},
    translate: (key) => key,
    featureName: "shop",
    ...(entityId === undefined ? { mode: "create" } : { mode: "update", entityId }),
  });
  const hints = sections
    .flatMap((section) => (section.kind === "fields" ? section.fields : []))
    .find(({ field }) => field === fieldName);
  expect(hints?.entityId).toBe(entityId);
  return upload(
    user,
    buildFileUploadFormData({
      file: jpegFile(),
      entityType: hints?.entityType,
      entityId: hints?.entityId,
      fieldName: hints?.fieldName,
    }),
  );
}

async function pendingUpload(user: SessionUser, fieldName?: "photo" | "gallery"): Promise<string> {
  const id = await formUpload(user, fieldName);
  expect(await statuses(id, technician, user)).toEqual([404, 200]);
  return id;
}

const update = (user: SessionUser, id: string, changes: Record<string, unknown>) =>
  stack.http.writeOk(GADGET_UPDATE, { id, version: 1, changes }, user);
const detail = (id: string) =>
  stack.http.queryOk<Record<string, unknown>>("shop:query:gadget:detail", { id }, admin);
const renderCard = (photo: string) =>
  stack.http.writeOk<string>("robot:write:render-card", { photo }, admin);

describe("a file attached to its record", () => {
  test.each<[string, (gadget: () => Promise<string>) => Promise<[string, string]>]>([
    [
      "the edit form of the record",
      async (gadget) => {
        const id = await gadget();
        return [id, await formUpload(admin, "photo", id)];
      },
    ],
    [
      "a create that names a pending upload",
      async () => {
        const photo = await pendingUpload(admin);
        return [await create(admin, { photo }), photo];
      },
    ],
    [
      "an update that names a pending upload",
      async (gadget) => {
        const [id, photo] = [await gadget(), await pendingUpload(admin)];
        await update(admin, id, { photo });
        return [id, photo];
      },
    ],
    [
      "a handler that stores bytes and updates the record",
      async (gadget) => {
        const id = await gadget();
        return [id, await stack.http.writeOk<string>("robot:write:attach-photo", { id }, admin)];
      },
    ],
  ])("by %s is read by the record's readers and renders its QR code", async (_way, attach) => {
    const [entityId, photo] = await attach(() => create(admin));

    expect(await statuses(photo, technician, guest)).toEqual([200, 404]);
    expect((await request(technician, photo, { method: "DELETE" })).status).toBe(404);
    expect(await statuses(photo, technician)).toEqual([200]);

    expect(await renderCard(photo)).toBe("rendered");
    const { tenantId } = admin;
    expect(seen.overlaysResolved).toEqual([
      { entityId, tenantId, fieldName: "photo", dataToken: "public-url" },
    ]);
    const data = `https://example.com/gadget/${entityId}`;
    expect(seen.rendered).toEqual([
      expect.objectContaining({
        resolvedOverlays: [
          expect.objectContaining({ kind: "qr", data, widthPct: 0.2, gravity: "center" }),
        ],
      }),
    ]);
  });

  test("every image of a gallery is attached, in the order the record names them", async () => {
    const [first, second] = [
      await pendingUpload(admin, "gallery"),
      await pendingUpload(admin, "gallery"),
    ];
    const created = await create(admin, { gallery: [first, second] });
    expect((await detail(created))["gallery"]).toEqual([first, second]);

    const [third, fourth] = [
      await pendingUpload(admin, "gallery"),
      await pendingUpload(admin, "gallery"),
    ];
    const updated = await create(admin);
    await update(admin, updated, { gallery: [fourth, third] });
    expect((await detail(updated))["gallery"]).toEqual([fourth, third]);

    for (const image of [first, second, third, fourth]) {
      expect(await statuses(image, technician, guest)).toEqual([200, 404]);
    }
  });

  test("a drawing a handler stores gets a real thumb next to it", async () => {
    const thumbKey = await stack.http.writeOk<string>("robot:write:draw-thumb", {}, admin);

    expect(thumbKey).toStartWith(`${admin.tenantId}/`);
    expect(await sharp(await storage.read(thumbKey)).metadata()).toMatchObject({
      format: "webp",
      width: 100,
      height: 75,
    });
  });
});

describe("a pending upload", () => {
  test("is private to its uploader and admins on every read route", async () => {
    const id = await formUpload(technician);

    for (const route of ["", "/meta", "/download-url", "/variant/card"]) {
      expect(await statuses(id + route, otherTechnician)).toEqual([404]);
    }
    for (const route of ["", "/meta"]) {
      expect(await statuses(id + route, technician, admin)).toEqual([200, 200]);
    }
  });

  test("is as private without a record type", async () => {
    const loose = { entityType: undefined, entityId: undefined, fieldName: undefined };
    const id = await upload(technician, buildFileUploadFormData({ file: jpegFile(), ...loose }));

    expect(await statuses(id, otherTechnician, technician, admin)).toEqual([404, 200, 200]);
    expect(await statuses(`${id}/meta`, otherTechnician)).toEqual([404]);
  });

  test.each([
    ["create", async (photo: string) => ({ title: "Gadget", photo })],
    [
      "update",
      async (photo: string) => ({ id: await create(admin), version: 1, changes: { photo } }),
    ],
  ])("of someone else cannot be named by a %s and stays private", async (verb, payloadWith) => {
    const photo = await pendingUpload(otherAdmin);

    const payload = await payloadWith(photo);
    const refusal = await stack.http.writeErr(`shop:write:gadget:${verb}`, payload, admin);

    expect(JSON.stringify(refusal.details)).toContain("invalid_element");
    expect(await statuses(photo, technician, otherAdmin)).toEqual([404, 200]);
    expect(await renderCard(photo)).toBe("internal error");
    expect(seen.overlaysResolved).toStrictEqual([]);
  });
});

describe("a file its record no longer names", () => {
  test("is gone for everyone, the other images of the gallery stay", async () => {
    const [kept, dropped] = [
      await formUpload(admin, "gallery"),
      await formUpload(admin, "gallery"),
    ];
    const gadget = await create(admin, { gallery: [kept, dropped] });
    expect(await statuses(dropped, technician)).toEqual([200]);

    await update(admin, gadget, { gallery: [kept] });

    expect(await statuses(kept, technician)).toEqual([200]);
    expect(await statuses(dropped, technician, admin)).toEqual([404, 404]);
  });

  test.each([
    ["another admin", admin],
    ["an editor, neither admin nor uploader", editor],
  ])("is gone when %s removed it", async (_who, remover) => {
    const photo = await formUpload(otherAdmin);
    const gadget = await create(otherAdmin, { photo });
    expect(await statuses(photo, technician)).toEqual([200]);

    await update(remover, gadget, { photo: null });

    expect(await statuses(photo, technician, otherAdmin)).toEqual([404, 404]);
  });

  test("is gone when another one replaced it", async () => {
    const old = await formUpload(admin);
    const gadget = await create(admin, { photo: old });
    expect(await statuses(old, technician)).toEqual([200]);
    const replacement = await formUpload(admin, "photo", gadget);

    await update(admin, gadget, { photo: replacement });

    expect(await statuses(old, technician)).toEqual([404]);
    expect(await statuses(replacement, technician)).toEqual([200]);
  });

  test("stays when the same update moves it to another field", async () => {
    const photo = await formUpload(admin);
    const gadget = await create(admin, { photo });

    await update(admin, gadget, { photo: null, gallery: [photo] });

    expect(await statuses(photo, technician)).toEqual([200]);
  });

  test("cannot be taken over by another record", async () => {
    const photo = await formUpload(admin);
    const gadget = await create(admin, { photo });

    const refusal = await stack.http.writeErr(
      GADGET_UPDATE,
      { id: await create(admin), version: 1, changes: { photo } },
      admin,
    );

    expect(JSON.stringify(refusal.details)).toContain("invalid_element");
    expect(await statuses(photo, technician)).toEqual([200]);
    expect((await detail(gadget))["photo"]).toBe(photo);
  });
});
