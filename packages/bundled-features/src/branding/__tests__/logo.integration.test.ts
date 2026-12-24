import { beforeEach, describe, expect, test } from "bun:test";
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
  fileRefsTable,
} from "@cosmicdrift/kumiko-framework/files";
import {
  buildMultipartBody,
  colleagueOf,
  patchFileInstanceofForBunTest,
  userOfNewTenant,
  withEnv,
} from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { configStackForSuite } from "../../config/__tests__/config-stage.ts";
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

const SECRET = "logo-write-secret-0123456789abcdefghij";
const bearer = (secret: string): Record<string, string> => ({ Authorization: `Bearer ${secret}` });

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const PNG_A = new Uint8Array([...PNG_SIGNATURE, 1, 2, 3]);
const PNG_B = new Uint8Array([...PNG_SIGNATURE, 9, 9, 9, 9]);
const SVG = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script/></svg>');
const HTML = new TextEncoder().encode("<html><script>alert(1)</script></html>");

// Files and keys from before logos were marked and before branding left managed-pages.
const olderVersion = defineFeature("managed-pages", (r) => {
  r.requires({ features: ["config", "files"] });
  r.config({ keys: { brandingLogoFile: createTenantConfig("text", { default: "" }) } });
  r.writeHandler({
    name: "store-unmarked-logo",
    schema: z.object({}),
    access: { roles: ["TenantAdmin"] },
    handler: async (_event, ctx) => {
      const asSystem = { ...ctx, user: createSystemUser(ctx.user.tenantId) };
      const file = { fileName: "legacy-logo.png", mimeType: "image/png", data: PNG_A };
      return createFileRefFromBytes(asSystem, file);
    },
  });
});

/** An app whose logo belongs to the tenant of `admin`. */
async function logoStage(secret: string | undefined) {
  const admin = userOfNewTenant();
  const { tenantId } = admin;
  const storage = createInMemoryFileProvider();
  const extraRoutes = await withEnv({ [BRANDING_LOGO_WRITE_SECRET_ENV]: secret }, () =>
    createBrandingLogoRoutes({ tenantId }),
  );
  const { stack, set, setOutcome } = configStackForSuite(
    [createFileFoundationFeature(), createFilesFeature(), createBrandingFeature(), olderVersion],
    {
      files: { storageProvider: storage },
      anonymousAccess: { defaultTenantId: tenantId },
      extraRoutes,
    },
  );

  return {
    stack,
    admin,
    set,
    setLogo: (fileRefId: string) => set(admin, BRANDING_QN.logoFile, fileRefId),
    setLogoOutcome: (fileRefId: string) => setOutcome(admin, BRANDING_QN.logoFile, fileRefId),
    logoFile: async () => {
      const query = BRANDING_TOKENS_QUERY_QN;
      return (await stack.http.queryOk<{ logoFile: string }>(query, {}, admin)).logoFile;
    },
    put: (body: Uint8Array, contentType = "image/png", authorization = bearer(SECRET)) =>
      stack.app.request(BRANDING_LOGO_WRITE_ROUTE, {
        method: "PUT",
        headers: { ...authorization, "Content-Type": contentType, "X-File-Name": "logo.png" },
        body: Buffer.from(body),
      }),
    remove: (authorization = bearer(SECRET)) =>
      stack.app.request(BRANDING_LOGO_WRITE_ROUTE, { method: "DELETE", headers: authorization }),
    /** What a visitor of the public route gets. */
    visit: async (search = "", headers: Record<string, string> = {}) => {
      const response = await stack.app.request(`${BRANDING_LOGO_ROUTE}${search}`, { headers });
      const bytes = new Uint8Array(await response.arrayBuffer());
      return { status: response.status, headers: response.headers, bytes };
    },
    storeUnmarkedLogo: async () =>
      (
        await stack.http.writeOk<{ id: string }>(
          "managed-pages:write:store-unmarked-logo",
          {},
          admin,
        )
      ).id,
    liveFiles: async () => {
      const rows = await selectMany<{ id: string }>(stack.db, fileRefsTable, { isDeleted: false });
      return rows.map(({ id }) => id).sort();
    },
    storedContents: () => Promise.all(storage.keys().map((key) => storage.read(key))),
  };
}

