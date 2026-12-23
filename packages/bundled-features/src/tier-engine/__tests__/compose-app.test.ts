import { describe, expect, test } from "bun:test";
import { defineFeature, type FeatureDefinition } from "@cosmicdrift/kumiko-framework/engine";
import { type AddOnMap, type ComposeAppInput, composeApp, type TierMap } from "../compose-app.ts";

// --- App-specific cap shape (typed, not `Record<string, unknown>`) ---

type AppCaps = {
  readonly apps: number;
  readonly mailsPerMonth: number;
};

// --- Test fixtures ---

const baseFeature = defineFeature("auth", () => {});
const tenantF = defineFeature("tenant", () => {});
const designerF = defineFeature("designer", () => {});
const aiPatchF = defineFeature("ai-patch", () => {});
const aiConvF = defineFeature("ai-conversation", () => {});
const byokEncF = defineFeature("byok-encryption", () => {});
const dedicatedF = defineFeature("dedicated-stack", () => {});

const featureRegistry: Record<string, FeatureDefinition> = {
  designer: designerF,
  "ai-patch": aiPatchF,
  "ai-conversation": aiConvF,
  "byok-encryption": byokEncF,
  "dedicated-stack": dedicatedF,
};

const tierMap: TierMap<AppCaps> = {
  free: { features: [], caps: { apps: 1, mailsPerMonth: 1000 } },
  pro: { features: ["designer", "ai-patch"], caps: { apps: 5, mailsPerMonth: 10_000 } },
  business: {
    features: ["designer", "ai-patch", "ai-conversation"],
    caps: { apps: 20, mailsPerMonth: 50_000 },
  },
};

const addOnMap: AddOnMap<AppCaps> = {
  "byok-encryption": { features: ["byok-encryption"] },
  "dedicated-stack": {
    features: ["dedicated-stack"],
    capOverrides: { mailsPerMonth: 100_000 },
  },
};

// --- Tests ---

const compose = (overrides: Partial<ComposeAppInput<AppCaps>> & { tier: string }) =>
  composeApp<AppCaps>({
    base: [baseFeature],
    featureRegistry,
    tierMap,
    addOnMap,
    addOns: [],
    ...overrides,
  });
const namesOf = (overrides: Parameters<typeof compose>[0]) =>
  compose(overrides).features.map((f) => f.name);

describe("composeApp", () => {
  test("Free tier mounts only base features", () => {
    const result = compose({ base: [baseFeature, tenantF], tier: "free" });

    expect(result.features.map((f) => f.name)).toEqual(["auth", "tenant"]);
    // Typed caps — `result.caps.apps` is `number`, not `unknown`.
    expect(result.caps.apps).toBe(1);
    expect(result.caps.mailsPerMonth).toBe(1000);
  });

  test("Pro tier adds Designer + ai-patch", () => {
    const result = compose({ base: [baseFeature, tenantF], tier: "pro" });

    expect(result.features.map((f) => f.name)).toEqual(["auth", "tenant", "designer", "ai-patch"]);
    expect(result.caps).toEqual({ apps: 5, mailsPerMonth: 10_000 });
  });

  test("Add-On adds its features on top of tier", () => {
    expect(namesOf({ tier: "pro", addOns: ["byok-encryption"] })).toEqual([
      "auth",
      "designer",
      "ai-patch",
      "byok-encryption",
    ]);
  });

  test("Add-On capOverrides win over tier caps", () => {
    expect(compose({ tier: "pro", addOns: ["dedicated-stack"] }).caps).toEqual({
      apps: 5, // from pro
      mailsPerMonth: 100_000, // overridden by dedicated-stack
    });
  });

  test("dedupe — feature listed in tier and add-on mounts only once", () => {
    // Set up an add-on that re-lists ai-patch (which Pro already has).
    const overlapAddOnMap: AddOnMap<AppCaps> = {
      ...addOnMap,
      "ai-power-pack": { features: ["ai-patch", "ai-conversation"] },
    };

    const names = namesOf({
      base: [],
      addOnMap: overlapAddOnMap,
      tier: "pro",
      addOns: ["ai-power-pack"],
    });

    // ai-patch only mounts once, ai-conversation mounts as add-on extension.
    expect(names).toEqual(["designer", "ai-patch", "ai-conversation"]);
    expect(names.filter((n) => n === "ai-patch")).toHaveLength(1);
  });

  const brokenTierMap: TierMap<AppCaps> = {
    ...tierMap,
    "broken-tier": {
      features: ["does-not-exist"],
      caps: { apps: 0, mailsPerMonth: 0 },
    },
  };

  test.each<[string, Parameters<typeof compose>[0], RegExp]>([
    ["unknown tier throws with helpful message", { tier: "platinum" }, /unknown tier "platinum"/],
    [
      "unknown add-on throws with helpful message",
      { tier: "free", addOns: ["unicorn-mode"] },
      /unknown add-on "unicorn-mode"/,
    ],
    [
      "tier referencing unknown feature throws",
      { tierMap: brokenTierMap, tier: "broken-tier" },
      /unknown feature "does-not-exist"/,
    ],
  ])("%s", (_name, overrides, message) => {
    expect(() => compose({ base: [], ...overrides })).toThrow(message);
  });
});
