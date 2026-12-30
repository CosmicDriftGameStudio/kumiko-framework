import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { withBootValidatorFixture } from "@cosmicdrift/kumiko-testing/helpers";
import type { FeatureRegistrar } from "@cosmicdrift/kumiko-types/feature-registrar";
import type { NavDefinition } from "@cosmicdrift/kumiko-types/nav";
import { listScreen, stubQuery, textEntity, validateBoot } from "../../__tests__/boot-fixtures.ts";
import { validateBoot as validateBootWithOptions } from "../../boot-validator.ts";
import { defineFeature } from "../../define-feature.ts";
import type { BootWarning, BootWarningSink } from "../boot-warning.ts";
import { warnOnNavAccessInversion, warnOnUnreachableNavScreens } from "../nav.ts";
import { deriveNavAllowlistFromWorkspaces, resolveNavAllowlist } from "../workspaces.ts";

const navs = (...entries: Omit<NavDefinition, "label">[]) =>
  new Map(
    entries.map((entry) => [
      `vehicles:nav:${entry.id}`,
      { label: entry.id, featureName: "vehicles", ...entry },
    ]),
  );
const workspaceWith = (rest: { readonly nav?: readonly string[] }) =>
  new Map([
    ["vehicles:workspace:main", { id: "main", label: "Main", featureName: "vehicles", ...rest }],
  ]);

function warningsOf(check: (warn: BootWarningSink) => void): readonly BootWarning[] {
  const warnings: BootWarning[] = [];
  check((warning) => warnings.push(warning));
  return warnings;
}

const a = { id: "a", screen: "vehicles:screen:vin" };
const b = { id: "b", screen: "vehicles:screen:vin" };
const c = { id: "c", screen: "vehicles:screen:title" };
const A = new Set(["vehicles:nav:a"]);
const C = new Set(["vehicles:nav:c"]);
const NONE = new Set<string>();

describe("warnOnUnreachableNavScreens", () => {
  test("warns only for the unallowlisted nav whose screen nobody else reaches", () => {
    const warnings = warningsOf((warn) => warnOnUnreachableNavScreens(warn, navs(a, b, c), A));
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatchObject({ kind: "nav/screen-unreachable", feature: "vehicles" });
    expect(warnings[0]?.message).toContain("vehicles:nav:c");
    expect(warnings[0]?.message).toContain("vehicles:screen:title");
  });

  test.each<[string, (warn: BootWarningSink) => void]>([
    [
      "a nav whose screen is reached by an allowlisted nav",
      (warn) => warnOnUnreachableNavScreens(warn, navs(a, b), A),
    ],
    ["an exempted nav", (warn) => warnOnUnreachableNavScreens(warn, navs(a, c), A, C)],
    [
      "a nav without a screen (pure grouping entry)",
      (warn) => warnOnUnreachableNavScreens(warn, navs({ id: "group" }), NONE),
    ],
  ])("does not warn for %s", (_name, check) => {
    expect(warningsOf(check)).toEqual([]);
  });

  test("the remedy names the workspace array or the allowlist, whichever applies", () => {
    const [derived] = warningsOf((warn) =>
      warnOnUnreachableNavScreens(warn, navs(c), NONE, NONE, "workspaces"),
    );
    expect(derived?.message).toContain("add it to a workspace's `nav` array");
    expect(derived?.message).not.toContain("add it to the allowlist");
    const [explicit] = warningsOf((warn) => warnOnUnreachableNavScreens(warn, navs(c), NONE));
    expect(explicit?.message).toContain("add it to the allowlist");
  });
});

describe("warnOnNavAccessInversion", () => {
  const underAdmin = (access: NavDefinition["access"]) =>
    warningsOf((warn) =>
      warnOnNavAccessInversion(
        warn,
        navs(
          { id: "parent", access: { roles: ["Admin"] } },
          { id: "leaf", parent: "vehicles:nav:parent", access },
        ),
      ),
    );

  test("warns for a leaf whose roles are disjoint from the parent's", () => {
    expect(underAdmin({ roles: ["User"] })).toEqual([
      expect.objectContaining({ kind: "nav/access-inversion", feature: "vehicles" }),
    ]);
  });

  test("no misleading 'requires roles []' warning for an invalid openToAll leaf", () => {
    expect(underAdmin({ openToAll: { reason: "" } })).toEqual([]);
  });
});

