// Proves GET /api/files/:id/variant/:name end-to-end: real HTTP calls
// through the auth+tenant+guard gate, resolveFieldVariant's whitelist, and
// createDerivativesContext's cache path — same "wiring, not unit logic"
// rationale as derivatives-context.integration.test.ts.

import { describe, expect, test } from "bun:test";
import {
  buildMultipartBody,
  patchFileInstanceofForBunTest,
  setupTestStackForSuite,
} from "@cosmicdrift/kumiko-testing/helpers";
import type { DerivativeRendererPlugin } from "@cosmicdrift/kumiko-types/derivatives-types";
import { asRawClient } from "../../db/query.ts";
import {
  createEntity,
  createImageField,
  defineFeature,
  EXT_DERIVATIVE_RENDERER,
} from "../../engine/index.ts";
import { createFilesFeature } from "../../files/feature.ts";
import { createInMemoryFileProvider } from "../../files/in-memory-provider.ts";
import { createTestUser, testTenantId } from "../../seeding/seed-users.ts";

const VARIANT_BYTES = new Uint8Array([9, 9, 9]);

let renderCalls = 0;
const fakeRender: DerivativeRendererPlugin["render"] = async () => {
  renderCalls++;
  return VARIANT_BYTES;
};

const photoEntity = createEntity({
  name: "photo",
  table: "variant_route_photos",
  fields: {
    avatar: createImageField({
      // Explicit accept so the tests below can upload non-raster sources (pdf, svg), which the
      // default image accept would reject.
      accept: ["jpg", "jpeg", "png", "webp", "pdf", "svg"],
      variants: {
        thumb: { maxEdge: 100, format: "webp" },
        // No format — resize-without-reformat, the legitimate reason
        // spec.format can be omitted.
        raw: { maxEdge: 100 },
      },
    }),
  },
});

const photoFeature = defineFeature("variantroutetest", (r) => {
  r.entity(photoEntity);
  r.extendsRegistrar(EXT_DERIVATIVE_RENDERER, { onRegister: () => {} });
  r.applyExtension({ name: EXT_DERIVATIVE_RENDERER, entity: "image/*", render: fakeRender });
});

const tenantId = testTenantId(1);
const user = createTestUser({ id: 1, tenantId, roles: ["Admin"] });
const otherTenantId = testTenantId(2);
const otherTenantUser = createTestUser({ id: 10, tenantId: otherTenantId, roles: ["Admin"] });

const stack = setupTestStackForSuite(() => {
  patchFileInstanceofForBunTest();

  return {
    features: [createFilesFeature(), photoFeature],
    files: { storageProvider: createInMemoryFileProvider() },
  };
});

const DEFAULT_ATTACH = { entityType: "photo", fieldName: "avatar" };
const JPEG = new File([Buffer.from([0xff, 0xd8, 0xff, 0xe0])], "avatar.jpg", {
  type: "image/jpeg",
});

// `null`, not `undefined`, means "unattached upload": undefined would fall back to the default.
async function uploadFile(
  file: File = JPEG,
  attach: { entityType: string; fieldName: string } | null = DEFAULT_ATTACH,
): Promise<string> {
  const token = await stack.jwt.sign(user);
  const fd = new FormData();
  fd.append("file", file);
  if (attach !== null) {
    fd.append("entityType", attach.entityType);
    fd.append("fieldName", attach.fieldName);
  }
  const { body, contentType } = await buildMultipartBody(fd);
  const res = await stack.app.request("/api/files", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": contentType },
    body,
  });
  expect(res.status).toBe(201);
  const json = (await res.json()) as { id: string };
  return json.id;
}

