// GET /media/:fileRefId/:variant serves declared variants without a session. Every refusal answers
// like an unknown file, so nobody learns what exists.

import { beforeAll, describe, expect, test } from "bun:test";
import type { SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import { colleagueOf, userOfNewTenant } from "@cosmicdrift/kumiko-testing/helpers";
import { createTenantFeature, TenantHandlers } from "../../tenant/index.ts";
import { createFileDerivativesFeature } from "../feature.ts";
import { PUBLIC_VARIANT_QN } from "../handlers/public-variant.query.ts";
import { PUBLIC_VARIANT_BY_FILE_REF_QN } from "../handlers/public-variant-by-file-ref.query.ts";
import {
  derivativesStage,
  fileOf,
  jpegFile,
  UNKNOWN_ID,
  VARIANT_BYTES,
} from "./derivatives-stage.ts";

const HOST = "gadgets.example.com";
const NEIGHBOUR_HOST = "neighbour.example.com";
const NOT_FOUND = { status: 404, body: "not found" };

const owner = userOfNewTenant(["Admin"]);
const neighbour = userOfNewTenant(["Admin"]);
const tenantOfHost = new Map([
  [HOST, owner.tenantId],
  [NEIGHBOUR_HOST, neighbour.tenantId],
]);
const resolveApexTenant = (host: string) => tenantOfHost.get(host) ?? null;

function publicVariantStage(options: Parameters<typeof derivativesStage>[0]) {
  const stage = derivativesStage({
    ...options,
    anonymousAccess: { defaultTenantId: owner.tenantId },
  });

  const media = async (path: string, headers: Record<string, string> = {}, host = HOST) =>
    stage.stack.app.request(`http://${host}/media/${path}`, { headers });

  function photoOf(
    entityId: string,
    entityType = "gadget",
    fieldName = "photo",
    file = jpegFile(),
  ) {
    const formData = new FormData();
    for (const [name, value] of Object.entries({ entityType, entityId, fieldName })) {
      formData.append(name, value);
    }
    formData.append("file", file);
    return formData;
  }

  return {
    ...stage,
    media,
    photoOf,

    async answer(path: string, host = HOST) {
      const response = await media(path, {}, host);
      return { status: response.status, body: await response.text() };
    },

    async publicPhoto(user: SessionUser): Promise<string> {
      return stage.upload(user, photoOf(await stage.createPublicGadget(user)));
    },

    async queryAnonymously(type: string, fileRefId: string) {
      const response = await stage.stack.http.raw("POST", "/api/query", {
        type,
        payload: { fileRefId, variant: "thumb" },
      });
      const body: { data?: unknown; error?: { code: string } } = await response.json();
      return { status: response.status, data: body.data, error: body.error?.code };
    },
  };
}

describe("the host names the tenant", () => {
  const stage = publicVariantStage({ derivatives: { resolveApexTenant } });
  const { stack, seen, media, answer, publicPhoto, photoOf, upload, queryAnonymously } = stage;

  test.each([
    ["thumb", 160],
    ["full", 4096],
    ["plan", 2000],
    ["heroWide", 3200],
  ])("%s of a public gadget is rendered as its field declares it", async (variant, maxEdge) => {
    const entityId = await stage.createPublicGadget(owner);
    const photo = await upload(owner, photoOf(entityId));

    const response = await media(`${photo}/${variant}`);

    expect(response.status).toBe(200);
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(VARIANT_BYTES);
    expect(Object.fromEntries(response.headers)).toMatchObject({
      "content-type": "image/webp",
      vary: "Host",
      "x-content-type-options": "nosniff",
    });
    expect(seen.askedIfPublic).toEqual([
      { fileRefId: photo, entityId, tenantId: owner.tenantId, fieldName: "photo", variant },
    ]);
    expect(seen.rendered).toEqual([expect.objectContaining({ maxEdge, format: "webp" })]);
  });

  test.each([
    ["a preset name the field does not declare", ":photo/hero", HOST, ["hero"]],
    ["a variant the app opted out", ":photo/premium", HOST, ["premium"]],
    ["a name over 64 characters", `:photo/${"a".repeat(65)}`, HOST, []],
    ["a name with an encoded slash", ":photo/foo%2Fbar", HOST, []],
    ["a name with dots", ":photo/foo..bar", HOST, []],
    ["a name with an encoded space", ":photo/foo%20bar", HOST, []],
    ["an unknown file", `${UNKNOWN_ID}/thumb`, HOST, []],
    // Reaching the uuid column would let anonymous callers poison pooled connections.
    ["a malformed file id", "not-a-uuid/thumb", HOST, []],
    ["the host of another tenant", ":photo/thumb", NEIGHBOUR_HOST, []],
    ["a host of no tenant", ":photo/thumb", "unknown.example.com", []],
  ])("%s is not found, though the photo is public", async (_what, path, host, askedFor) => {
    const photo = await publicPhoto(owner);
    expect((await media(`${photo}/thumb`)).status).toBe(200);

    expect(await answer(path.replace(":photo", photo), host)).toEqual(NOT_FOUND);

    expect(seen.askedIfPublic.map(({ variant }) => variant)).toEqual(["thumb", ...askedFor]);
    expect(seen.rendered).toHaveLength(1);
  });

  const pdf = fileOf("manual.pdf", "application/pdf", "%PDF-1.4 minimal");
  test.each([
    ["an entity nobody declared public", "draft", "photo", jpegFile(), 0],
    ["a field without variants", "public gadget", "plain", jpegFile(), 1],
    ["a source without a renderer", "public gadget", "manual", pdf, 0],
    ["a gadget that is not public", "gadget", "photo", jpegFile(), 1],
  ] as const)("the file of %s is not found", async (_what, record, field, file, timesAsked) => {
    const [entity, entityId] =
      record === "public gadget"
        ? (["gadget", await stage.createPublicGadget(owner)] as const)
        : ([record, await stage.create(owner, {}, record)] as const);
    const id = await upload(owner, photoOf(entityId, entity, field, file));
    expect(await stage.statuses(id, owner)).toEqual([200]);

    expect(await answer(`${id}/thumb`)).toEqual(NOT_FOUND);

    expect(seen.askedIfPublic).toHaveLength(timesAsked);
    expect(seen.rendered).toEqual([]);
  });

  test("the app can refuse one file that claims the same record and field", async () => {
    const gadget = await stage.createPublicGadget(owner);
    const trusted = await upload(owner, photoOf(gadget));
    const spoofed = await upload(owner, photoOf(gadget));
    stage.distrustedFiles.add(spoofed);

    expect((await media(`${trusted}/thumb`)).status).toBe(200);
    expect(await answer(`${spoofed}/thumb`)).toEqual(NOT_FOUND);
  });

  test("nobody attaches a file without the right to update the record", async () => {
    const gadget = await stage.createPublicGadget(owner);
    await upload(owner, photoOf(gadget));
    const keysBefore = stage.storage.keys();

    for (const stranger of [colleagueOf(owner, ["User"]), neighbour]) {
      expect((await stage.post(stranger, photoOf(gadget))).status).toBe(404);
    }

    expect(stage.storage.keys()).toEqual(keysBefore);
  });

  test("a variant is rendered once and revalidated without reading the storage", async () => {
    const path = `${await publicPhoto(owner)}/thumb`;
    const etag = (await media(path)).headers.get("etag") ?? "";
    expect(etag).not.toBe("");
    seen.storageReads.length = 0;

    const revalidated = await media(path, { "if-none-match": etag });
    expect(revalidated.status).toBe(304);
    expect(revalidated.headers.get("etag")).toBe(etag);
    expect(await revalidated.text()).toBe("");
    expect(seen.storageReads).toEqual([]);

    const cold = await media(path);
    expect(cold.status).toBe(200);
    expect(new Uint8Array(await cold.arrayBuffer())).toEqual(VARIANT_BYTES);
    expect(seen.storageReads).toHaveLength(1);
    expect(seen.rendered).toHaveLength(1);
  });

  test("a variant without a format never echoes the content type the uploader chose", async () => {
    const svg = fileOf("logo.svg", "image/svg+xml", "<svg/>");
    const gadget = await stage.createPublicGadget(owner);
    const logo = await upload(owner, photoOf(gadget, "gadget", "photo", svg));

    const response = await media(`${logo}/raw`);

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/octet-stream");
  });

  test("an address gets 60 answers per minute, then 429", async () => {
    const path = `${await publicPhoto(owner)}/thumb`;
    const fromOneAddress = () => media(path, { "x-forwarded-for": "203.0.113.9" });

    const startedAt = performance.now();
    let served = 0;
    let response = await fromOneAddress();
    for (; response.status === 200 && served < 120; response = await fromOneAddress()) served++;

    expect(response.status).toBe(429);
    expect(served).toBeGreaterThanOrEqual(60);
    // The bucket refills by one token a second while the calls run.
    const refilled = Math.ceil((performance.now() - startedAt) / 1000);
    expect(served).toBeLessThanOrEqual(60 + refilled);
  });

  test("the query API refuses a malformed file id before the database sees it", async () => {
    const malformed = "not-a-uuid; DROP TABLE file_refs;--";
    expect(await queryAnonymously(PUBLIC_VARIANT_QN, malformed)).toMatchObject({
      status: 400,
      error: "validation_error",
    });
    expect(await queryAnonymously(PUBLIC_VARIANT_QN, UNKNOWN_ID)).toMatchObject({
      status: 200,
      data: null,
    });
  });

  test("the query that looks a file up across tenants does not exist", async () => {
    expect(stack.registry.getQueryHandler(PUBLIC_VARIANT_BY_FILE_REF_QN)).toBeUndefined();
    const { status } = await queryAnonymously(PUBLIC_VARIANT_BY_FILE_REF_QN, UNKNOWN_ID);
    expect(status).toBe(404);
  });
});

describe("one shared host serves the files of every tenant", () => {
  const stage = publicVariantStage({
    derivatives: { resolveApexTenant, publicTenantResolution: "fileRef" },
    features: [createTenantFeature()],
  });
  const { stack, seen, media, answer, publicPhoto, photoOf, upload, queryAnonymously } = stage;

  async function register<User extends SessionUser>(user: User): Promise<User> {
    const { tenantId: id } = user;
    await stack.http.writeOk(
      TenantHandlers.create,
      { id, key: `tenant-${id}`, name: "Gadget Shop" },
      TestUsers.systemAdmin,
    );
    return user;
  }
  const newTenant = () => register(userOfNewTenant(["Admin"]));
  beforeAll(async () => {
    await register(owner);
  });

  const askedTenants = () => seen.askedIfPublic.map(({ tenantId }) => tenantId);

  test("a public file is served and judged by the tenant it belongs to", async () => {
    const other = await newTenant();

    for (const user of [other, owner]) {
      const response = await media(`${await publicPhoto(user)}/thumb`);
      expect(response.status).toBe(200);
      expect(new Uint8Array(await response.arrayBuffer())).toEqual(VARIANT_BYTES);
    }

    expect(askedTenants()).toEqual([other.tenantId, owner.tenantId]);
  });

  test("one request costs one token of the limit of 60, not two", async () => {
    const path = `${await publicPhoto(await newTenant())}/thumb`;

    for (let call = 0; call < 31; call++) {
      expect((await media(path, { "x-forwarded-for": "203.0.113.31" })).status).toBe(200);
    }
  });

  test("a private file and an unknown one answer alike, by host and by query", async () => {
    const other = await newTenant();
    const id = await upload(other, photoOf(await stage.create(other)));

    for (const file of [id, UNKNOWN_ID]) {
      expect(await answer(`${file}/thumb`)).toEqual(NOT_FOUND);
      expect(await queryAnonymously(PUBLIC_VARIANT_BY_FILE_REF_QN, file)).toEqual({
        status: 200,
        data: null,
        error: undefined,
      });
    }

    expect(askedTenants()).toEqual([other.tenantId, other.tenantId]);
  });

  test("a host of no tenant is refused before the app is asked", async () => {
    const path = `${await publicPhoto(await newTenant())}/thumb`;

    expect(await answer(path, "unknown.example.com")).toEqual(NOT_FOUND);
    expect(seen.askedIfPublic).toEqual([]);

    expect((await media(path)).status).toBe(200);
  });

  test("a query without a host gets a public file of any tenant", async () => {
    const other = await newTenant();
    const photo = await publicPhoto(other);

    expect(await queryAnonymously(PUBLIC_VARIANT_BY_FILE_REF_QN, photo)).toMatchObject({
      status: 200,
      data: { dataBase64: Buffer.from(VARIANT_BYTES).toString("base64") },
    });
    expect(askedTenants()).toEqual([other.tenantId]);
  });

  test("the files of a disabled tenant are gone", async () => {
    const other = await newTenant();
    const path = `${await publicPhoto(other)}/thumb`;
    expect((await media(path)).status).toBe(200);

    await stack.http.writeOk(TenantHandlers.disable, { id: other.tenantId }, TestUsers.systemAdmin);

    expect(await answer(path)).toEqual(NOT_FOUND);
  });
});

describe("without a host resolver", () => {
  const { stack, queryAnonymously } = publicVariantStage({});

  test("no anonymous query for variants exists", async () => {
    expect(stack.registry.getQueryHandler(PUBLIC_VARIANT_QN)).toBeUndefined();
    expect((await queryAnonymously(PUBLIC_VARIANT_QN, UNKNOWN_ID)).status).toBe(404);
  });

  test("a shared host cannot be configured", () => {
    expect(() => createFileDerivativesFeature({ publicTenantResolution: "fileRef" })).toThrow(
      /publicTenantResolution requires resolveApexTenant/,
    );
  });
});
