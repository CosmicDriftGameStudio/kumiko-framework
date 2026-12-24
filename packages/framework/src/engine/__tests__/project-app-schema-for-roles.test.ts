// Leak invariant: a role-gated screen disappears from EVERY reference site of a denied
// role's schema, proven per site and by the id being absent from the serialized schema.
// A granted role gets the exact input reference back.
import { describe, expect, test } from "bun:test";
import type { AppSchema } from "../../ui-types/index.ts";
import { defineFeature } from "../define-feature.ts";
import { projectAppSchemaForRoles } from "../project-app-schema-for-roles.ts";
import type { ActionFormScreenDefinition } from "../types/screen.ts";
import { appSchemaOf, featureOf, idsOf, maskedBilling } from "./_schema-fixtures.ts";
import { listScreen, schemaOf, screenOf, textEntity } from "./boot-fixtures.ts";

const SECRET_SCREEN_ID = "zz-secret-audit";
const SECRET_QN = `audit:screen:${SECRET_SCREEN_ID}`;
const ADMIN_ONLY = { roles: ["Admin"] } as const;

const projectedFor = (role: string, app: AppSchema, featureName: string) =>
  featureOf(projectAppSchemaForRoles(app, [role]), featureName);

const navigate = (id: string, screen: string = SECRET_SCREEN_ID) =>
  ({ kind: "navigate", id, label: "Open", screen }) as const;

const drawer = (id: string) =>
  ({ kind: "drawer", id, label: "Drawer", screen: "host-secret-form" }) as const;

const bulkForm = (id: string, screen: string) =>
  ({ id, label: "Bulk", screen, idsField: "note" }) as const;

function noteForm(
  id: string,
  extra: Partial<ActionFormScreenDefinition>,
): ActionFormScreenDefinition {
  return {
    id,
    type: "actionForm",
    handler: "host:write:noop",
    fields: { note: { type: "text" } },
    layout: { sections: [{ fields: ["note"] }] },
    ...extra,
  };
}

const phoneRow = {
  link: { titleField: "label", entityIdField: "label", screen: SECRET_QN },
} as const;

// Every relatedList site: actions, rowActions, toolbarActions, rowClick, emptyState.
function relatedListIntoSecret(prefix: string, title: string) {
  return {
    kind: "relatedList",
    title,
    query: "host:query:record:related",
    columns: ["label"],
    rowClick: { entity: "record" },
    actions: [navigate(`${prefix}-actions`)],
    rowActions: [navigate(`${prefix}-row`)],
    toolbarActions: [navigate(`${prefix}-tb`)],
    emptyState: { title: "none", action: navigate(`${prefix}-empty`) },
    phoneRow,
  } as const;
}