describe("resolveNavAllowlist", () => {
  const listsA = workspaceWith({ nav: ["vehicles:nav:a"] });
  const selfAssigned = { workspaces: ["vehicles:workspace:main"] };

  test("without an explicit list it is the workspace navs plus the self-assigning navs", () => {
    const all = navs(a, { ...b, ...selfAssigned }, c);
    const expected = new Set(["vehicles:nav:a", "vehicles:nav:b"]);
    expect(deriveNavAllowlistFromWorkspaces(all, listsA)).toEqual(expected);
    expect(resolveNavAllowlist(undefined, all, listsA)).toEqual(expected);
  });

  test("a self-assigning nav counts although no workspace lists any nav", () => {
    const own = navs({ ...a, ...selfAssigned });
    expect(resolveNavAllowlist(undefined, own, workspaceWith({}))).toEqual(A);
  });

  test("an explicit navAllowlist wins over the workspace-derived one", () => {
    expect(resolveNavAllowlist(NONE, navs(a), listsA)).toEqual(NONE);
  });

  test("an app without workspaces has no allowlist", () => {
    expect(resolveNavAllowlist(undefined, navs(a), new Map())).toBeUndefined();
  });
});

const shopFeature = (setup: (r: FeatureRegistrar) => void) =>
  defineFeature("shop", (r) => {
    r.entity(textEntity("item", ["title"]));
    r.queryHandler(stubQuery("item:list"));
    r.screen(listScreen("item-list", "item", ["title"]));
    r.nav({ id: "items", label: "Items", screen: "shop:screen:item-list" });
    setup(r);
  });

describe("validateBoot nav allowlist wiring", () => {
  let warnSpy: ReturnType<typeof spyOn<Console, "warn">>;
  beforeEach(() => {
    warnSpy = spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => {
    warnSpy.mockRestore();
  });

  const shopWithOrphan = (withWorkspace: boolean) =>
    shopFeature((r) => {
      r.screen(listScreen("orphan-list", "item", ["title"]));
      r.nav({ id: "orphan", label: "Orphan", screen: "shop:screen:orphan-list" });
      if (withWorkspace) r.workspace({ id: "main", label: "Main", nav: ["shop:nav:items"] });
    });
  const unreachableWarnings = () =>
    warnSpy.mock.calls.map(String).filter((message) => message.includes("reachable"));

  test("a workspace app warns once for a nav no workspace reaches", () => {
    validateBoot([shopWithOrphan(true)]);
    expect(unreachableWarnings()).toEqual([expect.stringContaining("shop:nav:orphan")]);
  });

  test("several unreachable navs stay one log line, while every warning is returned", () => {
    const shop = shopFeature((r) => {
      for (const id of ["orphan", "stray"]) {
        r.screen(listScreen(`${id}-list`, "item", ["title"]));
        r.nav({ id, label: id, screen: `shop:screen:${id}-list` });
      }
      r.workspace({ id: "main", label: "Main", nav: ["shop:nav:items"] });
    });

    const { warnings } = validateBootWithOptions(withBootValidatorFixture([shop]));

    expect(warnings.filter((warning) => warning.kind === "nav/screen-unreachable")).toHaveLength(2);
    const lines = warnSpy.mock.calls.map(String).filter((line) => line.includes("sidebar"));
    expect(lines).toEqual([
      expect.stringContaining(
        "2 nav entries are not reachable from the sidebar: shop:nav:orphan, shop:nav:stray.",
      ),
    ]);
  });

  test("navAllowlistExempt passed to validateBoot suppresses that warning", () => {
    validateBootWithOptions(withBootValidatorFixture([shopWithOrphan(true)]), {
      navAllowlistExempt: new Set(["shop:nav:orphan"]),
    });
    expect(unreachableWarnings()).toEqual([]);
  });

  test("an app without workspaces and without an allowlist does not warn", () => {
    validateBoot([shopWithOrphan(false)]);
    expect(unreachableWarnings()).toEqual([]);
  });
});

describe("validateBoot nav display heading and badge", () => {
  const boot = (entry: Omit<NavDefinition, "id" | "label">) => () =>
    validateBoot([shopFeature((r) => r.nav({ id: "entry", label: "Entry", ...entry }))]);
  const screen = "shop:screen:item-list";
  const badge = (query: string) => ({ screen, badge: { query, field: "open" } });

  test("a heading must not have a screen", () => {
    expect(boot({ display: "heading", screen })).toThrow(/display "heading"/);
    expect(boot({ display: "heading" })).not.toThrow();
  });

  test("a badge needs a registered query", () => {
    expect(boot(badge("shop:query:missing"))).toThrow(/shop:query:missing/);
    expect(boot(badge("shop:query:item:list"))).not.toThrow();
  });
});
