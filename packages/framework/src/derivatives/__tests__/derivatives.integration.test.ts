// ctx.services.derivatives must arrive on both paths that build a handler context (HTTP write
// handler and job), and GET /api/files/:id/variant/:name must serve its results. Unit tests of
// createDerivativesContext cannot catch a forgotten wiring point.

import { describe, expect, test } from "bun:test";
import {
  buildMultipartBody,
  outcomeOf,
  patchFileInstanceofForBunTest,
  probeWriteHandler,
  runJob,
  setupTestStackForSuite,
  userOfNewTenant,
} from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { asRawClient } from "../../db/query.ts";
import {
  createEntity,
  createImageField,
  defineFeature,
  EXT_DERIVATIVE_RENDERER,
  type SessionUser,
} from "../../engine/index.ts";
import { InternalError, NotFoundError } from "../../errors/index.ts";
import { createFilesFeature } from "../../files/feature.ts";
import { createInMemoryFileProvider } from "../../files/in-memory-provider.ts";

const VARIANT_BYTES = new Uint8Array([9, 9, 9]);
let renderCalls = 0;
const jobResults: unknown[] = [];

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
        // No format: resize without reformat, the legitimate reason spec.format can be omitted.
        raw: { maxEdge: 100 },
      },
    }),
  },
});

const fileRef = z.object({ fileRefId: z.string() });

const photoFeature = defineFeature("photos", (r) => {
  r.entity(photoEntity);
  r.extendsRegistrar(EXT_DERIVATIVE_RENDERER, { onRegister: () => {} });
  r.applyExtension({
    name: EXT_DERIVATIVE_RENDERER,
    entity: "image/*",
    render: async () => {
      renderCalls++;
      return VARIANT_BYTES;
    },
  });

  r.writeHandler(
    probeWriteHandler("make-variant", fileRef, async ({ services }, { fileRefId }) =>
      services.derivatives?.variant(fileRefId, { maxEdge: 100 }, "thumb"),
    ),
  );
  // Looks at the error inside the handler: the wire response loses its class.
  r.writeHandler(
    probeWriteHandler("failure-of-variant", fileRef, async ({ services }, { fileRefId }) => {
      try {
        await services.derivatives?.variant(fileRefId, { maxEdge: 100 }, "thumb");
        return { failure: "none" };
      } catch (error) {
        if (error instanceof NotFoundError) return { failure: `NotFound ${error.httpStatus}` };
        if (error instanceof InternalError) return { failure: `Internal ${error.httpStatus}` };
        return { failure: `untyped: ${error}` };
      }
    }),
  );
  r.job({
    name: "record",
    trigger: { manual: true },
    runIn: "worker",
    handler: async (payload, { services }) => {
      const { fileRefId } = fileRef.parse(payload);
      jobResults.push(await services.derivatives?.variant(fileRefId, { maxEdge: 200 }, "card"));
    },
  });
});

const stack = setupTestStackForSuite(() => {
  patchFileInstanceofForBunTest();
  return {
    features: [createFilesFeature(), photoFeature],
    files: { storageProvider: createInMemoryFileProvider() },
    jobs: { consumerLane: "worker" },
  };
});

const user = userOfNewTenant();
const userOfOtherTenant = userOfNewTenant();

const JPEG = new File([Buffer.from([0xff, 0xd8, 0xff, 0xe0])], "a.jpg", { type: "image/jpeg" });
const PDF = new File(["%PDF-1.4 minimal"], "doc.pdf", { type: "application/pdf" });
const SVG = new File([Buffer.from([1, 2, 3])], "a.svg", { type: "image/svg+xml" });
const AVATAR = { entityType: "photo", fieldName: "avatar" };
const UNATTACHED = {};

async function fileRequest(method: string, path: string, as: SessionUser, form?: FormData) {
  const headers = { Authorization: `Bearer ${await stack.jwt.sign(as)}` };
  if (!form) return stack.app.request(`/api/files${path}`, { method, headers });
  const { body, contentType } = await buildMultipartBody(form);
  return stack.app.request(`/api/files${path}`, {
    method,
    headers: { ...headers, "Content-Type": contentType },
    body,
  });
}

async function uploaded(
  file = JPEG,
  attachedTo: Record<string, string> = AVATAR,
  as = user,
): Promise<string> {
  const form = new FormData();
  form.append("file", file);
  for (const [name, value] of Object.entries(attachedTo)) form.append(name, value);
  const response = await fileRequest("POST", "", as, form);
  expect(response.status).toBe(201);
  const { id } = (await response.json()) as { id: string };
  return id;
}

const getVariant = (fileId: string, variant = "thumb", as = user) =>
  fileRequest("GET", `/${fileId}/variant/${variant}`, as);
const bytesOf = async (response: Response) => new Uint8Array(await response.arrayBuffer());