describe("projectAppSchemaForRoles — leak invariant", () => {
  const auditFeature = defineFeature("audit", (r) => {
    r.entity(textEntity("record", ["label"]));
    r.screen(
      listScreen(SECRET_SCREEN_ID, "record", ["label"], {
        detailFor: "record",
        access: ADMIN_ONLY,
      }),
    );
  });

  const secretTree = {
    actions: [{ icon: "eye", label: "Open", screen: SECRET_QN }],
    createAction: { icon: "plus", label: "New", screen: SECRET_QN },
  } as const;
  // Drawers resolve same-feature only, so "host-secret-form" (ADMIN_ONLY too) is the
  // closest valid analog for a drawer into the secret screen.
  const relatedListWithBulk = {
    ...relatedListIntoSecret("rl", "Related"),
    bulkActions: [bulkForm("rl-bulk", SECRET_QN)],
  };
  const hostFeature = defineFeature("host", (r) => {
    r.entity(textEntity("hostRecord", ["label"]));
    r.nav({ id: "secret-nav", label: "Secret", screen: SECRET_QN });
    // No `.screen` of its own: isolates TreeAction stripping from dropping the whole nav.
    r.nav({ id: "browse", label: "Browse", ...secretTree });
    r.contentCollection({ id: "docs", kind: "text-block", nav: { label: "Docs", ...secretTree } });
    r.workspace({ id: "audit-ws", label: "Audit WS", nav: ["host:nav:secret-nav"] });
    r.screen(noteForm("host-secret-form", { access: ADMIN_ONLY }));
    r.screen(
      listScreen("list", "hostRecord", ["label"], {
        createScreen: "host-secret-form",
        phoneRow,
        rowActions: [
          navigate("open-secret"),
          { kind: "navigate", id: "open-secret-by-entity", label: "Open2", entity: "record" },
          drawer("open-secret-drawer"),
        ],
        toolbarActions: [navigate("open-secret-tb"), drawer("open-secret-drawer-tb")],
        bulkActions: [
          bulkForm("bulk-secret", "host-secret-form"),
          bulkForm("bulk-open", "host-action"),
          { kind: "download", id: "bulk-download", label: "Zip", query: "host:query:record:zip" },
        ],
        expandableRow: relatedListIntoSecret("ex", "Expanded"),
      }),
    );
    r.screen({
      id: "edit",
      type: "entityEdit",
      entity: "hostRecord",
      layout: { sections: [{ fields: ["label"] }] },
      redirect: SECRET_QN,
    });
    r.screen({
      id: "board",
      type: "dashboard",
      record: { param: "boardId" },
      actions: [navigate("open-secret-board")],
      panels: [
        {
          kind: "screen",
          id: "open-panel",
          screen: "list",
          visibleWhen: { query: "host:query:record:related", field: "ok", eq: true },
          fallback: SECRET_QN,
        },
        { kind: "screen", id: "secret-panel", screen: SECRET_QN },
      ],
    });
    r.screen(
      noteForm("host-action", {
        redirect: SECRET_QN,
        cancelTarget: SECRET_QN,
        listScreenId: SECRET_SCREEN_ID,
      }),
    );
    const secretLink = { screen: SECRET_QN, idFrom: "id", label: "host.link.secret" };
    r.screen(
      noteForm("host-links", {
        successLinks: [secretLink, { screen: "list", idFrom: "id", label: "host.link.list" }],
        successItems: { field: "results", link: secretLink },
      }),
    );
    r.screen({
      id: "host-mint",
      type: "secretMint",
      handler: "host:write:noop",
      fields: {},
      layout: { sections: [] },
      reveal: { fields: [{ field: "token", label: "Token" }] },
      confirm: {
        handler: "host:write:noop",
        fields: { proof: { type: "text" } },
        layout: { sections: [{ fields: ["proof"], actions: [navigate("confirm-open")] }] },
      },
    });
    r.screen({
      id: "detail",
      type: "projectionDetail",
      query: "host:query:record:detail",
      banner: { field: "label", actions: [navigate("banner-nav")] },
      steps: { field: "label", actions: [navigate("steps-nav")] },
      // relatedList is only valid on projectionDetail, so this hosts its own site set.
      layout: { sections: [{ fields: ["label"] }, relatedListWithBulk] },
      actions: [navigate("detail-header-action")],
      metrics: [
        { field: "label", label: "host.metric.label", navigate: { screen: SECRET_SCREEN_ID } },
      ],
      header: {
        title: "label",
        subtitle: [{ field: "label", navigate: { screen: SECRET_SCREEN_ID } }],
      },
      listScreenId: SECRET_SCREEN_ID,
    });
  });

  const app = appSchemaOf([auditFeature, hostFeature]);
  const denied = projectAppSchemaForRoles(app, ["User"]);

  test("granted role returns the identical schema — every site survives untouched", () => {
    expect(JSON.stringify(app).split(SECRET_SCREEN_ID).length - 1).toBeGreaterThanOrEqual(15);
    expect(projectAppSchemaForRoles(app, ["Admin"])).toBe(app);
  });

  test("denied role: the secret screen id is gone from every feature and from workspaces", () => {
    for (const { screens, navs, contentCollections } of denied.features) {
      const featureJson = JSON.stringify({ screens, navs, contentCollections });
      expect(featureJson).not.toContain(SECRET_SCREEN_ID);
    }
    expect(JSON.stringify(denied.workspaces ?? null)).not.toContain(SECRET_SCREEN_ID);
  });

  // What the client receives, addressable as "<screen, nav or collection id>.<site>".
  const byId = (items: readonly { readonly id: string }[] = []) =>
    Object.fromEntries(items.map((item) => [item.id, item]));
  function sitesOf(schema: AppSchema) {
    const { screens, navs, contentCollections } = featureOf(schema, "host");
    const workspaces = byId(schema.workspaces?.map((workspace) => workspace.definition));
    const auditScreens = byId(featureOf(schema, "audit").screens);
    const collections = byId(contentCollections);
    const host = { ...byId(screens), ...byId(navs), ...collections };
    return JSON.parse(JSON.stringify({ ...auditScreens, ...host, ...workspaces }));
  }

  test.each([
    SECRET_SCREEN_ID,
    "secret-nav",
    "browse.actions",
    "browse.createAction",
    "docs.nav.actions",
    "docs.nav.createAction",
    // Losing its only member drops the workspace itself.
    "audit-ws",
    // The drawers target ADMIN_ONLY "host-secret-form", so User loses them too.
    "list.rowActions",
    "list.toolbarActions",
    "list.createScreen",
    "list.phoneRow.link",
    "list.expandableRow.phoneRow.link",
    "list.expandableRow.actions",
    "list.expandableRow.rowActions",
    "list.expandableRow.toolbarActions",
    "list.expandableRow.rowClick",
    "list.expandableRow.emptyState.action",
    "edit.redirect",
    "host-mint.confirm.layout.sections[0].actions",
    "board.actions",
    "board.panels[1]",
    "board.panels[0].fallback",
    "host-action.redirect",
    "host-action.cancelTarget",
    "host-action.listScreenId",
    "host-links.successItems.link",
    "detail.actions",
    "detail.listScreenId",
    "detail.banner.actions",
    "detail.steps.actions",
    "detail.metrics[0].navigate",
    "detail.header.subtitle[0].navigate",
    "detail.layout.sections[1].actions",
    "detail.layout.sections[1].rowActions",
    "detail.layout.sections[1].toolbarActions",
    "detail.layout.sections[1].rowClick",
    "detail.layout.sections[1].emptyState.action",
    "detail.layout.sections[1].bulkActions",
  ])("denied role loses %s", (site) => {
    expect(sitesOf(app)).toHaveProperty(site);
    expect(sitesOf(denied)).not.toHaveProperty(site);
  });

  test("denied role keeps what opens no denied screen", () => {
    expect(sitesOf(denied)).toMatchObject({
      browse: { label: "Browse" },
      docs: { nav: { label: "Docs" } },
      list: {
        createUnavailable: true,
        bulkActions: [{ id: "bulk-open" }, { id: "bulk-download" }],
        expandableRow: { title: "Expanded", query: "host:query:record:related" },
      },
      "host-mint": { confirm: { layout: { sections: [{ fields: ["proof"] }] } } },
      board: { panels: [{ id: "open-panel", screen: "list" }] },
      "host-links": {
        successLinks: [{ label: "host.link.list" }],
        successItems: { field: "results" },
      },
      detail: {
        metrics: [{ field: "label", label: "host.metric.label" }],
        header: { title: "label", subtitle: ["label"] },
        banner: { field: "label" },
        steps: { field: "label" },
        layout: { sections: [{ fields: ["label"] }, { title: "Related" }] },
      },
    });
  });
});

