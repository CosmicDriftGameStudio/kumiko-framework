import { describe, expect, test } from "bun:test";
import type { CustomScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import type { FeatureSchema } from "../../index.ts";
import {
  firstLandingScreenQnForProjectedSchema,
  firstOpenScreenQn,
  resolveRootScreenQn,
} from "../app-boot.ts";

function feature(
  overrides: Partial<FeatureSchema> & { readonly featureName: string },
): FeatureSchema {
  return { entities: {}, screens: [], ...overrides };
}

function customScreen(
  overrides: Partial<CustomScreenDefinition> & { readonly id: string },
): CustomScreenDefinition {
  return { type: "custom", renderer: {}, ...overrides };
}

function navEntry(featureName: string, id: string, screen = `${featureName}:screen:${id}`) {
  return { id, label: `${featureName}:nav.${id}`, screen };
}

const shop = feature({
  featureName: "shop",
  screens: [customScreen({ id: "catalog" })],
  navs: [navEntry("shop", "catalog")],
});

function restrictedDashboard(role: string): FeatureSchema {
  return feature({
    featureName: "admin",
    screens: [customScreen({ id: "dashboard", access: { roles: [role] } })],
    navs: [navEntry("admin", "dashboard")],
  });
}

const unplacedDashboard = feature({
  featureName: "admin",
  screens: [customScreen({ id: "dashboard", access: { roles: ["SystemAdmin"] } })],
});

// No nav entry — this is auth-mfa's dormant custom-screen convention.
const dormantMfa = feature({
  featureName: "auth-mfa",
  screens: [
    customScreen({
      id: "auth-mfa-enable",
      access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
    }),
  ],
});

describe("firstOpenScreenQn", () => {
  test.each<[string, FeatureSchema[], string | undefined]>([
    ["picks an open screen that is placed in nav", [shop], "shop:screen:catalog"],
    ["skips a dormant open screen without nav entry", [dormantMfa, shop], "shop:screen:catalog"],
    [
      "skips role-restricted screens even when placed in nav",
      [restrictedDashboard("Admin")],
      undefined,
    ],
    ["returns undefined when no screen is both open and nav-placed", [dormantMfa], undefined],
    [
      "resolves a bare screen id in nav to the qualified screen name",
      [{ ...shop, navs: [navEntry("shop", "catalog", "catalog")] }],
      "shop:screen:catalog",
    ],
  ])("%s", (_name, features, expected) => {
    expect(firstOpenScreenQn(features)).toBe(expected);
  });
});

describe("firstLandingScreenQnForProjectedSchema", () => {
  test("SystemAdmin-only schema: firstOpenScreenQn is undefined, projected landing returns it", () => {
    const features = [restrictedDashboard("SystemAdmin")];
    expect(firstOpenScreenQn(features)).toBeUndefined();
    expect(firstLandingScreenQnForProjectedSchema(features)).toBe("admin:screen:dashboard");
  });

  test.each<[string, FeatureSchema[], string | undefined]>([
    [
      "restricted declared first, open second: still prefers the open screen",
      [restrictedDashboard("SystemAdmin"), shop],
      "shop:screen:catalog",
    ],
    ["restricted screen not placed in nav is never returned", [unplacedDashboard], undefined],
  ])("%s", (_name, features, expected) => {
    expect(firstLandingScreenQnForProjectedSchema(features)).toBe(expected);
  });
});

describe("resolveRootScreenQn", () => {
  test.each<[string, FeatureSchema[], string, boolean, string | undefined]>([
    [
      "projected, explicit screen missing: falls back to the first reachable screen",
      [shop],
      "shop:screen:missing",
      true,
      "shop:screen:catalog",
    ],
    [
      "projected, explicit screen present: keeps it",
      [shop],
      "shop:screen:catalog",
      true,
      "shop:screen:catalog",
    ],
    [
      "unprojected, explicit screen missing: keeps it unchanged",
      [shop],
      "shop:screen:missing",
      false,
      "shop:screen:missing",
    ],
    [
      "projected, nothing reachable: undefined (no-open-screen banner)",
      [unplacedDashboard],
      "admin:screen:missing",
      true,
      undefined,
    ],
  ])("%s", (_name, features, explicit, projected, expected) => {
    expect(resolveRootScreenQn(features, explicit, projected)).toBe(expected);
  });
});
