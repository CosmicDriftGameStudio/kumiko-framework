// Unit test (no DB) — the composition logic is pure given a tier resolver
// function + a GlobalFeatureToggleRuntime whose in-memory snapshot is set
// directly via .apply(). Pins the semantics documented in
// compose-tier-resolver.ts:
//   - tier-managed toggleables (in SOME tier's `features` list, per the
//     tierResolver(SYSTEM_TENANT_ID) union convention): the global layer
//     only NARROWS what the tier grants — an explicit `false` removes it,
//     no row / `true` leaves the tier's grant untouched, it can never widen
//     beyond what the tenant's own tier includes.
//   - tier-unaware toggleables (in NO tier's `features` list at all, e.g. a
//     pure operator kill-switch like auth-self-registration): membership
//     comes entirely from computeEffectiveFeatures' normal cascade
//     (override ?? toggleableDefault) since no tier ever votes on them.

import { describe, expect, test } from "bun:test";
import type { DbConnection } from "@cosmicdrift/kumiko-framework/db";
import {
  createRegistry,
  defineFeature,
  type EffectiveFeaturesResolver,
  SYSTEM_TENANT_ID,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { composeTierResolverWithGlobalToggles } from "../compose-tier-resolver.ts";
import { GlobalFeatureToggleRuntime } from "../toggle-runtime.ts";

// Never touched by .apply()/.readOverride() — the runtime only does I/O in
// .initialize()/.refresh(), which this test never calls.
const fakeDb = {} as unknown as DbConnection;

// Mirrors publicstatus's real mix: "personal-access-tokens" is Team-tier-
// gated (toggleable, default false), "auth-self-registration" is a global
// kill-switch no tier ever lists (toggleable, default true).
const testRegistry = createRegistry([
  defineFeature("personal-access-tokens", (r) => {
    r.toggleable({ default: false });
  }),
  defineFeature("auth-self-registration", (r) => {
    r.toggleable({ default: true });
  }),
]);

// Like tier-engine's resolver: SYSTEM_TENANT_ID gets the union of all tiers, a real tenant its own.
function tiers(
  union: readonly string[],
  ownTier: readonly string[] = [],
): EffectiveFeaturesResolver {
  return (tenantId: TenantId) => new Set(tenantId === SYSTEM_TENANT_ID ? union : ownTier);
}

// mergeAlwaysOn keeps the union non-empty even when no tier grants anything.
const tierResolverGranting = (...features: readonly string[]) =>
  tiers([...features, "always-on-stand-in"], features);

function compose(
  tierResolver: EffectiveFeaturesResolver,
  overrides: Record<string, boolean> = {},
  registry = testRegistry,
) {
  const runtime = new GlobalFeatureToggleRuntime(fakeDb, registry);
  for (const [name, enabled] of Object.entries(overrides)) runtime.apply(name, enabled);
  const composed = composeTierResolverWithGlobalToggles(tierResolver, runtime, registry);
  const granted = () => [...composed("t1" as TenantId)].sort();
  return { runtime, composed, granted };
}

const PAT = "personal-access-tokens";
const SIGNUP = "auth-self-registration";

describe("composeTierResolverWithGlobalToggles", () => {
  test.each<[string, EffectiveFeaturesResolver, Record<string, boolean>, string[]]>([
    // Regression pin: `toggleable({default:false})` must not fall back to its default
    // while the tier grants it and there is no override row.
    ["no override row: the tier's grant stays on", tierResolverGranting(PAT), {}, [SIGNUP, PAT]],
    [
      "override=false removes a granted feature",
      tierResolverGranting(PAT),
      { [PAT]: false },
      [SIGNUP],
    ],
    [
      "override=true cannot widen beyond the tenant's tier",
      tiers([PAT]),
      { [PAT]: true },
      [SIGNUP],
    ],
    ["a tier-unaware toggleable defaults on", tierResolverGranting(), {}, [SIGNUP]],
    [
      "override=false turns a tier-unaware one off",
      tierResolverGranting(),
      { [SIGNUP]: false },
      [],
    ],
  ])("%s", (_name, tierResolver, overrides, expected) => {
    expect(compose(tierResolver, overrides).granted()).toEqual(expected);
  });

  test("flip back on restores a tier-unaware feature's default", () => {
    const { runtime, granted } = compose(tierResolverGranting(), { [SIGNUP]: false });
    expect(granted()).toEqual([]);

    runtime.apply(SIGNUP, true);
    expect(granted()).toEqual([SIGNUP]);
  });

  test("an empty SYSTEM_TENANT_ID union throws instead of disabling all tier-gating", () => {
    // Otherwise every toggleable would count as tier-unaware and tier-gating be defeated.
    const { granted } = compose(tiers([]));
    expect(granted).toThrow(/SYSTEM_TENANT_ID/);
  });

  test("tierManaged is computed lazily, not at compose time", () => {
    // The late-bound holder pattern (run-dev-app.ts) wires the resolver after composing.
    let ready = false;
    const { granted } = compose((tenantId) => {
      if (!ready) throw new Error("tierResolver not wired yet");
      return tiers([PAT])(tenantId);
    });
    ready = true;
    expect(granted).not.toThrow();
  });

  test("preserves the tier resolver's trialGate", async () => {
    const trialGate = async (_tenantId: TenantId, _featureName: string) => true;
    const { composed } = compose(Object.assign(tierResolverGranting(), { trialGate }));
    expect(composed.trialGate).toBe(trialGate);
  });
});

describe("composeTierResolverWithGlobalToggles — non-toggleable + requires() interaction", () => {
  // Own registry, so these features cannot shift the exact arrays above.
  const registry = createRegistry([
    defineFeature(PAT, (r) => {
      r.toggleable({ default: false });
    }),
    // Always-on, non-toggleable.
    defineFeature("tenant", () => {}),
    // Tier-unaware, but depends on a tier-managed feature.
    defineFeature("pat-companion", (r) => {
      r.toggleable({ default: true });
      r.requires({ features: [PAT] });
    }),
  ]);
  const granted = (
    tierResolver: EffectiveFeaturesResolver,
    overrides: Record<string, boolean> = {},
  ) => compose(tierResolver, overrides, registry).granted();

  test("a non-toggleable feature stays granted when mergeAlwaysOn puts it in the union", () => {
    expect(granted(tiers(["tenant", PAT], ["tenant"]))).toContain("tenant");
  });

  test("a tier-unaware feature requiring a feature the tenant's tier lacks is excluded", () => {
    expect(granted(tiers([PAT]))).not.toContain("pat-companion");
  });

  test("a granted feature whose requires() dependency is globally disabled is excluded", () => {
    // Without re-running requires() over the tier grant, channel-email would stay up
    // after its `delivery` dependency is killed.
    const both = [PAT, "pat-companion"];
    const result = granted(tiers(both, both), { [PAT]: false });
    expect(result).not.toContain(PAT);
    expect(result).not.toContain("pat-companion");
  });

  test("a global override cannot disable a non-toggleable (always-on) feature", () => {
    // A stray override row (seed, ops SQL, removed r.toggleable()) must not disable it.
    expect(granted(tiers(["tenant"], ["tenant"]), { tenant: false })).toContain("tenant");
  });

  test("always-on surfaces even if a custom resolver omits it from the tenant's own set", () => {
    // Else it lands in tierManaged, the global cascade skips it: silent 403 on every handler.
    expect(granted(tiers(["tenant", PAT]))).toContain("tenant");
  });

  test("a granted name without a registry entry is dropped by the requires() fixpoint", () => {
    const names = ["tenant", "ghost-feature"];
    expect(granted(tiers(names, names))).not.toContain("ghost-feature");
  });
});
