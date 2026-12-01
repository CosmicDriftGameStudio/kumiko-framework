import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  createSystemUser,
  createTenantConfig,
  defineFeature,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  createFileRefFromBytes,
  createFilesFeature,
  createInMemoryFileProvider,
  type FileStorageProvider,
  fileRefsTable,
} from "@cosmicdrift/kumiko-framework/files";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import {
  buildMultipartBody,
  expectErrorIncludes,
  patchFileInstanceofForBunTest,
  withEnv,
} from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import { createConfigAccessorFactory, createConfigFeature } from "../../config/feature.ts";
import { createConfigResolver } from "../../config/resolver.ts";
import { configValuesTable } from "../../config/table.ts";
import { createFileFoundationFeature } from "../../file-foundation/index.ts";
import {
  BRANDING_LOGO_CONTENT_QN,
  BRANDING_LOGO_ROUTE,
  BRANDING_LOGO_WRITE_ROUTE,
  BRANDING_LOGO_WRITE_SECRET_ENV,
  BRANDING_QN,
  BRANDING_SETTINGS_SCREEN_QN,
  BRANDING_TOKENS_QUERY_QN,
  createBrandingFeature,
  createBrandingLogoRoutes,
  LOGO_MAX_BYTES,
} from "../index.ts";
import { LEGACY_BRANDING_QN } from "../legacy-fallback.ts";

const TENANT = testTenantId(1);
const SECRET = "logo-write-secret-0123456789abcdefghij";
const admin = createTestUser({ id: 1, roles: ["TenantAdmin"], tenantId: TENANT });
const bearer = (secret: string) => ({ Authorization: `Bearer ${secret}` });

const PNG_A = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const PNG_B = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 9, 9, 9, 9]);
const SVG = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script/></svg>');
const HTML = new TextEncoder().encode("<html><script>alert(1)</script></html>");

// Stand-in for the pre-move managed-pages registration, so a legacy logo-file value can be
// stored through config:write:set (the legacy key has no validation).
const legacyKeyHolder = defineFeature("managed-pages", (r) => {
  r.requires({ features: ["config"] });
  r.config({ keys: { brandingLogoFile: createTenantConfig("text", { default: "" }) } });
});

// Stores a file the way the system user did before logo files were marked: no entity marker.
const unmarkedSystemFileFixture = defineFeature("unmarked-system-file-fixture", (r) => {
  r.requires({ features: ["files"] });
  r.writeHandler({
    name: "store",
    schema: z.object({}),
    access: { roles: ["TenantAdmin"] },
    handler: async (_event, ctx) => {
      const created = await createFileRefFromBytes(
        { ...ctx, user: createSystemUser(ctx.user.tenantId) },
        { fileName: "legacy-logo.png", mimeType: "image/png", data: PNG_A },
      );
      if (!created.isSuccess) return created;
      return { isSuccess: true as const, data: { fileRefId: created.data.id } };
    },
  });
});

type Mounted = { stack: TestStack; storage: Map<string, Uint8Array> };

async function mountStack(routes: ReturnType<typeof createBrandingLogoRoutes>): Promise<Mounted> {
  const resolver = createConfigResolver();
  const memory = createInMemoryFileProvider();
  const storage = new Map<string, Uint8Array>();
  const provider: FileStorageProvider = {
    ...memory,
    write: async (key, data, ...rest) => {
      storage.set(key, data);
      return memory.write(key, data, ...rest);
    },
    delete: async (key) => {
      storage.delete(key);
      return memory.delete(key);
    },
  };
  const stack = await setupTestStack({
    features: [
      createConfigFeature(),
      createFileFoundationFeature(),
      createFilesFeature(),
      createBrandingFeature(),
      legacyKeyHolder,
      unmarkedSystemFileFixture,
    ],
    files: { storageProvider: provider },
    extraContext: ({ registry }) => ({
      configResolver: resolver,
      configAccessorFactory: createConfigAccessorFactory(registry, resolver),
    }),
    anonymousAccess: { defaultTenantId: TENANT },
    extraRoutes: routes,
  });
  await unsafePushTables(stack.db, { configValuesTable });
  return { stack, storage };
}

async function put(
  stack: TestStack,
  body: Uint8Array,
  contentType: string,
  headers: Record<string, string> = bearer(SECRET),
): Promise<Response> {
  return stack.app.request(BRANDING_LOGO_WRITE_ROUTE, {
    method: "PUT",
    headers: { ...headers, "Content-Type": contentType, "X-File-Name": "logo.png" },
    body: Buffer.from(body),
  });
}