describe("ctx.services.derivatives", () => {
  const UNKNOWN_FILE = "00000000-0000-4000-8000-999999999999";
  const makeVariant = async (fileRefId: string) =>
    outcomeOf(await stack.http.write("photos:write:make-variant", { fileRefId }, user));
  const failureOfVariant = (fileRefId: string) =>
    stack.http.writeOk("photos:write:failure-of-variant", { fileRefId }, user);

  test("a write handler gets a variant", async () => {
    const payload = { fileRefId: await uploaded(JPEG, UNATTACHED) };
    expect(await stack.http.writeOk("photos:write:make-variant", payload, user)).toMatchObject({
      storageKey: expect.stringContaining("thumb-"),
      mimeType: "image/jpeg",
      rendered: true,
    });
  });

  test("a job gets a variant of a file of the tenant it runs for", async () => {
    const fileRefId = await uploaded(JPEG, UNATTACHED);
    await runJob(stack, "photos:job:record", { fileRefId, tenantId: user.tenantId });
    expect(jobResults).toMatchObject([
      { storageKey: expect.stringContaining("card-"), rendered: true },
    ]);
  });

  test("an unknown file is a NotFoundError", async () => {
    expect(await makeVariant(UNKNOWN_FILE)).toBe("404 file_ref_not_found");
    expect(await failureOfVariant(UNKNOWN_FILE)).toEqual({ failure: "NotFound 404" });
  });

  test("a type without a renderer is an InternalError", async () => {
    const pdf = await uploaded(PDF, UNATTACHED);
    expect(await failureOfVariant(pdf)).toEqual({ failure: "Internal 500" });
  });

  test("a deleted file is not found", async () => {
    const fileId = await uploaded(JPEG, UNATTACHED);
    expect((await fileRequest("DELETE", `/${fileId}`, user)).status).toBe(200);
    expect(await makeVariant(fileId)).toBe("404 file_ref_not_found");
  });

  test("a file of another tenant is not found", async () => {
    const foreign = await uploaded(JPEG, UNATTACHED, userOfOtherTenant);
    expect(await makeVariant(foreign)).toBe("404 file_ref_not_found");
  });
});

describe("GET /api/files/:id/variant/:name", () => {
  test("returns the rendered bytes with the spec's mimeType", async () => {
    const response = await getVariant(await uploaded());

    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("image/webp");
    expect(response.headers.get("Cache-Control")).toBe("private, max-age=31536000, immutable");
    // The test stack adds no app-wide security headers: the route sets its own.
    expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
    // No Content-Disposition, so a field-encrypted fileName has nowhere to leak into.
    expect(response.headers.get("Content-Disposition")).toBeNull();
    expect(await bytesOf(response)).toEqual(VARIANT_BYTES);
  });

  test("a second call hits the cache: the renderer runs only once", async () => {
    const fileId = await uploaded();
    const callsBefore = renderCalls;

    expect((await getVariant(fileId)).status).toBe(200);
    const second = await getVariant(fileId);

    expect(second.status).toBe(200);
    expect(await bytesOf(second)).toEqual(VARIANT_BYTES);
    expect(renderCalls - callsBefore).toBe(1);
  });

  test.each([
    ["an undeclared variant name", "nope", AVATAR, user],
    ["__proto__ as the variant name", "__proto__", AVATAR, user],
    ["an unattached upload (no field to resolve a variant from)", "thumb", UNATTACHED, user],
    ["a user from a different tenant", "thumb", AVATAR, userOfOtherTenant],
  ])("%s returns 404", async (_label, variant, attachedTo, viewer) => {
    const fileId = await uploaded(JPEG, attachedTo);
    expect((await getVariant(fileId, variant, viewer)).status).toBe(404);
  });

  test("a call without a session is refused", async () => {
    const response = await stack.app.request(`/api/files/${await uploaded()}/variant/thumb`);
    expect(response.status).toBe(401);
  });

  // `avatar` accepts pdf, so the source mimeType a renderer meets is client-controlled.
  test("a source type with no matching renderer returns 415, not a 500", async () => {
    const response = await getVariant(await uploaded(PDF));
    expect(response.status).toBe(415);
    expect(await response.json()).toEqual({ error: "unsupported_media_type" });
  });

  test.each([
    ["never echoes an unsafe, client-controlled source type", SVG, "application/octet-stream"],
    ["keeps a source type known as safe", JPEG, "image/jpeg"],
  ])("a variant without a format %s", async (_label, file, contentType) => {
    const response = await getVariant(await uploaded(file), "raw");
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe(contentType);
  });

  // A tenant handover moves the fileRow's ownership, not the bytes: the storageKey keeps the
  // previous tenant's prefix, and the new tenant must still read the file and its variants.
  test("after a tenant handover the new tenant reads the original and its variants", async () => {
    const fileId = await uploaded();
    await asRawClient(stack.db).unsafe(`UPDATE file_refs SET tenant_id = $2 WHERE id = $1`, [
      fileId,
      userOfOtherTenant.tenantId,
    ]);

    expect((await fileRequest("GET", `/${fileId}`, userOfOtherTenant)).status).toBe(200);
    const variant = await getVariant(fileId, "thumb", userOfOtherTenant);
    expect(variant.status).toBe(200);
    expect(await bytesOf(variant)).toEqual(VARIANT_BYTES);
  });
});
