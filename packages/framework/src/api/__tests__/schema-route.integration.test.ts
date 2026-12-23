// GET /api/schema is the only way a client gets the AppSchema. anonymousAccess is on, as in
// http-routes.integration.test.ts: without it a route mounted outside the session guard would
// still answer 401 and hide that visitors reach the schema.

import { describe, expect, test } from "bun:test";
import { setupTestStackForSuite } from "@cosmicdrift/kumiko-testing/helpers";
import { createEntity, defineFeature, type SessionUser } from "../../engine/index.ts";
import type { EntityListScreenDefinition } from "../../engine/types/screen.ts";
import { createTestUser, TestUsers, testTenantId } from "../../seeding/seed-users.ts";
import {
  type ApiCall,
  okBody,
  probeQueryHandler,
  refusalOf,
  send,
  sessionCookie,
  TENANT,
} from "./api-stage.ts";

const list = (id: string, entity: string): EntityListScreenDefinition => ({
  id,
  type: "entityList",
  entity,
  columns: ["id"],
});

const DOCS = { title: "Docs", query: "widgets:query:admin-docs", columns: ["id"] };
const DOCS_LIST = { kind: "relatedList" as const, ...DOCS };

const widgets = defineFeature("widgets", (r) => {
  r.entity(createEntity({ name: "widget", fields: {} }));
  r.queryHandler(probeQueryHandler("detail", ["Admin", "User"]));
  r.queryHandler(probeQueryHandler("admin-docs", ["Admin"]));
  r.screen(list("plain", "widget"));
  r.screen({ ...list("admin-only", "widget"), access: { roles: ["Admin"] } });
  r.screen({ ...list("expandable", "widget"), expandableRow: DOCS_LIST });
  r.screen({
    id: "edit",
    type: "entityEdit",
    entity: "widget",
    dormant: true,
    layout: { sections: [{ fields: ["id"] }, DOCS_LIST] },
  });
  r.screen({
    id: "detail",
    type: "projectionDetail",
    query: "widgets:query:detail",
    metrics: [{ field: "id", label: "Docs", navigate: { tab: "docs" } }],
    layout: {
      mode: "tabs",
      sections: [
        { id: "main", title: "Main", fields: ["id"] },
        { id: "docs", ...DOCS_LIST },
      ],
    },
  });
  r.nav({ id: "plain", label: "Widgets", screen: "plain" });
  r.nav({ id: "admin-only", label: "Admin Only", screen: "admin-only" });
});

// Everything in here that points at the add-on leads nowhere while the add-on is off.
const core = defineFeature("core", (r) => {
  r.entity(createEntity({ name: "note", fields: {} }));
  r.screen({
    ...list("notes", "note"),
    rowActions: [{ kind: "navigate", id: "open-gadget", label: "Open", screen: "gadgets" }],
  });
  const nav = { label: "Notes", screen: "notes" };
  r.nav({ id: "notes", ...nav });
  r.nav({ id: "below-gadgets", ...nav, parent: "addon:nav:gadgets" });
  r.nav({ id: "two-below-gadgets", ...nav, parent: "core:nav:below-gadgets" });
  r.workspace({ id: "core-ws", label: "Core", nav: ["core:nav:notes", "addon:nav:gadgets"] });
});

const addon = defineFeature("addon", (r) => {
  r.toggleable({ default: false });
  r.entity(createEntity({ name: "gadget", fields: {} }));
  r.screen(list("gadgets", "gadget"));
  r.nav({ id: "gadgets", label: "Gadgets", screen: "gadgets" });
  r.contentCollection({ id: "templates", kind: "mail", nav: { label: "Templates" } });
  r.workspace({ id: "addon-ws", label: "Gadgets", nav: ["addon:nav:gadgets"] });
});

