// GET /api/schema is the only way a client gets the
// AppSchema now — HTML never carries it. anonymousAccess is deliberately
// wired here (like http-route-entry.integration.test.ts): without it, a
// wrongly-mounted route (jwtGuard skipping instead of rejecting) would
// still 401 on a missing token and mask the "anonymous user reaches the
// schema" bug the anonymous-401 test exists to catch.

import { describe, expect, test } from "bun:test";
import { setupTestStackForSuite } from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { createEntity, defineFeature } from "../../engine/index.ts";
import type { TenantId } from "../../engine/types/identifiers.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import { Routes } from "../api-constants.ts";
import { AUTH_COOKIE_BASE } from "../session-cookies.ts";

const TENANT_ID = "00000000-0000-4000-8000-000000000001" as TenantId;
const SCHEMA_PATH = `/api${Routes.schema}`;

const schemaRouteFeature = defineFeature("schema-route-fixture", (r) => {
  r.entity(createEntity({ name: "widget", fields: {} }));
  r.screen({
    id: "widget-list",
    type: "entityList",
    entity: "widget",
    columns: ["id"],
  });
  r.screen({
    id: "admin-only",
    type: "entityList",
    entity: "widget",
    columns: ["id"],
    access: { roles: ["Admin"] },
  });
  r.queryHandler({
    name: "widget:detail",
    schema: z.object({}),
    handler: async () => ({ id: "1" }),
    access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
  });
  r.queryHandler({
    name: "widget:admin-docs",
    schema: z.object({}),
    handler: async () => ({ rows: [], nextCursor: null }),
    access: { roles: ["Admin"] },
  });
  r.screen({
    id: "widget-expand",
    type: "entityList",
    entity: "widget",
    columns: ["id"],
    expandableRow: {
      kind: "relatedList",
      title: "Docs",
      query: "schema-route-fixture:query:widget:admin-docs",
      columns: ["id"],
    },
  });
  r.screen({
    id: "widget-edit",
    type: "entityEdit",
    entity: "widget",
    dormant: true,
    layout: {
      sections: [
        { fields: ["id"] },
        {
          kind: "relatedList",
          title: "Docs",
          query: "schema-route-fixture:query:widget:admin-docs",
          columns: ["id"],
        },
      ],
    },
  });
  r.screen({
    id: "widget-detail",
    type: "projectionDetail",
    query: "schema-route-fixture:query:widget:detail",
    metrics: [{ field: "id", label: "Docs", navigate: { tab: "docs" } }],
    layout: {
      mode: "tabs",
      sections: [
        { id: "main", title: "Main", fields: ["id"] },
        {
          id: "docs",
          kind: "relatedList",
          title: "Docs",
          query: "schema-route-fixture:query:widget:admin-docs",
          columns: ["id"],
        },
      ],
    },
  });
  r.nav({ id: "widget-list", label: "Widgets", screen: "widget-list" });
  r.nav({ id: "admin-only", label: "Admin Only", screen: "admin-only" });
});

const stack = setupTestStackForSuite(() => ({
  features: [schemaRouteFeature],
  anonymousAccess: { defaultTenantId: TENANT_ID },
}));

type User = Parameters<typeof stack.jwt.sign>[0];
type Screen = {
  id: string;
  expandableRow?: unknown;
  layout?: { sections: Array<{ id?: string; kind?: string }> };
  metrics?: Array<{ navigate?: unknown }>;
};
type SchemaBody = { features: Array<{ featureName: string; screens: Screen[] }> };

async function getSchema(user?: User, headers: Record<string, string> = {}) {
  const auth: Record<string, string> = user
    ? { Authorization: `Bearer ${await stack.jwt.sign(user)}` }
    : {};
  return stack.app.request(SCHEMA_PATH, { headers: { ...auth, ...headers } });
}

async function fixtureScreens(res: Response): Promise<Screen[] | undefined> {
  const body = (await res.json()) as SchemaBody;
  return body.features.find((f) => f.featureName === "schema-route-fixture")?.screens;
}

