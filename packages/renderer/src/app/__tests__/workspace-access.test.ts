import { describe, expect, test } from "bun:test";
import type { AppSchema, WorkspaceSchema } from "../feature-schema.ts";
import {
  allowedNavQnsFor,
  filterByAccess,
  resolveActiveWorkspaceId,
  resolveDefaultId,
} from "../workspace-access.ts";

function ws(
  id: string,
  extra: Partial<WorkspaceSchema["definition"]> = {},
  navMembers: readonly string[] = [],
): WorkspaceSchema {
  return { definition: { id, label: id, ...extra }, navMembers };
}

const ADMIN = ws("admin", { access: { roles: ["Admin"] } });
const WORK = ws("work", { default: true });
const SETTINGS = ws("settings", { placement: "sidebar-footer" });

describe("workspace visibility and start value", () => {
  test("only workspaces the roles allow are visible, ordered", () => {
    const late = ws("late", { order: 2 });
    const early = ws("early", { order: 1 });
    expect(filterByAccess([ADMIN, late, early], ["User"]).map((w) => w.definition.id)).toEqual([
      "early",
      "late",
    ]);
    expect(filterByAccess([ADMIN, WORK], ["Admin"]).map((w) => w.definition.id)).toEqual([
      "admin",
      "work",
    ]);
  });

  test("the declared default starts, else the first non-footer workspace", () => {
    expect(resolveDefaultId([ADMIN, WORK], undefined)).toBe("work");
    expect(resolveDefaultId([SETTINGS, ADMIN], undefined)).toBe("admin");
    expect(resolveDefaultId([], undefined)).toBeUndefined();
  });

  test("a chosen workspace holds while visible and falls back when it vanishes", () => {
    expect(resolveActiveWorkspaceId([ADMIN, WORK], "admin", undefined)).toBe("admin");
    expect(resolveActiveWorkspaceId([WORK], "admin", undefined)).toBe("work");
  });
});

describe("allowedNavQnsFor", () => {
  const withWorkspaces = (workspaces?: readonly WorkspaceSchema[]): AppSchema => ({
    features: [],
    ...(workspaces !== undefined && { workspaces }),
  });

  test("without declared workspaces nothing is filtered", () => {
    expect(allowedNavQnsFor(withWorkspaces(), undefined)).toBeUndefined();
    expect(allowedNavQnsFor(withWorkspaces([]), undefined)).toBeUndefined();
  });

  test("the active workspace lets only its nav members through", () => {
    const active = ws("work", {}, ["f:nav:a", "f:nav:b"]);
    const allowed = allowedNavQnsFor(withWorkspaces([active, ADMIN]), active);
    expect([...(allowed ?? [])]).toEqual(["f:nav:a", "f:nav:b"]);
  });

  test("declared workspaces without a visible active one show nothing", () => {
    expect(allowedNavQnsFor(withWorkspaces([ADMIN]), undefined)?.size).toBe(0);
  });
});