const [ADDON_OFF, ADDON_OFF_TOO, ADDON_ON, ADDON_IN_TRIAL, TRIAL_CHECK_FAILS] = [
  TENANT,
  testTenantId(2),
  testTenantId(3),
  testTenantId(4),
  testTenantId(5),
];

const stack = setupTestStackForSuite(() => {
  const enabled = (tenantId: string): ReadonlySet<string> =>
    new Set(["widgets", "core", ...(tenantId === ADDON_ON ? ["addon"] : [])]);
  const trialGate = async (tenantId: string, featureName: string) => {
    if (tenantId === TRIAL_CHECK_FAILS) throw new Error("trial store unavailable");
    return tenantId === ADDON_IN_TRIAL && featureName === "addon";
  };
  return {
    features: [widgets, core, addon],
    effectiveFeatures: Object.assign(enabled, { trialGate }),
    anonymousAccess: { defaultTenantId: TENANT },
  };
});

const getSchema = (call: ApiCall) => send(stack, "GET /api/schema", call);

type Named = { readonly id: string };
type Section = { readonly id?: string; readonly kind?: string };
type Screen = Named & {
  readonly expandableRow?: { readonly query: string };
  readonly rowActions?: readonly Named[];
  readonly layout?: { readonly sections: readonly Section[] };
  readonly metrics?: readonly { readonly navigate?: { readonly tab: string } }[];
};
type Schema = {
  readonly features: readonly {
    readonly featureName: string;
    readonly screens: readonly Screen[];
    readonly navs?: readonly Named[];
    readonly contentCollections?: readonly Named[];
  }[];
  readonly workspaces?: readonly { definition: Named; navMembers: readonly string[] }[];
};

const idsOf = (items: readonly Named[] = []) => items.map(({ id }) => id).sort();

async function schemaFor(as: SessionUser) {
  const response = await getSchema({ as });
  expect(response.status).toBe(200);
  const { features, workspaces = [] }: Schema = await response.json();
  const part = (name: string) => features.find(({ featureName }) => featureName === name);
  return { etag: response.headers.get("etag") ?? "", part, workspaces };
}

