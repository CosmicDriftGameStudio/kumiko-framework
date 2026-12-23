// Leak invariant: a role-gated screen disappears from EVERY reference site of a denied
// role's schema, proven per site and by the id being absent from the serialized schema.
// A granted role gets the exact input reference back.
import { describe, expect, test } from "bun:test";
import { buildAppSchema } from "../build-app-schema.ts";
import { access, createSystemConfig, createTenantConfig } from "../config-helpers.ts";
import { defineFeature } from "../define-feature.ts";
import { projectAppSchemaForRoles } from "../project-app-schema-for-roles.ts";
import { createRegistry } from "../registry.ts";
import type { ActionFormScreenDefinition, ScreenDefinition } from "../types/screen.ts";
import { listScreen, schemaOf, screenOf, textEntity } from "./boot-fixtures.ts";

const SECRET_SCREEN_ID = "zz-secret-audit";
const SECRET_QN = `audit:screen:${SECRET_SCREEN_ID}`;
const ADMIN_ONLY = { roles: ["Admin"] } as const;

const THREE_ABSENT = [undefined, undefined, undefined];
const THREE_SINGLES = [1, 1, 1];

type AppSchema = ReturnType<typeof buildAppSchema>;

function findFeature(app: AppSchema, featureName: string) {
  const feature = app.features.find((candidate) => candidate.featureName === featureName);
  if (feature === undefined) throw new Error(`feature "${featureName}" missing from schema`);
  return feature;
}

const featureScreen = <TType extends ScreenDefinition["type"]>(
  app: AppSchema,
  featureName: string,
  id: string,
  type: TType,
) => screenOf(findFeature(app, featureName).screens, id, type);

