import { describe, expect, test } from "bun:test";
import {
  createRegistry,
  defineFeature,
  type NavDefinition,
  type WorkspaceDefinition,
} from "@cosmicdrift/kumiko-framework/engine";
import { deriveNavAllowlistFromWorkspaces } from "../boot-validator/workspaces.ts";

const navFeature = (
  name: string,
  navs: readonly { id: string; order?: number; adminArea?: "tenant" | "platform" }[],
) =>
  defineFeature(name, (r) => {
    for (const nav of navs) {
      r.nav({ label: `${name}.${nav.id}`, screen: `${name}:screen:${nav.id}`, ...nav });
    }
  });

const hostFeature = (
  area: "tenant" | "platform" | undefined,
  explicit?: readonly string[],
  id = "host",
) =>
  defineFeature(id, (r) => {
    r.workspace({
      id: "main",
      label: "test.workspace",
      collectAdminArea: area,
      nav: explicit === undefined ? undefined : [...explicit],
    });
  });

describe("collectAdminArea", () => {
  const tagged = (id: string, order: number) => ({ id, order, adminArea: "tenant" as const });
  const alpha = navFeature("alpha", [tagged("a-late", 30), tagged("a-same", 10)]);
  const beta = navFeature("beta", [
    tagged("b-same", 10),
    tagged("b-early", 5),
    { id: "b-platform", order: 1, adminArea: "platform" },
    { id: "b-untagged", order: 2 },
  ]);
  const mainNavs = (...hosts: ReturnType<typeof hostFeature>[]) =>
    createRegistry([alpha, beta, ...hosts]).getWorkspaceNavs("host:workspace:main");

  test("lists tagged navs by order, ties in registration order", () => {
    expect(mainNavs(hostFeature("tenant"))).toEqual([
      "beta:nav:b-early",
      "alpha:nav:a-same",
      "beta:nav:b-same",
      "alpha:nav:a-late",
    ]);
  });

  test("explicit nav entries come first and appear once", () => {
    expect(mainNavs(hostFeature("tenant", ["alpha:nav:a-late"]))).toEqual([
      "alpha:nav:a-late",
      "beta:nav:b-early",
      "alpha:nav:a-same",
      "beta:nav:b-same",
    ]);
  });

  test("navs of another area and untagged navs are not collected", () => {
    expect(mainNavs(hostFeature("platform"))).toEqual(["beta:nav:b-platform"]);
  });

  test("a workspace without collectAdminArea stays unchanged", () => {
    const navs = mainNavs(
      hostFeature(undefined, ["beta:nav:b-untagged"]),
      hostFeature("tenant", undefined, "other"),
    );
    expect(navs).toEqual(["beta:nav:b-untagged"]);
  });

  test("the nav allowlist contains collected navs only for collected areas", () => {
    const navDef = (id: string, adminArea: "tenant" | "platform") => ({
      id,
      label: "x",
      screen: "x:screen:x",
      adminArea,
      featureName: "x",
    });
    const navDefs = new Map<string, NavDefinition & { readonly featureName: string }>([
      ["alpha:nav:a-same", navDef("a-same", "tenant")],
      ["beta:nav:b-platform", navDef("b-platform", "platform")],
    ]);
    const workspaces = new Map<string, WorkspaceDefinition & { readonly featureName: string }>([
      [
        "host:workspace:main",
        { id: "main", label: "x", collectAdminArea: "tenant", featureName: "host" },
      ],
    ]);
    const allowlist = deriveNavAllowlistFromWorkspaces(navDefs, workspaces);
    expect(allowlist.has("alpha:nav:a-same")).toBe(true);
    expect(allowlist.has("beta:nav:b-platform")).toBe(false);
  });
});
