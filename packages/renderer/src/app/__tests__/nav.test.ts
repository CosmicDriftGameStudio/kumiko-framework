// parsePath/formatPath are the platform-neutral URL grammar, with and without workspaces.

import { describe, expect, test } from "bun:test";
import type { ScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import type { FeatureSchema } from "../feature-schema.ts";
import {
  formatPath,
  hasDetailScreen,
  parsePath,
  resolveTarget,
  type ScreenTarget,
} from "../nav.tsx";

describe("parsePath and formatPath", () => {
  const edit = { screenId: "task-edit", entityId: "abc" };
  test.each<[string, boolean, ScreenTarget]>([
    ["/task-list", false, { screenId: "task-list" }],
    ["/task-edit/abc", false, edit],
    ["/admin/task-list", true, { workspaceId: "admin", screenId: "task-list" }],
    ["/admin/task-edit/abc", true, { workspaceId: "admin", ...edit }],
  ])("%s (workspaces: %p) in both directions", (path, hasWorkspaces, target) => {
    expect(parsePath(path, hasWorkspaces)).toEqual(target);
    expect(formatPath(target)).toBe(path);
  });

  test("a bare workspace has an empty screen id, the shell picks the default", () => {
    expect(parsePath("/admin", true)).toEqual({ workspaceId: "admin", screenId: "" });
  });

  test("segments past the entity are ignored", () => {
    expect(parsePath("/a/b/c/d")).toEqual({ screenId: "a", entityId: "b" });
  });

  test.each([
    ["the root", "/", false],
    ["an empty path", "", false],
    ["the root with workspaces", "/", true],
    ["a malformed escape", "/task-edit/%zz", false],
    ["a malformed escape with workspaces", "/admin/task-edit/%E0%A4%A", true],
  ])("%s is no route", (_name, path, hasWorkspaces) => {
    expect(parsePath(path, hasWorkspaces)).toBeUndefined();
  });

  test.each(["foo/bar", "ä b", "a%b", "x?y#z"])("entity id %p survives the round trip", (id) => {
    const target = { screenId: "task-edit", entityId: id };
    const path = formatPath(target);
    expect(path.split("/")).toHaveLength(3);
    expect(parsePath(path)).toEqual(target);
    const inWorkspace = { workspaceId: "admin", ...target };
    expect(parsePath(formatPath(inWorkspace), true)).toEqual(inWorkspace);
  });

  test("a browser-encoded pathname is decoded exactly once", () => {
    expect(parsePath("/task-edit/%C3%A4%20b")).toEqual({ screenId: "task-edit", entityId: "ä b" });
  });
});

const layout = { sections: [{ fields: ["name"] }] };
const leaseDetail: ScreenDefinition = {
  id: "lease-detail",
  type: "custom",
  renderer: { react: "stub" },
  detailFor: "lease",
};
const leaseForms: ScreenDefinition[] = [
  { id: "lease-list", type: "entityList", entity: "lease", columns: ["name"] },
  { id: "lease-edit", type: "entityEdit", entity: "lease", layout },
  { id: "lease-edit-quick", type: "entityEdit", entity: "lease", layout },
];
const featuresWith = (...screens: ScreenDefinition[]): FeatureSchema[] => [
  { featureName: "property", entities: {}, screens },
];
const lease = { entity: "lease", id: "l-1" };

describe("resolveTarget", () => {
  test("a screen target passes through unchanged", () => {
    const target = { screenId: "task-edit", entityId: "abc" };
    expect(resolveTarget([], target)).toBe(target);
  });

  // The short id, not "property:screen:lease-detail": the routed screen qualifies it itself, a
  // qualified one was once qualified twice and fell back to the app's default screen.
  // Several edit forms of one entity must not confuse the lookup: only detailFor counts.
  test.each([
    ["the only screen", featuresWith(leaseDetail)],
    ["one of several screens of the entity", featuresWith(...leaseForms, leaseDetail)],
  ])("an entity resolves to its detailFor screen: %s", (_name, features) => {
    const resolved = resolveTarget(features, lease);
    expect(resolved).toEqual({ screenId: "lease-detail", entityId: "l-1" });
    expect("workspaceId" in resolved).toBe(false);
  });

  test("the workspace carries through", () => {
    expect(resolveTarget(featuresWith(leaseDetail), { ...lease, workspaceId: "admin" })).toEqual({
      workspaceId: "admin",
      screenId: "lease-detail",
      entityId: "l-1",
    });
  });

  test("an unknown entity throws with its name", () => {
    expect(() => resolveTarget(featuresWith(leaseDetail), { entity: "boat", id: "b-1" })).toThrow(
      /"boat"/,
    );
  });
});

test.each<[string, FeatureSchema[], boolean]>([
  ["a screen declares detailFor", featuresWith(leaseDetail), true],
  ["only lists and forms", featuresWith(...leaseForms), false],
  ["no features", [], false],
])("hasDetailScreen: %s", (_name, features, expected) => {
  expect(hasDetailScreen(features, "lease")).toBe(expected);
});