function relatedListOf(app: AppSchema) {
  const { sections } = featureScreen(app, "host", "detail", "projectionDetail").layout;
  const section = sections.find((candidate) => candidate.kind === "relatedList");
  if (section?.kind !== "relatedList") throw new Error("relatedList section missing");
  return section;
}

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

  // Drawers resolve same-feature only, so "host-secret-form" (ADMIN_ONLY too) is the
  // closest valid analog for a drawer into the secret screen.
  const hostFeature = defineFeature("host", (r) => {
    r.entity(textEntity("hostRecord", ["label"]));
    r.nav({ id: "secret-nav", label: "Secret", screen: SECRET_QN });
    // No `.screen` of its own: isolates TreeAction stripping from dropping the whole nav.
    r.nav({
      id: "browse",
      label: "Browse",
      actions: [{ icon: "eye", label: "Open", screen: SECRET_QN }],
      createAction: { icon: "plus", label: "New", screen: SECRET_QN },
    });
    r.contentCollection({
      id: "docs",
      kind: "text-block",
      nav: {
        label: "Docs",
        actions: [{ icon: "eye", label: "Open", screen: SECRET_QN }],
        createAction: { icon: "plus", label: "New", screen: SECRET_QN },
      },
    });
    r.workspace({ id: "audit-ws", label: "Audit WS", nav: ["host:nav:secret-nav"] });
    r.screen(noteForm("host-secret-form", { access: ADMIN_ONLY }));
    r.screen(
      listScreen("list", "hostRecord", ["label"], {
        createScreen: "host-secret-form",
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
        { kind: "screen", id: "secret-panel", screen: SECRET_QN },
        {
          kind: "screen",
          id: "open-panel",
          screen: "list",
          visibleWhen: { query: "host:query:record:related", field: "ok", eq: true },
          fallback: SECRET_QN,
        },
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
      layout: {
        sections: [
          { fields: ["label"] },
          {
            ...relatedListIntoSecret("rl", "Related"),
            bulkActions: [bulkForm("rl-bulk", SECRET_QN)],
          },
        ],
      },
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

  const app = buildAppSchema(createRegistry([auditFeature, hostFeature]));

  test("sanity: the unprojected schema contains the secret screen id many times", () => {
    const occurrences = JSON.stringify(app).split(SECRET_SCREEN_ID).length - 1;
    expect(occurrences).toBeGreaterThanOrEqual(15);
  });

  test("granted role returns the identical schema — every site survives untouched", () => {
    expect(projectAppSchemaForRoles(app, ["Admin"])).toBe(app);
  });

  test("granted role: per-site structural spot checks", () => {
    const projected = projectAppSchemaForRoles(app, ["Admin"]);
    expect(findFeature(projected, "audit").screens.map((s) => s.id)).toContain(SECRET_SCREEN_ID);

    const host = findFeature(projected, "host");
    expect(host.navs?.find((n) => n.id === "secret-nav")).toBeDefined();
    const browse = host.navs?.find((n) => n.id === "browse");
    expect(browse?.actions).toHaveLength(1);
    expect(browse?.createAction).toBeDefined();
    const docs = host.contentCollections?.find((c) => c.id === "docs");
    expect(docs?.nav.actions).toHaveLength(1);
    expect(docs?.nav.createAction).toBeDefined();
    expect(projected.workspaces?.some((w) => w.definition.id === "audit-ws")).toBe(true);

    // Explicit lengths: bun's toMatchObject with expect.anything() overwrites the shared schema.
    const list = featureScreen(projected, "host", "list", "entityList");
    expect(list.createScreen).toBe("host-secret-form");
    expect([list.rowActions?.length, list.toolbarActions?.length]).toEqual([3, 2]);
    expect(list.bulkActions).toHaveLength(3);
    const row = list.expandableRow;
    const counts = [row?.actions?.length, row?.rowActions?.length, row?.toolbarActions?.length];
    expect(counts).toEqual(THREE_SINGLES);
    expect(list.expandableRow?.rowClick).toEqual({ entity: "record" });
    expect(list.expandableRow?.emptyState?.action).toBeDefined();

    expect(featureScreen(projected, "host", "edit", "entityEdit").redirect).toBe(SECRET_QN);

    const board = featureScreen(projected, "host", "board", "dashboard");
    expect(board.panels).toHaveLength(2);
    expect(board.panels[1]).toMatchObject({ id: "open-panel", fallback: SECRET_QN });
    expect(board.actions).toHaveLength(1);

    const mint = featureScreen(projected, "host", "host-mint", "secretMint");
    expect(mint.confirm?.layout.sections[0]).toHaveProperty("actions");

    expect(featureScreen(projected, "host", "host-action", "actionForm")).toMatchObject({
      redirect: SECRET_QN,
      cancelTarget: SECRET_QN,
      listScreenId: SECRET_SCREEN_ID,
    });

    const links = featureScreen(projected, "host", "host-links", "actionForm");
    expect(links.successLinks?.map((link) => link.label)).toEqual([
      "host.link.secret",
      "host.link.list",
    ]);
    expect(links.successItems?.link?.label).toBe("host.link.secret");

    const detail = featureScreen(projected, "host", "detail", "projectionDetail");
    expect(detail.metrics?.[0]).toEqual({
      field: "label",
      label: "host.metric.label",
      navigate: { screen: SECRET_SCREEN_ID },
    });
    expect(detail.header?.subtitle).toEqual([
      { field: "label", navigate: { screen: SECRET_SCREEN_ID } },
    ]);
    expect(detail.listScreenId).toBe(SECRET_SCREEN_ID);
    expect([
      detail.actions?.length,
      detail.banner?.actions?.length,
      detail.steps?.actions?.length,
    ]).toEqual(THREE_SINGLES);

    const related = relatedListOf(projected);
    expect([
      related.actions?.length,
      related.rowActions?.length,
      related.toolbarActions?.length,
    ]).toEqual(THREE_SINGLES);
    expect(related.rowClick).toEqual({ entity: "record" });
    expect(related.emptyState?.action).toBeDefined();
  });

  test("denied role: the secret screen id is gone from every feature and from workspaces", () => {
    const projected = projectAppSchemaForRoles(app, ["User"]);
    for (const { screens, navs, contentCollections } of projected.features) {
      const featureJson = JSON.stringify({ screens, navs, contentCollections });
      expect(featureJson).not.toContain(SECRET_SCREEN_ID);
    }
    expect(JSON.stringify(projected.workspaces ?? null)).not.toContain(SECRET_SCREEN_ID);
  });

  test("denied role: per-site structural spot checks", () => {
    const projected = projectAppSchemaForRoles(app, ["User"]);
    const audit = findFeature(projected, "audit");
    expect(audit.screens.map((s) => s.id)).not.toContain(SECRET_SCREEN_ID);

    const host = findFeature(projected, "host");
    expect(host.navs?.find((n) => n.id === "secret-nav")).toBeUndefined();
    const browse = host.navs?.find((n) => n.id === "browse");
    expect([browse?.actions, browse?.createAction]).toEqual([undefined, undefined]);
    const docs = host.contentCollections?.find((c) => c.id === "docs");
    expect([docs?.nav.actions, docs?.nav.createAction]).toEqual([undefined, undefined]);
    // Losing its only member drops the workspace itself.
    expect(projected.workspaces?.some((w) => w.definition.id === "audit-ws") ?? false).toBe(false);

    // The drawers target ADMIN_ONLY "host-secret-form", so User loses them too.
    const list = featureScreen(projected, "host", "list", "entityList");
    expect([list.rowActions, list.toolbarActions, list.createScreen]).toEqual(THREE_ABSENT);
    expect(list.createUnavailable).toBe(true);
    // A selection keeps the form the role may open and the download, which opens no screen.
    expect(list.bulkActions?.map((a) => a.id)).toEqual(["bulk-open", "bulk-download"]);
    // The sub-list stays (its query is no screen target); only its navigate sites go.
    const row = list.expandableRow;
    expect(row?.title).toBe("Expanded");
    expect([row?.actions, row?.rowActions, row?.toolbarActions]).toEqual(THREE_ABSENT);
    expect([row?.rowClick, row?.emptyState?.action]).toEqual([undefined, undefined]);

    expect(featureScreen(projected, "host", "edit", "entityEdit").redirect).toBeUndefined();

    const mint = featureScreen(projected, "host", "host-mint", "secretMint");
    expect(mint.confirm?.layout.sections[0]).not.toHaveProperty("actions");

    // secret-panel is dropped; open-panel stays but loses the unreachable fallback.
    const board = featureScreen(projected, "host", "board", "dashboard");
    expect(board.panels.map((p) => p.id)).toEqual(["open-panel"]);
    expect(board.panels[0]).not.toHaveProperty("fallback");
    expect(board.actions).toBeUndefined();

    const action = featureScreen(projected, "host", "host-action", "actionForm");
    expect([action.redirect, action.cancelTarget, action.listScreenId]).toEqual(THREE_ABSENT);

    // The link into the denied screen is stripped; the reachable one and the hints stay.
    const links = featureScreen(projected, "host", "host-links", "actionForm");
    expect(links.successLinks?.map((link) => link.label)).toEqual(["host.link.list"]);
    expect(links.successItems).toEqual({ field: "results" });

    const detail = featureScreen(projected, "host", "detail", "projectionDetail");
    expect(detail.metrics?.[0]).toEqual({ field: "label", label: "host.metric.label" });
    expect(detail.header?.subtitle).toEqual(["label"]);
    expect([detail.actions, detail.listScreenId]).toEqual([undefined, undefined]);
    expect(detail.banner).toEqual({ field: "label" });
    expect(detail.steps).toEqual({ field: "label" });

    const related = relatedListOf(projected);
    expect([related.actions, related.rowActions, related.toolbarActions]).toEqual(THREE_ABSENT);
    expect([related.rowClick, related.emptyState?.action]).toEqual([undefined, undefined]);
    expect(related.bulkActions).toBeUndefined();
  });
});

describe("projectAppSchemaForRoles — no mutation", () => {
  test("never mutates the input schema", () => {
    const app = schemaOf("widgets", (r) => {
      r.entity(textEntity("widget", ["name"]));
      r.screen(listScreen("secret", "widget", ["name"], { access: ADMIN_ONLY }));
      r.screen(listScreen("list", "widget", ["name"]));
      r.nav({ id: "secret", label: "Secret", screen: "secret" });
      r.nav({ id: "list", label: "List", screen: "list" });
    }).schema;
    const before = JSON.stringify(app);

    projectAppSchemaForRoles(app, ["User"]);
    projectAppSchemaForRoles(app, ["Admin"]);

    expect(JSON.stringify(app)).toBe(before);
  });

  test("returns the identical reference when a fully-open role changes nothing", () => {
    const app = schemaOf("open-widgets", (r) => {
      r.entity(textEntity("widget", ["name"]));
      r.screen(listScreen("list", "widget", ["name"]));
      r.nav({ id: "list", label: "List", screen: "list" });
    }).schema;
    expect(projectAppSchemaForRoles(app, ["Whatever"])).toBe(app);
  });
});

describe("projectAppSchemaForRoles — Settings-Hub visibility", () => {
  const app = schemaOf("billing", (r) => {
    r.config({
      keys: {
        stripeKey: createTenantConfig("text", { mask: { title: "billing.stripe-key" } }),
        platformFee: createSystemConfig("number", {
          write: access.systemAdmin,
          mask: { title: "billing.platform-fee" },
        }),
      },
    });
  }).schema;
  const hubFor = (role: string) =>
    projectAppSchemaForRoles(app, [role]).features.find((f) => f.featureName === "config");

  test("Admin sees the tenant-scoped hub screen but not the SystemAdmin-only one", () => {
    const config = hubFor("Admin");
    expect(config?.screens.map((s) => s.id)).toContain("billing-tenant");
    expect(config?.screens.map((s) => s.id)).not.toContain("billing-system");
    expect(config?.navs?.map((n) => n.id)).toContain("billing-tenant");
    expect(config?.navs?.map((n) => n.id)).not.toContain("billing-system");
  });

  test("plain User sees neither hub screen", () => {
    const config = hubFor("User");
    expect(config?.screens.map((s) => s.id)).not.toContain("billing-tenant");
    expect(config?.screens.map((s) => s.id)).not.toContain("billing-system");
  });
});

describe("projectAppSchemaForRoles — nav pruning", () => {
  test("a parent nav whose only child gets dropped is itself dropped (empty section)", () => {
    const app = schemaOf("menu", (r) => {
      r.entity(textEntity("widget", ["name"]));
      r.nav({ id: "section", label: "Section" });
      r.nav({
        id: "child",
        label: "Child",
        parent: "menu:nav:section",
        screen: "child-screen",
        access: ADMIN_ONLY,
      });
      r.screen(listScreen("child-screen", "widget", ["name"], { access: ADMIN_ONLY }));
    }).schema;

    const adminMenu = findFeature(projectAppSchemaForRoles(app, ["Admin"]), "menu");
    expect(adminMenu.navs?.map((n) => n.id).sort()).toEqual(["child", "section"]);
    expect(findFeature(projectAppSchemaForRoles(app, ["User"]), "menu").navs).toBeUndefined();
  });

  test("a descendant three levels deep is dropped when its own access denies", () => {
    const app = schemaOf("tree", (r) => {
      r.entity(textEntity("widget", ["name"]));
      r.nav({ id: "root", label: "Root" });
      r.nav({ id: "mid", label: "Mid", parent: "tree:nav:root" });
      r.nav({
        id: "leaf",
        label: "Leaf",
        parent: "tree:nav:mid",
        screen: "leaf-screen",
        access: ADMIN_ONLY,
      });
      r.screen(listScreen("leaf-screen", "widget", ["name"], { access: ADMIN_ONLY }));
    }).schema;
    // root and mid become empty sections too
    expect(findFeature(projectAppSchemaForRoles(app, ["User"]), "tree").navs).toBeUndefined();
  });
});

describe("projectAppSchemaForRoles — workspace pruning", () => {
  const workspaceIds = (app: AppSchema, role: string) =>
    projectAppSchemaForRoles(app, [role])
      .workspaces?.map((w) => w.definition.id)
      .sort();

  test("drops the default workspace when its role loses every member, keeps the other one", () => {
    const app = schemaOf("shell", (r) => {
      r.entity(textEntity("widget", ["name"]));
      r.screen(listScreen("admin-home", "widget", ["name"], { access: ADMIN_ONLY }));
      r.screen(listScreen("user-home", "widget", ["name"]));
      r.nav({ id: "admin-home", label: "Admin Home", screen: "admin-home" });
      r.nav({ id: "user-home", label: "User Home", screen: "user-home" });
      r.workspace({ id: "admin", label: "Admin", default: true, nav: ["shell:nav:admin-home"] });
      r.workspace({ id: "user", label: "User", nav: ["shell:nav:user-home"] });
    }).schema;

    expect(workspaceIds(app, "User")).toEqual(["user"]);
    expect(workspaceIds(app, "Admin")).toEqual(["admin", "user"]);
  });

  test("keeps a workspace that was declared without members instead of treating it as emptied", () => {
    const app = schemaOf("shell", (r) => {
      r.entity(textEntity("widget", ["name"]));
      r.screen(listScreen("user-home", "widget", ["name"]));
      r.nav({ id: "user-home", label: "User Home", screen: "user-home" });
      r.workspace({ id: "work", label: "Work", nav: ["shell:nav:user-home"] });
      r.workspace({ id: "empty", label: "Empty" });
    }).schema;
    expect(app.workspaces?.find((w) => w.definition.id === "empty")?.navMembers).toEqual([]);
    expect(workspaceIds(app, "User")).toEqual(["empty", "work"]);
  });
});

describe("projectAppSchemaForRoles — entityEdit action placement", () => {
  test("a projected entityEdit keeps placement on the actions that survive", () => {
    const app = schemaOf("shell", (r) => {
      r.entity(textEntity("widget", ["name"]));
      r.screen(listScreen("open", "widget", ["name"]));
      r.screen(listScreen("admin-only", "widget", ["name"], { access: ADMIN_ONLY }));
      r.screen({
        id: "edit",
        type: "entityEdit",
        entity: "widget",
        layout: { sections: [{ fields: ["name"] }] },
        actions: [
          { ...navigate("to-open", "open"), placement: "menu" },
          { ...navigate("to-admin", "admin-only"), placement: "menu" },
        ],
      });
    }).schema;

    const projected = projectAppSchemaForRoles(app, ["User"]);
    const edit = featureScreen(projected, "shell", "edit", "entityEdit");
    expect(edit.actions?.map((a) => [a.id, a.placement])).toEqual([["to-open", "menu"]]);
  });
});

describe("projectAppSchemaForRoles - qualified screen references", () => {
  function featureWithList(featureName: string, id: string, access?: typeof ADMIN_ONLY) {
    return defineFeature(featureName, (r) => {
      r.entity(textEntity(`${featureName}-thing`, ["name"]));
      r.screen(listScreen(id, `${featureName}-thing`, ["name"], { ...(access && { access }) }));
    });
  }

  function detailInto(featureName: string, targets: string[], listScreenId: string) {
    return defineFeature(featureName, (r) => {
      r.screen({
        id: "detail",
        type: "projectionDetail",
        query: `${featureName}:query:thing:detail`,
        layout: { sections: [{ fields: ["name"] }] },
        actions: targets.map((target, index) => navigate(`to-${index}`, target)),
        listScreenId,
      });
    });
  }

  function projectedDetail(features: Parameters<typeof createRegistry>[0], referrer: string) {
    const app = buildAppSchema(createRegistry(features));
    const projected = projectAppSchemaForRoles(app, ["User"]);
    return featureScreen(projected, referrer, "detail", "projectionDetail");
  }

  test("keeps a qualified listScreenId and navigate target that stay reachable", () => {
    const apps = defineFeature("apps", (r) => {
      r.entity(textEntity("app", ["name"]));
      r.screen(listScreen("my-apps", "app", ["name"]));
      r.screen(listScreen("admin-apps", "app", ["name"], { access: ADMIN_ONLY }));
    });
    const studio = detailInto(
      "studio",
      ["apps:screen:my-apps", "apps:screen:admin-apps"],
      "apps:screen:my-apps",
    );
    const detail = projectedDetail([apps, studio], "studio");

    expect(detail.listScreenId).toBe("apps:screen:my-apps");
    expect(detail.actions?.map((a) => a.id)).toEqual(["to-0"]);
  });

  test("drops a qualified reference to the hidden screen although a same-named one stays", () => {
    const referrer = detailInto(
      "referrer",
      ["visible:screen:list", "hidden:screen:list"],
      "hidden:screen:list",
    );
    const detail = projectedDetail(
      [featureWithList("visible", "list"), featureWithList("hidden", "list", ADMIN_ONLY), referrer],
      "referrer",
    );

    expect(detail.listScreenId).toBeUndefined();
    expect(detail.actions?.map((a) => a.id)).toEqual(["to-0"]);
  });
});

describe("projectAppSchemaForRoles — optional navigate row action", () => {
  test("an optional navigate to a screen that is not mounted is not in the client schema", () => {
    const app = schemaOf("host", (r) => {
      r.entity(textEntity("item", ["label"]));
      r.screen(
        listScreen("list", "item", ["label"], {
          rowActions: [{ ...navigate("log", "absent:screen:log"), optional: true }],
        }),
      );
    }).schema;
    const projected = projectAppSchemaForRoles(app, ["User"]);
    expect(featureScreen(projected, "host", "list", "entityList").rowActions).toBeUndefined();
  });
});