describe("GET /api/schema", () => {
  const { admin, user } = TestUsers;

  test("a visitor is refused, even with a valid ETag", async () => {
    const { etag } = await schemaFor(user);
    const headers = { "If-None-Match": etag };
    const refusal = "401 missing_token auth.errors.missingToken";
    expect(await refusalOf(await getSchema({}))).toBe(refusal);
    expect(await refusalOf(await getSchema({ headers }))).toBe(refusal);
  });

  test("the answer is JSON that only the browser of the user may keep", async () => {
    const { headers } = await getSchema({ as: user });
    expect(headers.get("content-type")).toContain("application/json");
    expect(headers.get("cache-control")?.split(", ").sort()).toEqual(["no-cache", "private"]);
    // A strong ETag, not W/"…".
    expect(headers.get("etag")).toMatch(/^"/);
  });

  test("a session cookie gets the same schema as a bearer token", async () => {
    const byCookie = await getSchema({ headers: { Cookie: await sessionCookie(stack, user) } });
    expect(await okBody(byCookie)).toEqual(await okBody(await getSchema({ as: user })));
  });

  test("If-None-Match answers 304 without body, not for the ETag of another role", async () => {
    const [ofUser, ofAdmin] = [await schemaFor(user), await schemaFor(admin)];
    const unchanged = await getSchema({ as: user, headers: { "If-None-Match": ofUser.etag } });
    expect(unchanged.status).toBe(304);
    expect(await unchanged.text()).toBe("");
    expect(unchanged.headers.get("etag")).toBe(ofUser.etag);
    expect(ofAdmin.etag).not.toBe(ofUser.etag);
    const stale = await getSchema({ as: user, headers: { "If-None-Match": ofAdmin.etag } });
    expect(stale.status).toBe(200);
  });
});

describe("the schema of a role", () => {
  async function widgetScreensFor(as: SessionUser) {
    const screens = (await schemaFor(as)).part("widgets")?.screens ?? [];
    const screen = (id: string) => screens.find((candidate) => candidate.id === id);
    const sections = (id: string) => screen(id)?.layout?.sections.map((s) => s.id ?? s.kind ?? "");
    return {
      screens: idsOf(screens),
      expandableRow: screen("expandable")?.expandableRow?.query,
      sectionsOfEdit: sections("edit"),
      tabsOfDetail: sections("detail"),
      metricOpens: screen("detail")?.metrics?.map(({ navigate }) => navigate?.tab ?? "nothing"),
    };
  }

  test("has every screen, and the docs wherever the role may query them", async () => {
    expect(await widgetScreensFor(TestUsers.admin)).toEqual({
      screens: ["admin-only", "detail", "edit", "expandable", "plain"],
      expandableRow: DOCS.query,
      sectionsOfEdit: ["", "relatedList"],
      tabsOfDetail: ["main", "docs"],
      metricOpens: ["docs"],
    });
  });

  test("lacks screens of other roles and every place that needs a query of theirs", async () => {
    expect(await widgetScreensFor(TestUsers.user)).toEqual({
      screens: ["detail", "edit", "expandable", "plain"],
      expandableRow: undefined,
      sectionsOfEdit: [""],
      tabsOfDetail: ["main"],
      metricOpens: ["nothing"],
    });
  });
});

// The handlers of a feature that is off answer 403 feature_disabled.
describe("the schema of a tenant with an optional feature", () => {
  const userOf = (tenantId: typeof TENANT) => createTestUser({ tenantId, roles: ["User"] });

  async function viewOf(tenantId: typeof TENANT) {
    const { part, workspaces } = await schemaFor(userOf(tenantId));
    return {
      coreScreens: idsOf(part("core")?.screens),
      actionsOnNotes: part("core")?.screens[0]?.rowActions?.map(({ id }) => id),
      coreNavs: idsOf(part("core")?.navs),
      addonScreens: idsOf(part("addon")?.screens),
      addonNavs: idsOf(part("addon")?.navs),
      addonCollections: idsOf(part("addon")?.contentCollections),
      workspaces: Object.fromEntries(
        workspaces.map(({ definition, navMembers }) => [definition.id, navMembers]),
      ),
    };
  }

  test.each([
    ["does not have it", ADDON_OFF],
    ["does not have it and whose trial check fails", TRIAL_CHECK_FAILS],
  ])("that %s names nothing of it", async (_case, tenantId) => {
    expect(await viewOf(tenantId)).toEqual({
      coreScreens: ["notes"],
      actionsOnNotes: undefined,
      coreNavs: ["notes"],
      addonScreens: [],
      addonNavs: [],
      addonCollections: [],
      workspaces: { "core-ws": ["core:nav:notes"] },
    });
  });

  test.each([
    ["has it", ADDON_ON],
    ["only has it by a trial", ADDON_IN_TRIAL],
  ])("that %s is complete", async (_case, tenantId) => {
    expect(await viewOf(tenantId)).toEqual({
      coreScreens: ["notes"],
      actionsOnNotes: ["open-gadget"],
      coreNavs: ["below-gadgets", "notes", "two-below-gadgets"],
      addonScreens: ["gadgets"],
      addonNavs: ["gadgets", "templates"],
      addonCollections: ["templates"],
      workspaces: {
        "core-ws": ["core:nav:notes", "addon:nav:gadgets"],
        "addon-ws": ["addon:nav:gadgets"],
      },
    });
  });

  test("tenants share an ETag exactly when the same features are on", async () => {
    const { etag } = await schemaFor(userOf(ADDON_OFF));
    expect((await schemaFor(userOf(ADDON_OFF_TOO))).etag).toBe(etag);
    expect((await schemaFor(userOf(ADDON_ON))).etag).not.toBe(etag);
  });
});
