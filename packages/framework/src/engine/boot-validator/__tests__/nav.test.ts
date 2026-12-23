import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { withBootValidatorFixture } from "@cosmicdrift/kumiko-testing/helpers";
import type { NavDefinition } from "@cosmicdrift/kumiko-types/nav";
import type { WorkspaceDefinition } from "@cosmicdrift/kumiko-types/workspace";
import { stubQuery, textEntity, validateBoot } from "../../__tests__/boot-fixtures.ts";
import { validateBoot as validateBootWithOptions } from "../../boot-validator.ts";
import { defineFeature } from "../../define-feature.ts";
import type { BootWarning, BootWarningSink } from "../boot-warning.ts";
import { warnOnNavAccessInversion, warnOnUnreachableNavScreens } from "../nav.ts";
import { deriveNavAllowlistFromWorkspaces, resolveNavAllowlist } from "../workspaces.ts";

type Nav = NavDefinition & { readonly featureName: string };
type Workspace = WorkspaceDefinition & { readonly featureName: string };

function navs(...defs: Array<Omit<Nav, "label" | "featureName">>): Map<string, Nav> {
  return new Map(
    defs.map((d) => [`vehicles:nav:${d.id}`, { label: d.id, featureName: "vehicles", ...d }]),
  );
}
const workspaces = (main?: Pick<Workspace, "nav">): Map<string, Workspace> =>
  new Map(
    main
      ? [
          [
            "vehicles:workspace:main",
            { id: "main", label: "Main", featureName: "vehicles", ...main },
          ],
        ]
      : [],
  );

const VIN = "vehicles:screen:vin";
const TITLE = "vehicles:screen:title";

let warnings: BootWarning[];
const warn: BootWarningSink = (warning) => {
  warnings.push(warning);
};
beforeEach(() => {
  warnings = [];
});

describe("warnOnUnreachableNavScreens", () => {
  test("does not warn for a nav whose screen is reached by an allowlisted nav", () => {
    const all = navs({ id: "a", screen: VIN }, { id: "b", screen: VIN });
    warnOnUnreachableNavScreens(warn, all, new Set(["vehicles:nav:a"]));
    expect(warnings).toHaveLength(0);
  });

  test("warns only for the unallowlisted nav whose screen nobody else reaches", () => {
    const onVin = [
      { id: "a", screen: VIN },
      { id: "b", screen: VIN },
    ];
    const all = navs(...onVin, { id: "c", screen: TITLE });
    warnOnUnreachableNavScreens(warn, all, new Set(["vehicles:nav:a"]));
    expect(warnings).toHaveLength(1);
    expect(warnings[0]?.message).toContain("vehicles:nav:c");
    expect(warnings[0]?.message).toContain("vehicles");
    expect(warnings[0]?.message).toContain("vehicles:screen:title");
    expect(warnings[0]).toMatchObject({ kind: "nav/screen-unreachable", feature: "vehicles" });
  });

  test("navAllowlistExempt suppresses the warning for an exempted nav", () => {
    const all = navs({ id: "a", screen: VIN }, { id: "c", screen: TITLE });
    const allow = new Set(["vehicles:nav:a"]);
    warnOnUnreachableNavScreens(warn, all, allow, new Set(["vehicles:nav:c"]));
    expect(warnings).toHaveLength(0);
  });

  test("never warns for a nav without a screen (pure grouping entry)", () => {
    warnOnUnreachableNavScreens(warn, navs({ id: "group" }), new Set());
    expect(warnings).toHaveLength(0);
  });
});

describe("warnOnUnreachableNavScreens remedy text", () => {
  const unreachable = navs({ id: "c", screen: TITLE });

  test("workspace-derived allowlist points at workspace nav assignment", () => {
    warnOnUnreachableNavScreens(warn, unreachable, new Set(), new Set(), "workspaces");
    expect(warnings[0]?.message).toContain("add it to a workspace's `nav` array");
    expect(warnings[0]?.message).not.toContain("add it to the allowlist");
  });

  test("explicit allowlist points at the allowlist", () => {
    warnOnUnreachableNavScreens(warn, unreachable, new Set());
    expect(warnings[0]?.message).toContain("add it to the allowlist");
  });
});

describe("warnOnNavAccessInversion", () => {
  const nav = (id: string, rest: Partial<Nav>): [string, Nav] => [
    `f:nav:${id}`,
    { id, label: id, featureName: "f", ...rest },
  ];
  const parent = nav("p", { access: { roles: ["Admin"] } });
  const leaf = (access: Nav["access"]) => nav("l", { parent: "f:nav:p", access });

  test("warns for a leaf whose roles are disjoint from the parent's", () => {
    warnOnNavAccessInversion(warn, new Map([parent, leaf({ roles: ["User"] })]));
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatchObject({ kind: "nav/access-inversion", feature: "f" });
  });

  test("no misleading 'requires roles []' warning for an invalid openToAll leaf", () => {
    warnOnNavAccessInversion(warn, new Map([parent, leaf({ openToAll: { reason: "" } })]));
    expect(warnings).toHaveLength(0);
  });
});

