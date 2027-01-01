// Pure nav-registry logic tests.
//
// buildNavRegistrySlice(ForApp) qualifies feature-local nav IDs as QNs
// (feature:nav:id), applies an optional workspace allowlist, and builds
// topLevel + byParent. Pure logic; no DOM.

import { describe, expect, test } from "bun:test";
import type {
  AppSchema,
  FeatureSchema,
  NavDefinition,
  ScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import {
  filterAppSchemaNavsByAllowlist,
  reparentAppSchemaNavs,
} from "../../../app/filter-app-schema-navs.ts";
import { resolveNavigation } from "../../../headless/index.ts";
import { buildNavRegistrySlice, buildNavRegistrySliceForApp } from "../nav-tree.tsx";

function feature(
  navs: readonly NavDefinition[],
  featureName = "tasks",
  screens: readonly ScreenDefinition[] = [],
): FeatureSchema {
  return { featureName, entities: {}, screens, navs };
}

function nav(id: string, extra: Partial<NavDefinition> = {}): NavDefinition {
  return { id, label: id, ...extra };
}

const appOf = (...features: FeatureSchema[]): AppSchema => ({ features });
const ids = (nodes: readonly { readonly id: string }[]) => nodes.map((n) => n.id);
const names = (nodes: readonly { readonly qualifiedName: string }[] | undefined) =>
  nodes?.map((n) => n.qualifiedName);

const MAIN_WITH_LIST = [nav("main"), nav("list", { parent: "main" })];

function customScreen(id: string, access?: ScreenDefinition["access"]): ScreenDefinition {
  return {
    id,
    type: "custom",
    renderer: { react: { __component: id } },
    ...(access !== undefined && { access }),
  };
}

/** One feature whose only nav points at a custom screen of the same id. */
function membersApp(navExtra: Partial<NavDefinition> = {}, access?: ScreenDefinition["access"]) {
  const screens = [customScreen("members", access)];
  return appOf(feature([nav("members", { screen: "members", ...navExtra })], "tasks", screens));
}

const ADMIN = { roles: ["Admin"] };

describe("buildNavRegistrySlice", () => {
  test("qualifies Nav IDs to feature:nav:id", () => {
    const slice = buildNavRegistrySlice(feature([nav("main")]));
    expect(ids(slice.topLevel)).toEqual(["tasks:nav:main"]);
  });

  test("parent-child: child under byParent(qualified-parent), screen is qualified", () => {
    const slice = buildNavRegistrySlice(
      feature([nav("main"), nav("list", { parent: "main", screen: "task-list" })]),
    );
    expect(ids(slice.topLevel)).toEqual(["tasks:nav:main"]);
    const children = slice.byParent("tasks:nav:main");
    expect(ids(children)).toEqual(["tasks:nav:list"]);
    expect(children[0]?.screen).toBe("tasks:screen:task-list");
  });

  test("allowedNavQns filters out disallowed Navs", () => {
    const slice = buildNavRegistrySlice(feature([nav("a"), nav("b")]), new Set(["tasks:nav:a"]));
    expect(ids(slice.topLevel)).toEqual(["tasks:nav:a"]);
  });

  test("child with a dropped parent becomes top-level (instead of disappearing)", () => {
    // only the child is allowed; the parent was dropped
    const slice = buildNavRegistrySlice(feature(MAIN_WITH_LIST), new Set(["tasks:nav:list"]));
    expect(ids(slice.topLevel)).toEqual(["tasks:nav:list"]);
    expect(slice.byParent("tasks:nav:main")).toEqual([]);
  });
});

describe("buildNavRegistrySliceForApp", () => {
  test("child whose parent does not exist in the schema is dropped, transitively", () => {
    const navs = [
      nav("group", { parent: "app-shell:nav:ai" }),
      nav("leaf", { parent: "group" }),
      nav("plain"),
    ];
    const slice = buildNavRegistrySliceForApp(appOf(feature(navs, "ai-foundation")));
    expect(ids(slice.topLevel)).toEqual(["ai-foundation:nav:plain"]);
    expect(slice.byParent("ai-foundation:nav:group")).toEqual([]);
  });

  test("allowedNavQns without an existing parent on the allowlist: child surfaces top-level", () => {
    const app = appOf(feature(MAIN_WITH_LIST));
    const slice = buildNavRegistrySliceForApp(app, new Set(["tasks:nav:list"]));
    expect(ids(slice.topLevel)).toEqual(["tasks:nav:list"]);
    expect(slice.byParent("tasks:nav:main")).toEqual([]);
  });

  test("filterAppSchemaNavsByAllowlist then slice: child of a filtered-out existing parent stays visible at top-level", () => {
    const app = appOf(feature(MAIN_WITH_LIST));
    const slice = buildNavRegistrySliceForApp(
      filterAppSchemaNavsByAllowlist(app, new Set(["tasks:nav:list"])),
    );
    expect(ids(slice.topLevel)).toEqual(["tasks:nav:list"]);
  });

  test("qualifiziert Navs pro Feature (multi-feature)", () => {
    const app = appOf(feature([nav("catalog")], "shop"), feature([nav("users")], "admin"));
    const slice = buildNavRegistrySliceForApp(app);
    expect(ids(slice.topLevel)).toEqual(["shop:nav:catalog", "admin:nav:users"]);
  });

  test.each<[string, AppSchema, ScreenDefinition["access"]]>([
    [
      "nav without its own access inherits access from the referenced screen",
      membersApp({}, ADMIN),
      ADMIN,
    ],
    [
      "nav with its own access ignores the screen's access (explicit override wins)",
      membersApp({ access: { roles: ["Admin", "Editor"] } }, ADMIN),
      { roles: ["Admin", "Editor"] },
    ],
    [
      "nav without its own access remains without access when the target screen is open (does not hide an openToAll screen)",
      membersApp(),
      undefined,
    ],
    [
      "nav without a screen remains without access (nothing to inherit)",
      appOf(feature([nav("group")])),
      undefined,
    ],
  ])("%s", (_name, app, access) => {
    const slice = buildNavRegistrySliceForApp(app);
    expect(slice.topLevel).toHaveLength(1);
    expect(slice.topLevel[0]?.access).toEqual(access);
  });

  test("end-to-end: resolveNavigation hides the entry from a role that is not allowed to see the target screen", () => {
    const source = buildNavRegistrySliceForApp(membersApp({}, ADMIN));
    const tree = resolveNavigation({ source, user: { id: "u1", roles: ["Editor"] } });
    expect(tree).toEqual([]);
  });
});

describe("nav groups across features", () => {
  const groupFeature = feature([nav("tools")], "app-shell");
  const UNDER_TOOLS = new Map([["docs:nav:list", { parent: "app-shell:nav:tools", order: 1 }]]);
  const list = (extra: Partial<NavDefinition> = {}) => nav("list", { screen: "x", ...extra });

  function expectListUnderTools(app: AppSchema) {
    const tree = resolveNavigation({ source: buildNavRegistrySliceForApp(app) });
    expect(names(tree)).toEqual(["app-shell:nav:tools"]);
    expect(names(tree[0]?.children)).toEqual(["docs:nav:list"]);
  }

  test("a feature nav can name another feature's group as parent without any helper", () => {
    const docs = feature([list({ parent: "app-shell:nav:tools" })], "docs");
    expectListUnderTools(appOf(groupFeature, docs));
  });

  test("reparentAppSchemaNavs files a foreign nav under the app's group", () => {
    const app = appOf(groupFeature, feature([list()], "docs"));
    expectListUnderTools(reparentAppSchemaNavs(app, UNDER_TOOLS));
  });

  test("a group that only gets children through the allowlist reparent stays visible", () => {
    const docs = feature([list(), nav("dropped", { screen: "y" })], "docs");
    const allowed = new Set(["app-shell:nav:tools", "docs:nav:list"]);
    expectListUnderTools(
      filterAppSchemaNavsByAllowlist(appOf(groupFeature, docs), allowed, UNDER_TOOLS),
    );
  });

  test("a group whose only child is access-hidden disappears from the tree", () => {
    const docs = feature([list({ parent: "app-shell:nav:tools", access: ADMIN })], "docs");
    const source = buildNavRegistrySliceForApp(appOf(groupFeature, docs));
    expect(resolveNavigation({ source, user: { id: "u", roles: ["User"] } })).toEqual([]);
    expect(resolveNavigation({ source, user: { id: "a", roles: ["Admin"] } })).toHaveLength(1);
  });
});

describe("the Administration group", () => {
  const admin = (id: string, order: number, extra: Partial<NavDefinition> = {}) =>
    nav(id, { order, adminArea: "tenant", screen: id, ...extra });
  const menuOf = (app: AppSchema) =>
    resolveNavigation({ source: buildNavRegistrySliceForApp(app) });

  test("collects the admin entries, closed and last, in their order", () => {
    const tree = menuOf(
      appOf(
        feature([
          admin("audit", 2),
          nav("orders", { order: 5, screen: "orders" }),
          admin("sessions", 1),
          nav("log-detail", { parent: "audit", screen: "log-detail" }),
          admin("members", 3, { menuGroup: "main" }),
          nav("devices", { order: 0, screen: "devices", menuGroup: "administration" }),
        ]),
      ),
    );
    expect(names(tree)).toEqual([
      "tasks:nav:members",
      "tasks:nav:orders",
      "kumiko:nav:administration",
    ]);
    const group = tree.at(-1);
    expect(group?.label).toBe("kumiko.nav.administration");
    expect(group?.collapsible).toBe(true);
    expect(group?.collapsedByDefault).toBe(true);
    expect(names(group?.children)).toEqual([
      "tasks:nav:devices",
      "tasks:nav:sessions",
      "tasks:nav:audit",
    ]);
    expect(names(group?.children[2]?.children)).toEqual(["tasks:nav:log-detail"]);
  });

  test("a single visible admin entry stands at the bottom without a group", () => {
    const app = appOf(
      feature([
        admin("audit", 1),
        admin("hidden", 2, { access: { roles: ["Admin"] } }),
        nav("orders", { order: 5, screen: "orders" }),
      ]),
    );
    const tree = resolveNavigation({
      source: buildNavRegistrySliceForApp(app),
      user: { id: "u", roles: ["User"] },
    });
    expect(names(tree)).toEqual(["tasks:nav:orders", "tasks:nav:audit"]);
  });

  test("does not appear in an app with workspaces", () => {
    const app: AppSchema = {
      ...appOf(feature([admin("audit", 1), admin("sessions", 2)])),
      workspaces: [{ definition: { id: "main", label: "Main" }, navMembers: [] }],
    };
    expect(names(menuOf(app))).toEqual(["tasks:nav:audit", "tasks:nav:sessions"]);
  });
});