describe("projectAppSchemaForRoles — what a role gets", () => {
  const widget = (name: string) => textEntity(name, ["label"]);
  const list = (id: string, extra: Parameters<typeof listScreen>[3] = {}) =>
    listScreen(id, "widget", ["label"], extra);
  const adminList = (id: string) => list(id, { access: ADMIN_ONLY });

  test("the identical reference when a fully-open role changes nothing, never a mutated input", () => {
    const open = schemaOf("open-widgets", (r) => {
      r.entity(widget("widget"));
      r.screen(list("list"));
      r.nav({ id: "list", label: "List", screen: "list" });
    }).schema;
    expect(projectAppSchemaForRoles(open, ["Whatever"])).toBe(open);

    const gated = schemaOf("widgets", (r) => {
      r.entity(widget("widget"));
      r.screen(adminList("secret"));
      r.nav({ id: "secret", label: "Secret", screen: "secret" });
    }).schema;
    const before = JSON.stringify(gated);
    projectAppSchemaForRoles(gated, ["User"]);
    projectAppSchemaForRoles(gated, ["Admin"]);
    expect(JSON.stringify(gated)).toBe(before);
  });

  test.each([
    ["Admin", ["billing-tenant"], ["audience-tenant", "billing-tenant"]],
    ["User", [], undefined],
  ])("%s sees the Settings-Hub screens %j", (role, screenIds, navIds) => {
    const { screens, navs } = projectedFor(role, appSchemaOf([maskedBilling]), "config");
    expect([idsOf(screens), idsOf(navs)]).toStrictEqual([screenIds, navIds]);
  });

  test("navs above a denied leaf are dropped as empty sections, however deep", () => {
    const app = schemaOf("tree", (r) => {
      const parent = "tree:nav:mid";
      r.entity(widget("widget"));
      r.nav({ id: "root", label: "Root" });
      r.nav({ id: "mid", label: "Mid", parent: "tree:nav:root" });
      r.nav({ id: "leaf", label: "Leaf", parent, screen: "leaf", access: ADMIN_ONLY });
      r.nav({ id: "section", label: "Section" });
      r.nav({ id: "child", label: "Child", parent: "tree:nav:section", screen: "leaf" });
      r.screen(adminList("leaf"));
    }).schema;
    const all = ["root", "mid", "leaf", "section", "child"];
    expect(idsOf(projectedFor("Admin", app, "tree").navs)?.sort()).toEqual(all.sort());
    expect(projectedFor("User", app, "tree").navs).toBeUndefined();
  });

  test.each([
    ["User", ["empty", "user"]],
    ["Admin", ["admin", "empty", "user"]],
  ])(
    "%s gets the workspaces %j: emptied ones go, one declared without members stays",
    (role, ids) => {
      const app = schemaOf("shell", (r) => {
        r.entity(widget("widget"));
        r.screen(adminList("admin-home"));
        r.screen(list("user-home"));
        r.nav({ id: "admin-home", label: "Admin Home", screen: "admin-home" });
        r.nav({ id: "user-home", label: "User Home", screen: "user-home" });
        r.workspace({ id: "admin", label: "Admin", default: true, nav: ["shell:nav:admin-home"] });
        r.workspace({ id: "user", label: "User", nav: ["shell:nav:user-home"] });
        r.workspace({ id: "empty", label: "Empty" });
      }).schema;
      const { workspaces } = projectAppSchemaForRoles(app, [role]);
      expect(idsOf(workspaces?.map((workspace) => workspace.definition))?.sort()).toEqual(ids);
    },
  );

  test("a projected entityEdit keeps placement on the actions that survive", () => {
    const app = schemaOf("shell", (r) => {
      r.entity(widget("widget"));
      r.screen(list("open"));
      r.screen(adminList("admin-only"));
      r.screen({
        id: "edit",
        type: "entityEdit",
        entity: "widget",
        layout: { sections: [{ fields: ["label"] }] },
        actions: [
          { ...navigate("to-open", "open"), placement: "menu" },
          { ...navigate("to-admin", "admin-only"), placement: "menu" },
        ],
      });
    }).schema;
    const edit = screenOf(projectedFor("User", app, "shell").screens, "edit", "entityEdit");
    expect(edit.actions?.map((action) => [action.id, action.placement])).toEqual([
      ["to-open", "menu"],
    ]);
  });

  // Both features have a screen "list"; only the qualified name tells them apart.
  test.each([
    ["visible:screen:list", "visible:screen:list"],
    ["hidden:screen:list", undefined],
  ])(
    "a qualified reference to %s leaves %p and only the reachable action",
    (listScreenId, kept) => {
      const featureWithList = (name: string, extra: Parameters<typeof listScreen>[3]) =>
        defineFeature(name, (r) => {
          r.entity(widget(`${name}-thing`));
          r.screen(listScreen("list", `${name}-thing`, ["label"], extra));
        });
      const referrer = defineFeature("referrer", (r) => {
        r.screen({
          id: "detail",
          type: "projectionDetail",
          query: "referrer:query:thing:detail",
          layout: { sections: [{ fields: ["label"] }] },
          actions: [
            navigate("to-visible", "visible:screen:list"),
            navigate("to-hidden", "hidden:screen:list"),
          ],
          listScreenId,
        });
      });
      const app = appSchemaOf([
        featureWithList("visible", {}),
        featureWithList("hidden", { access: ADMIN_ONLY }),
        referrer,
      ]);
      const { screens } = projectedFor("User", app, "referrer");
      const detail = screenOf(screens, "detail", "projectionDetail");
      expect(detail.listScreenId).toBe(kept as string);
      expect(idsOf(detail.actions)).toEqual(["to-visible"]);
    },
  );

  test("an optional navigate to a screen that is not mounted is not in the client schema", () => {
    const rowActions = [{ ...navigate("log", "absent:screen:log"), optional: true }];
    const app = schemaOf("host", (r) => {
      r.entity(widget("widget"));
      r.screen(list("list", { rowActions }));
    }).schema;
    const projected = screenOf(projectedFor("User", app, "host").screens, "list", "entityList");
    expect(projected.rowActions).toBeUndefined();
  });
});