async function getAs(path: string, asUser = user): Promise<Response> {
  const token = await stack.jwt.sign(asUser);
  return stack.app.request(`/api/files/${path}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
}

describe("GET /api/files/:id/variant/:name", () => {
  test("returns the rendered bytes with the spec's mimeType", async () => {
    renderCalls = 0;
    const res = await getAs(`${await uploadFile()}/variant/thumb`);

    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("image/webp");
    expect(res.headers.get("Cache-Control")).toBe("private, max-age=31536000, immutable");
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(VARIANT_BYTES);
    // No Content-Disposition, so a field-encrypted fileName has nowhere to leak into.
    expect(res.headers.get("Content-Disposition")).toBeNull();
  });

  // setupTestStack adds no app-wide security headers, so a pass proves the route sets its own.
  test("sets X-Content-Type-Options: nosniff on the response itself", async () => {
    const res = await getAs(`${await uploadFile()}/variant/thumb`);

    expect(res.status).toBe(200);
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
  });

  test("a second call hits the cache — the renderer runs only once", async () => {
    renderCalls = 0;
    const path = `${await uploadFile()}/variant/thumb`;

    const first = await getAs(path);
    const second = await getAs(path);

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(new Uint8Array(await second.arrayBuffer())).toEqual(VARIANT_BYTES);
    expect(renderCalls).toBe(1);
  });

  test.each([
    ["an undeclared variant name", "nope", DEFAULT_ATTACH, user],
    ["__proto__ as the variant name", "__proto__", DEFAULT_ATTACH, user],
    ["an unattached upload (no field to resolve a variant from)", "thumb", null, user],
    ["a user from a different tenant (isolation)", "thumb", DEFAULT_ATTACH, otherTenantUser],
  ])("%s returns 404", async (_case, variant, attach, viewer) => {
    const fileId = await uploadFile(JPEG, attach);
    expect((await getAs(`${fileId}/variant/${variant}`, viewer)).status).toBe(404);
  });

  test("no Authorization header does not return 200", async () => {
    const fileId = await uploadFile();
    const res = await stack.app.request(`/api/files/${fileId}/variant/thumb`);
    expect(res.status).toBe(401);
  });

  // `avatar` accepts pdf, so the source mimeType a renderer meets is client-controlled.
  test("a source mimeType with no matching renderer (client uploaded a non-image) returns 415, not a 500", async () => {
    const pdfBytes = Buffer.from(new TextEncoder().encode("%PDF-1.4 minimal"));
    const pdf = new File([pdfBytes], "doc.pdf", { type: "application/pdf" });

    const res = await getAs(`${await uploadFile(pdf)}/variant/thumb`);

    expect(res.status).toBe(415);
    expect(await res.json()).toEqual({ error: "unsupported_media_type" });
  });

  // "raw" has no `format`, so its mimeType comes from outputMimeType's fallback branch.
  test("a variant with no spec.format never echoes a non-safe, client-controlled source mimeType", async () => {
    const svg = new File([Buffer.from([1, 2, 3])], "avatar.svg", { type: "image/svg+xml" });

    const res = await getAs(`${await uploadFile(svg)}/variant/raw`);

    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).not.toBe("image/svg+xml");
    expect(res.headers.get("Content-Type")).toBe("application/octet-stream");
  });

  test("a variant with no spec.format keeps a known-safe source mimeType through the full route (resize without reformat)", async () => {
    const res = await getAs(`${await uploadFile()}/variant/raw`);

    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("image/jpeg");
  });
});

// A tenant handover moves the fileRow's ownership, not the bytes: the storageKey keeps the
// previous tenant's prefix, and the new tenant must still read the file and its variants.
describe("after a tenant handover (row moved, bytes stay under the old prefix)", () => {
  async function moveFileRowTo(fileId: string, destinationTenantId: string): Promise<void> {
    await asRawClient(stack.db).unsafe(`UPDATE file_refs SET tenant_id = $2 WHERE id = $1`, [
      fileId,
      destinationTenantId,
    ]);
  }

  test("the new tenant downloads the original and requests a variant", async () => {
    const fileId = await uploadFile();
    await moveFileRowTo(fileId, otherTenantId);

    const download = await getAs(fileId, otherTenantUser);
    const variant = await getAs(`${fileId}/variant/thumb`, otherTenantUser);

    expect(download.status).toBe(200);
    expect(variant.status).toBe(200);
    expect(new Uint8Array(await variant.arrayBuffer())).toEqual(VARIANT_BYTES);
  });
});