describe("with a write secret", async () => {
  const {
    stack,
    admin,
    setLogo,
    setLogoOutcome,
    logoFile,
    put,
    remove,
    visit,
    storeUnmarkedLogo,
    liveFiles,
    storedContents,
  } = await logoStage(SECRET);
  const INVALID_LOGO = "400 validation_error invalid_logo_file";
  const settingsScreen = { actionForm: BRANDING_SETTINGS_SCREEN_QN, fieldName: "logoFile" };

  beforeEach(async () => {
    await stack.redis.flushNamespace();
    expect((await remove()).status).toBe(204);
  });

  async function putLogo(bytes: Uint8Array): Promise<string> {
    const response = await put(bytes);
    expect(response.status).toBe(200);
    const body: { logoFile: string } = await response.json();
    return body.logoFile;
  }
  async function upload(user: typeof admin, fields: Record<string, string>) {
    patchFileInstanceofForBunTest();
    const form = new FormData();
    form.append("file", new File([PNG_A], "logo.png", { type: "image/png" }));
    for (const [name, value] of Object.entries(fields)) form.append(name, value);
    const { body, contentType } = await buildMultipartBody(form);
    const headers = { ...bearer(await stack.jwt.sign(user)), "Content-Type": contentType };
    return stack.app.request("/api/files", { method: "POST", headers, body });
  }
  async function uploadedId(user: typeof admin, fields: Record<string, string>): Promise<string> {
    const response = await upload(user, fields);
    expect(response.status).toBe(201);
    const body: { id: string } = await response.json();
    return body.id;
  }

  test("a logo uploaded and saved in the settings screen is served", async () => {
    const id = await uploadedId(admin, settingsScreen);
    await setLogo(id);
    expect(await logoFile()).toBe(id);
    const served = await visit();
    expect(served).toMatchObject({ status: 200, bytes: PNG_A });
    const etag = served.headers.get("etag") ?? "";
    expect((await visit("", { "If-None-Match": etag })).status).toBe(304);
  });

  // The third is the pseudo-entity of an old client, the last one a forged logo marker.
  test.each([
    ["an unknown field", { ...settingsScreen, fieldName: "nope" }],
    ["a field that holds no file", { ...settingsScreen, fieldName: "title" }],
    ["the edited config itself", { entityType: "__config-edit__", fieldName: "logoFile" }],
    ["the logo entity", { entityType: "branding-logo", entityId: "logo", fieldName: "logo" }],
  ])("an upload for %s is refused", async (_name, fields) => {
    expect((await upload(admin, fields)).status).toBe(400);
  });

  test("an upload is refused to a user who may not write the settings screen", async () => {
    expect((await upload(colleagueOf(admin, ["User"]), settingsScreen)).status).toBe(403);
  });

  test.each([
    ["a file uploaded elsewhere", () => uploadedId(admin, {})],
    ["the logo upload of another tenant", () => uploadedId(userOfNewTenant(), settingsScreen)],
    ["an unmarked file of the system", storeUnmarkedLogo],
  ])("%s cannot become the logo", async (_name, store) => {
    expect(await setLogoOutcome(await store())).toBe(INVALID_LOGO);
    expect(await logoFile()).toBe("");
    expect((await visit()).status).toBe(404);
  });

  test("PUT publishes a logo that browsers revalidate, or keep under its version", async () => {
    expect((await visit()).status).toBe(404);
    const id = await putLogo(PNG_A);
    expect(await logoFile()).toBe(id);

    const served = await visit();
    expect(served).toMatchObject({ status: 200, bytes: PNG_A });
    expect(served.headers.get("content-type")).toBe("image/png");
    expect(served.headers.get("cache-control")).not.toContain("immutable");
    expect((await visit(`?v=${id}`)).headers.get("cache-control")).toContain("immutable");

    const etag = served.headers.get("etag") ?? "";
    expect(etag).not.toBe("");
    const revalidated = await visit("", { "If-None-Match": etag });
    expect(revalidated).toMatchObject({ status: 304, bytes: new Uint8Array() });
    for (const { headers } of [served, revalidated]) {
      expect(headers.get("vary")).toBe("Host");
      expect(headers.get("x-content-type-options")).toBe("nosniff");
    }
  });

  test("a second PUT replaces the logo and keeps the file of the first", async () => {
    const first = await putLogo(PNG_A);
    const second = await putLogo(PNG_B);
    expect(second).not.toBe(first);
    expect(await logoFile()).toBe(second);
    expect((await visit()).bytes).toEqual(PNG_B);
    expect(await liveFiles()).toEqual(expect.arrayContaining([first, second]));
  });

  test("DELETE takes the logo down and keeps its file", async () => {
    const id = await putLogo(PNG_A);
    expect((await remove()).status).toBe(204);
    expect(await logoFile()).toBe("");
    expect((await visit()).status).toBe(404);
    expect(await liveFiles()).toContain(id);
  });

  test("neither PUT nor DELETE purges a file the setting was pointed at by hand", async () => {
    const chosen = await putLogo(PNG_A);
    await setLogo(chosen);
    await putLogo(PNG_B);
    expect(await liveFiles()).toContain(chosen);

    await setLogo(chosen);
    expect((await remove()).status).toBe(204);
    expect(await liveFiles()).toContain(chosen);
    expect(await storedContents()).toContainEqual(PNG_A);
  });

  test("without the right secret nothing is written or taken down", async () => {
    const id = await putLogo(PNG_A);
    const before = await liveFiles();
    for (const authorization of [{}, bearer(`${SECRET}x`)]) {
      expect((await put(PNG_B, "image/png", authorization)).status).toBe(401);
      expect((await remove(authorization)).status).toBe(401);
    }
    expect(await logoFile()).toBe(id);
    expect(await liveFiles()).toEqual(before);
  });

  const oversized = new Uint8Array(LOGO_MAX_BYTES + 1);
  oversized.set(PNG_A);
  test.each([
    ["an SVG", SVG, "image/svg+xml", 415],
    ["HTML declared as PNG", HTML, "image/png", 422],
    ["a file over 1 MB", oversized, "image/png", 413],
  ])("%s is refused and not stored", async (_name, bytes, contentType, status) => {
    const [files, contents] = [await liveFiles(), await storedContents()];
    expect((await put(bytes, contentType)).status).toBe(status);
    expect(await logoFile()).toBe("");
    expect(await liveFiles()).toEqual(files);
    expect((await storedContents()).length).toBe(contents.length);
  });

  test("an anonymous caller of the API cannot ask for another tenant's logo", async () => {
    await putLogo(PNG_A);
    const ask = (headers: Record<string, string> = {}) =>
      stack.http.raw(
        "POST",
        "/api/query",
        { type: BRANDING_LOGO_CONTENT_QN, payload: {} },
        headers,
      );
    const foreign = await ask({ "X-Tenant": userOfNewTenant().tenantId });
    expect(foreign.ok).toBe(false);
    expect(await foreign.text()).not.toContain("dataBase64");
    const own = await ask();
    expect(own.status).toBe(200);
    expect(await own.text()).toContain("dataBase64");
  });
});

describe("without a write secret", async () => {
  const { admin, set, logoFile, put, remove, visit, storeUnmarkedLogo } =
    await logoStage(undefined);

  test("there are no write routes, but a logo stored by an older version is served", async () => {
    // Before any read: a write to the old key does not renew a cached empty new one.
    const id = await storeUnmarkedLogo();
    await set(admin, LEGACY_BRANDING_QN.logoFile, id);

    expect((await put(PNG_B)).status).toBe(404);
    expect((await remove()).status).toBe(404);
    expect(await logoFile()).toBe(id);
    expect(await visit()).toMatchObject({ status: 200, bytes: PNG_A });
  });
});