async function logoFileOf(stack: TestStack): Promise<string> {
  const tokens = await stack.http.queryOk<{ logoFile: string }>(
    BRANDING_TOKENS_QUERY_QN,
    {},
    admin,
  );
  return tokens.logoFile;
}

async function liveFileRefIds(stack: TestStack): Promise<string[]> {
  const rows = await selectMany<{ id: string }>(stack.db, fileRefsTable, { isDeleted: false });
  return rows.map((row) => row.id);
}

describe("branding logo :: with write secret", () => {
  let mounted: Mounted;
  const stack = () => mounted.stack;

  beforeAll(async () => {
    mounted = await withEnv({ [BRANDING_LOGO_WRITE_SECRET_ENV]: SECRET }, () =>
      mountStack(createBrandingLogoRoutes({ tenantId: TENANT })),
    );
  });
  afterAll(async () => {
    await mounted.stack.cleanup();
  });
  beforeEach(async () => {
    await stack().redis.flushNamespace();
    if ((await logoFileOf(stack())) !== "") {
      const res = await stack().app.request(BRANDING_LOGO_WRITE_ROUTE, {
        method: "DELETE",
        headers: bearer(SECRET),
      });
      expect(res.status).toBe(204);
    }
  });

  const uploadFor = async (
    user: typeof admin,
    fields: Record<string, string>,
    bytes: Uint8Array<ArrayBuffer> = PNG_A,
  ): Promise<Response> => {
    patchFileInstanceofForBunTest();
    const form = new FormData();
    form.append("file", new File([bytes], "logo.png", { type: "image/png" }));
    for (const [name, value] of Object.entries(fields)) form.append(name, value);
    const { body, contentType } = await buildMultipartBody(form);
    return stack().app.request("/api/files", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${await stack().jwt.sign(user)}`,
        "Content-Type": contentType,
      },
      body,
    });
  };
  const screenFields = { actionForm: BRANDING_SETTINGS_SCREEN_QN, fieldName: "logoFile" };

  test("an upload from the settings screen, saved into logo-file, is served; revalidation answers 304", async () => {
    const res = await uploadFor(admin, screenFields);
    expect(res.status).toBe(201);
    const { id } = (await res.json()) as { id: string };
    await stack().http.writeOk("config:write:set", { key: BRANDING_QN.logoFile, value: id }, admin);
    expect(await logoFileOf(stack())).toBe(id);

    const served = await stack().app.request(BRANDING_LOGO_ROUTE);
    expect(served.status).toBe(200);
    expect(new Uint8Array(await served.arrayBuffer())).toEqual(PNG_A);
    const revalidated = await stack().app.request(BRANDING_LOGO_ROUTE, {
      headers: { "If-None-Match": served.headers.get("etag") ?? "" },
    });
    expect(revalidated.status).toBe(304);
  });

  test("the screen upload is refused without write access to the screen, and for an unknown field", async () => {
    const reader = createTestUser({ id: 2, roles: ["User"], tenantId: TENANT });
    expect((await uploadFor(reader, screenFields)).status).toBe(403);
    expect((await uploadFor(admin, { ...screenFields, fieldName: "nope" })).status).toBe(400);
    expect((await uploadFor(admin, { ...screenFields, fieldName: "title" })).status).toBe(400);
    // The pseudo-entity of the old client is no upload target.
    expect(
      (await uploadFor(admin, { entityType: "__config-edit__", fieldName: "logoFile" })).status,
    ).toBe(400);
  });

  test("a client cannot choose the logo marker, and a plain upload fails the set check", async () => {
    const forged = await uploadFor(admin, {
      entityType: "branding-logo",
      entityId: "logo",
      fieldName: "logo",
    });
    expect(forged.status).toBe(400);

    const plain = (await (await uploadFor(admin, {})).json()) as { id: string };
    const error = await stack().http.writeErr(
      "config:write:set",
      { key: BRANDING_QN.logoFile, value: plain.id },
      admin,
    );
    expectErrorIncludes(error, "invalid_logo_file");
    expect(await logoFileOf(stack())).toBe("");
    expect((await stack().app.request(BRANDING_LOGO_ROUTE)).status).toBe(404);
  });

  test("another tenant's screen upload cannot be set as this tenant's logo", async () => {
    const other = createTestUser({ id: 3, roles: ["TenantAdmin"], tenantId: testTenantId(2) });
    const { id } = (await (await uploadFor(other, screenFields)).json()) as { id: string };
    const error = await stack().http.writeErr(
      "config:write:set",
      { key: BRANDING_QN.logoFile, value: id },
      admin,
    );
    expectErrorIncludes(error, "invalid_logo_file");
    expect(await logoFileOf(stack())).toBe("");
  });

  test("404 without a logo; after PUT the public route serves the same bytes", async () => {
    expect((await stack().app.request(BRANDING_LOGO_ROUTE)).status).toBe(404);

    const res = await put(stack(), PNG_A, "image/png");
    expect(res.status).toBe(200);
    const { logoFile } = (await res.json()) as { logoFile: string };
    expect(await logoFileOf(stack())).toBe(logoFile);

    const served = await stack().app.request(BRANDING_LOGO_ROUTE);
    expect(served.status).toBe(200);
    expect(served.headers.get("content-type")).toBe("image/png");
    expect(served.headers.get("x-content-type-options")).toBe("nosniff");
    expect(served.headers.get("vary")).toBe("Host");
    expect(new Uint8Array(await served.arrayBuffer())).toEqual(PNG_A);

    const etag = served.headers.get("etag") ?? "";
    expect(etag).not.toBe("");
    const revalidated = await stack().app.request(BRANDING_LOGO_ROUTE, {
      headers: { "If-None-Match": etag },
    });
    expect(revalidated.status).toBe(304);
    expect(await revalidated.text()).toBe("");
    expect(revalidated.headers.get("vary")).toBe("Host");
    expect(revalidated.headers.get("x-content-type-options")).toBe("nosniff");

    const pinned = await stack().app.request(`${BRANDING_LOGO_ROUTE}?v=${logoFile}`);
    expect(pinned.headers.get("cache-control")).toContain("immutable");
    expect(served.headers.get("cache-control")).not.toContain("immutable");
  });

  test("PUT without or with a wrong bearer is 401 and leaves the logo unchanged", async () => {
    const before = await liveFileRefIds(stack());
    expect((await put(stack(), PNG_A, "image/png", {})).status).toBe(401);
    expect((await put(stack(), PNG_A, "image/png", bearer(`${SECRET}x`))).status).toBe(401);
    expect(
      (await stack().app.request(BRANDING_LOGO_WRITE_ROUTE, { method: "DELETE" })).status,
    ).toBe(401);
    expect(await logoFileOf(stack())).toBe("");
    expect(await liveFileRefIds(stack())).toEqual(before);
  });

  test("an SVG, or HTML bytes declared as PNG, are rejected and create no FileRef", async () => {
    const before = await liveFileRefIds(stack());
    const storedBefore = mounted.storage.size;
    expect((await put(stack(), SVG, "image/svg+xml")).status).toBe(415);
    expect((await put(stack(), HTML, "image/png")).status).toBe(422);
    expect(await logoFileOf(stack())).toBe("");
    expect(await liveFileRefIds(stack())).toEqual(before);
    expect(mounted.storage.size).toBe(storedBefore);
  });

  test("a body over 1 MB is 413", async () => {
    const big = new Uint8Array(LOGO_MAX_BYTES + 1);
    big.set(PNG_A);
    expect((await put(stack(), big, "image/png")).status).toBe(413);
    expect(await logoFileOf(stack())).toBe("");
  });

  test("a second PUT replaces the logo and leaves the old FileRef as an orphan", async () => {
    const first = (await (await put(stack(), PNG_A, "image/png")).json()) as { logoFile: string };
    const second = (await (await put(stack(), PNG_B, "image/png")).json()) as { logoFile: string };
    expect(second.logoFile).not.toBe(first.logoFile);
    expect(await logoFileOf(stack())).toBe(second.logoFile);
    expect(await liveFileRefIds(stack())).toEqual(
      expect.arrayContaining([first.logoFile, second.logoFile]),
    );
    const served = await stack().app.request(BRANDING_LOGO_ROUTE);
    expect(new Uint8Array(await served.arrayBuffer())).toEqual(PNG_B);
  });

  test("DELETE answers 204 and the public route 404s", async () => {
    const { logoFile } = (await (await put(stack(), PNG_A, "image/png")).json()) as {
      logoFile: string;
    };
    const res = await stack().app.request(BRANDING_LOGO_WRITE_ROUTE, {
      method: "DELETE",
      headers: bearer(SECRET),
    });
    expect(res.status).toBe(204);
    expect(await logoFileOf(stack())).toBe("");
    expect((await stack().app.request(BRANDING_LOGO_ROUTE)).status).toBe(404);
    expect(await liveFileRefIds(stack())).toContain(logoFile);
  });

  test("a FileRef that logo-file points at is never purged by PUT or DELETE", async () => {
    const { logoFile: foreign } = (await (await put(stack(), PNG_A, "image/png")).json()) as {
      logoFile: string;
    };
    const setLogoFile = (value: string) =>
      stack().http.writeOk("config:write:set", { key: BRANDING_QN.logoFile, value }, admin);

    await setLogoFile(foreign);
    expect((await put(stack(), PNG_B, "image/png")).status).toBe(200);
    expect(await liveFileRefIds(stack())).toContain(foreign);

    await setLogoFile(foreign);
    const res = await stack().app.request(BRANDING_LOGO_WRITE_ROUTE, {
      method: "DELETE",
      headers: bearer(SECRET),
    });
    expect(res.status).toBe(204);
    expect(await liveFileRefIds(stack())).toContain(foreign);
    expect([...mounted.storage.values()]).toContainEqual(PNG_A);
  });

  test("over /api an anonymous caller cannot pick another tenant's logo", async () => {
    await put(stack(), PNG_A, "image/png");
    const ask = (tenantHeader: Record<string, string>) =>
      stack().app.request("/api/query", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...tenantHeader },
        body: JSON.stringify({ type: BRANDING_LOGO_CONTENT_QN, payload: {} }),
      });
    const foreign = await ask({ "X-Tenant": testTenantId(2) });
    expect(foreign.ok).toBe(false);
    expect(await foreign.text()).not.toContain("dataBase64");
    expect((await ask({})).ok).toBe(true);
  });

  const storeUnmarkedSystemFile = async (): Promise<string> =>
    (
      await stack().http.writeOk<{ fileRefId: string }>(
        "unmarked-system-file-fixture:write:store",
        {},
        admin,
      )
    ).fileRefId;

  test("a system-written file without a logo marker cannot be newly set as the logo", async () => {
    const fileRefId = await storeUnmarkedSystemFile();
    const error = await stack().http.writeErr(
      "config:write:set",
      { key: BRANDING_QN.logoFile, value: fileRefId },
      admin,
    );
    expectErrorIncludes(error, "invalid_logo_file");
    expect(await logoFileOf(stack())).toBe("");
    expect((await stack().app.request(BRANDING_LOGO_ROUTE)).status).toBe(404);
  });
});

describe("branding logo :: stored before the marker existed", () => {
  let mounted: Mounted;

  beforeAll(async () => {
    mounted = await withEnv({ [BRANDING_LOGO_WRITE_SECRET_ENV]: SECRET }, () =>
      mountStack(createBrandingLogoRoutes({ tenantId: TENANT })),
    );
  });
  afterAll(async () => {
    await mounted.stack.cleanup();
  });

  // Own stack with no earlier read: a legacy-key write does not invalidate a cached empty new-key value.
  test("a legacy-key logo without a marker is still served", async () => {
    const { stack } = mounted;
    const { fileRefId } = await stack.http.writeOk<{ fileRefId: string }>(
      "unmarked-system-file-fixture:write:store",
      {},
      admin,
    );
    await stack.http.writeOk(
      "config:write:set",
      { key: LEGACY_BRANDING_QN.logoFile, value: fileRefId },
      admin,
    );
    expect(await logoFileOf(stack)).toBe(fileRefId);
    const served = await stack.app.request(BRANDING_LOGO_ROUTE);
    expect(served.status).toBe(200);
    expect(new Uint8Array(await served.arrayBuffer())).toEqual(PNG_A);
  });
});

describe("branding logo :: without write secret", () => {
  let mounted: Mounted;

  beforeAll(async () => {
    mounted = await withEnv({ [BRANDING_LOGO_WRITE_SECRET_ENV]: undefined }, () =>
      mountStack(createBrandingLogoRoutes({ tenantId: TENANT })),
    );
  });
  afterAll(async () => {
    await mounted.stack.cleanup();
  });
  afterEach(async () => {
    await mounted.stack.redis.flushNamespace();
  });

  test("the write routes do not exist, the public route still answers", async () => {
    const { stack } = mounted;
    expect((await put(stack, PNG_A, "image/png")).status).toBe(404);
    expect(
      (
        await stack.app.request(BRANDING_LOGO_WRITE_ROUTE, {
          method: "DELETE",
          headers: bearer(SECRET),
        })
      ).status,
    ).toBe(404);
    expect((await stack.app.request(BRANDING_LOGO_ROUTE)).status).toBe(404);
  });
});