describe("resolveNavAllowlist (workspace-derived allowlist)", () => {
  const listed = workspaces({ nav: ["vehicles:nav:a"] });
  const a = { id: "a", screen: VIN };

  function warnFor(all: Map<string, Nav>, explicit: Set<string> | undefined, ws = listed) {
    const allowlist = resolveNavAllowlist(explicit, all, ws);
    warnOnUnreachableNavScreens(warn, all, allowlist ?? new Set());
    return allowlist;
  }

  test("does not warn for a nav listed in a workspace's nav array", () => {
    warnFor(navs(a), undefined);
    expect(warnings).toHaveLength(0);
  });

  test("does not warn for a nav that self-assigns via workspaces", () => {
    const self = navs({ ...a, workspaces: ["vehicles:workspace:main"] });
    warnFor(self, undefined, workspaces({}));
    expect(warnings).toHaveLength(0);
  });

  test("warns for a nav in no workspace whose screen nobody else reaches", () => {
    warnFor(navs(a, { id: "orphan", screen: TITLE }), undefined);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]?.message).toContain("vehicles:nav:orphan");
  });

  test("does not warn when the app has no workspaces at all", () => {
    expect(resolveNavAllowlist(undefined, navs(a), workspaces())).toBeUndefined();
  });

  test("an explicit navAllowlist wins over the workspace-derived one", () => {
    expect(warnFor(navs(a), new Set())).toEqual(new Set());
    expect(warnings).toHaveLength(1);
    expect(warnings[0]?.message).toContain("vehicles:nav:a");
  });
});

describe("deriveNavAllowlistFromWorkspaces", () => {
  test("unions workspace.nav entries and self-assigning nav.workspaces entries", () => {
    const all = navs(
      { id: "a", screen: VIN },
      { id: "b", screen: TITLE, workspaces: ["vehicles:workspace:main"] },
    );
    const ws = workspaces({ nav: ["vehicles:nav:a"] });
    expect(deriveNavAllowlistFromWorkspaces(all, ws)).toEqual(
      new Set(["vehicles:nav:a", "vehicles:nav:b"]),
    );
  });
});

function shopFeature(setup: (r: Parameters<Parameters<typeof defineFeature>[1]>[0]) => void) {
  return defineFeature("shop", (r) => {
    r.entity(textEntity("item", ["title"]));
    r.queryHandler(stubQuery("item:list"));
    r.screen({ id: "item-list", type: "entityList", entity: "item", columns: ["title"] });
    r.nav({ id: "items", label: "Items", screen: "shop:screen:item-list" });
    setup(r);
  });
}

describe("validateBoot nav allowlist wiring", () => {
  let warnSpy: ReturnType<typeof spyOn<Console, "warn">>;

  beforeEach(() => {
    warnSpy = spyOn(console, "warn").mockImplementation(() => {});
  });

  afterEach(() => {
    warnSpy.mockRestore();
  });

  const shopWithOrphan = (options: { readonly withWorkspace: boolean }) =>
    shopFeature((r) => {
      r.screen({ id: "orphan-list", type: "entityList", entity: "item", columns: ["title"] });
      r.nav({ id: "orphan", label: "Orphan", screen: "shop:screen:orphan-list" });
      if (options.withWorkspace) {
        r.workspace({ id: "main", label: "Main", nav: ["shop:nav:items"] });
      }
    });
  const unreachableWarnings = () =>
    warnSpy.mock.calls.filter(([message]) => String(message).includes("unreachable"));

  test("a workspace app warns once for a nav no workspace reaches", () => {
    validateBoot([shopWithOrphan({ withWorkspace: true })]);
    expect(unreachableWarnings()).toHaveLength(1);
    expect(String(unreachableWarnings()[0]?.[0])).toContain("shop:nav:orphan");
  });

  test("navAllowlistExempt passed to validateBoot suppresses that warning", () => {
    validateBootWithOptions(withBootValidatorFixture([shopWithOrphan({ withWorkspace: true })]), {
      navAllowlistExempt: new Set(["shop:nav:orphan"]),
    });
    expect(unreachableWarnings()).toHaveLength(0);
  });

  test("an app without workspaces and without an allowlist does not warn", () => {
    validateBoot([shopWithOrphan({ withWorkspace: false })]);
    expect(unreachableWarnings()).toHaveLength(0);
  });
});

describe("validateBoot nav display heading and badge", () => {
  const boot = (entry: Omit<NavDefinition, "id" | "label">) => () =>
    validateBoot([shopFeature((r) => r.nav({ id: "entry", label: "Entry", ...entry }))]);
  const screen = "shop:screen:item-list";

  test("a heading with a screen is rejected", () => {
    expect(boot({ display: "heading", screen })).toThrow(/display "heading"/);
  });

  test("a heading without a screen is accepted", () => {
    expect(boot({ display: "heading" })).not.toThrow();
  });

  test("a badge pointing at an unknown query is rejected", () => {
    const badge = { query: "shop:query:missing", field: "open" };
    expect(boot({ screen, badge })).toThrow(/shop:query:missing/);
  });

  test("a badge pointing at a registered query is accepted", () => {
    const badge = { query: "shop:query:item:list", field: "open" };
    expect(boot({ screen, badge })).not.toThrow();
  });
});