describe("GET /api/schema", () => {
  test("anonymous → 401, no schema leaked", async () => {
    const res = await stack.app.request(SCHEMA_PATH);
    expect(res.status).toBe(401);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe("missing_token");
  });

  test("signed-in user via Bearer token → 200 with the registry's schema, strong ETag, private/no-cache", async () => {
    const res = await getSchema(TestUsers.user);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("application/json");
    const cacheControl = res.headers.get("cache-control") ?? "";
    expect(cacheControl).toContain("private");
    expect(cacheControl).toContain("no-cache");
    expect(cacheControl).not.toContain("public");
    expect(cacheControl).not.toContain("no-store");
    const etag = res.headers.get("etag");
    expect(etag).toMatch(/^"/);
    expect(etag).not.toMatch(/^W\//);
    const body = (await res.json()) as { features: Array<{ featureName: string }> };
    expect(body.features.length).toBeGreaterThan(0);
    expect(body.features.some((f) => f.featureName === "schema-route-fixture")).toBe(true);
  });

  test("signed-in user via kumiko_auth cookie → 200", async () => {
    const token = await stack.jwt.sign(TestUsers.user);
    const res = await stack.app.request(SCHEMA_PATH, {
      headers: { Cookie: `${AUTH_COOKIE_BASE}=${token}` },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { features: Array<{ featureName: string }> };
    expect(body.features.length).toBeGreaterThan(0);
  });

  test("matching If-None-Match → 304 with no body, ETag kept", async () => {
    const first = await getSchema(TestUsers.user);
    const etag = first.headers.get("etag");
    expect(etag).toBeTruthy();

    const second = await getSchema(TestUsers.user, { "If-None-Match": etag ?? "" });
    expect(second.status).toBe(304);
    expect(await second.text()).toBe("");
    expect(second.headers.get("etag")).toBe(etag);
  });

  test("anonymous with a valid If-None-Match → still 401, not 304", async () => {
    const authed = await getSchema(TestUsers.user);
    const etag = authed.headers.get("etag");
    expect(etag).toBeTruthy();

    const res = await getSchema(undefined, { "If-None-Match": etag ?? "" });
    expect(res.status).toBe(401);
  });

  test("role projection: Admin sees the role-gated screen, User does not", async () => {
    const screenIds = async (res: Response) => (await fixtureScreens(res))?.map((s) => s.id).sort();

    const adminRes = await getSchema(TestUsers.admin);
    expect(await screenIds(adminRes)).toEqual([
      "admin-only",
      "widget-detail",
      "widget-edit",
      "widget-expand",
      "widget-list",
    ]);

    const userRes = await getSchema(TestUsers.user);
    expect(await screenIds(userRes)).toEqual([
      "widget-detail",
      "widget-edit",
      "widget-expand",
      "widget-list",
    ]);

    // Different bodies must carry different (strong) ETags.
    expect(adminRes.headers.get("etag")).not.toBe(userRes.headers.get("etag"));
  });

  test("role projection: one role's ETag sent by a different role never 304s", async () => {
    const adminRes = await getSchema(TestUsers.admin);
    const adminEtag = adminRes.headers.get("etag");
    expect(adminEtag).toBeTruthy();

    const userRes = await getSchema(TestUsers.user, { "If-None-Match": adminEtag ?? "" });
    expect(userRes.status).toBe(200);
  });

  test("relatedList tab whose query the role cannot run is absent from that role's schema", async () => {
    const tabIds = async (user: User) => {
      const screens = await fixtureScreens(await getSchema(user));
      const detail = screens?.find((s) => s.id === "widget-detail");
      return (detail?.layout?.sections ?? []).map((s) => s.id ?? "");
    };

    expect(await tabIds(TestUsers.admin)).toEqual(["main", "docs"]);
    expect(await tabIds(TestUsers.user)).toEqual(["main"]);
  });

  test("expandableRow, entityEdit section and a metric pointing at the removed tab follow the same query gate", async () => {
    const screensOf = async (user: User) => {
      const screens = await fixtureScreens(await getSchema(user));
      return (id: string): Screen | undefined => screens?.find((s) => s.id === id);
    };

    const asAdmin = await screensOf(TestUsers.admin);
    expect(asAdmin("widget-expand")?.expandableRow).toBeDefined();
    expect(asAdmin("widget-edit")?.layout?.sections.map((s) => s.kind)).toEqual([
      undefined,
      "relatedList",
    ]);
    expect(asAdmin("widget-detail")?.metrics?.[0]?.navigate).toEqual({ tab: "docs" });

    const asUser = await screensOf(TestUsers.user);
    expect(asUser("widget-expand")?.expandableRow).toBeUndefined();
    expect(asUser("widget-edit")?.layout?.sections.map((s) => s.kind)).toEqual([undefined]);
    expect(asUser("widget-detail")?.metrics?.[0]?.navigate).toBeUndefined();
  });
});
