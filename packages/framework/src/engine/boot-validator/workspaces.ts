// Workspace validation.

import type { NavDefinition } from "@cosmicdrift/kumiko-types/nav";
import type { WorkspaceDefinition } from "@cosmicdrift/kumiko-types/workspace";
import { SETTINGS_HUB_AUDIENCE_NAV_QNS } from "../build-config-feature-schema.ts";
import { qualifyEntityName } from "../qualified-name.ts";
import type { FeatureDefinition } from "../types/index.ts";
import { bootRuleError } from "./boot-rule.ts";
import { NAV_RULES } from "./nav-rules.ts";

// --- Workspace validation ---
//
// Per-app workspace registry, built once up front. Carries `featureName`
// alongside the definition so error messages can point at the offending
// feature without a parallel reverse index.

export function collectWorkspaceQns(
  features: readonly FeatureDefinition[],
): Map<string, WorkspaceDefinition & { readonly featureName: string }> {
  const entries = features.flatMap((f) =>
    Object.entries(f.workspaces).map(([wsId, wsDef]) => {
      const qualified = qualifyEntityName(f.name, "workspace", wsId);
      return [qualified, { ...wsDef, featureName: f.name }] as const;
    }),
  );
  return new Map(entries);
}

export function validateWorkspaces(
  feature: FeatureDefinition,
  allNavQns: ReadonlyMap<string, NavDefinition & { readonly featureName: string }>,
): void {
  for (const [wsId, wsDef] of Object.entries(feature.workspaces)) {
    for (const navQn of wsDef.nav ?? []) {
      // Settings-Hub audience navs are generated post-boot (buildAppSchema), never via r.nav() — exempt so an inline-placement reference doesn't trip the boot validator.
      if (SETTINGS_HUB_AUDIENCE_NAV_QN_SET.has(navQn) || allNavQns.has(navQn)) continue;
      throw bootRuleError(NAV_RULES.workspaceNavUnregistered, {
        message:
          `[Feature ${feature.name}] Workspace "${wsId}" references nav "${navQn}" ` +
          `which is not registered. Expected a qualified name of the form ` +
          `"<feature>:nav:<id>" pointing at an r.nav() declaration.`,
      });
    }
  }
}

const SETTINGS_HUB_AUDIENCE_NAV_QN_SET: ReadonlySet<string> = new Set(
  SETTINGS_HUB_AUDIENCE_NAV_QNS,
);

// Apps that assign navs to workspaces via `r.workspace({ nav })`
// or `r.nav({ workspaces })` never pass an explicit navAllowlist — without
// this, warnOnUnreachableNavScreens never runs for them. Both
// `WorkspaceDefinition.nav` and `NavDefinition.workspaces` already hold
// fully-qualified QNs (validateWorkspaces/validateNavs compare them
// directly against allNavQns/allWorkspaceQns), so no re-qualification is
// needed here.
export function deriveNavAllowlistFromWorkspaces(
  allNavQns: ReadonlyMap<string, NavDefinition & { readonly featureName: string }>,
  allWorkspaceQns: ReadonlyMap<string, WorkspaceDefinition & { readonly featureName: string }>,
): ReadonlySet<string> {
  const workspaces = [...allWorkspaceQns.values()];
  const collectedAreas = new Set(workspaces.map((ws) => ws.collectAdminArea));
  const isPlacedInAWorkspace = (nav: NavDefinition): boolean =>
    (nav.workspaces?.length ?? 0) > 0 ||
    (nav.adminArea !== undefined && collectedAreas.has(nav.adminArea));
  const listed = workspaces.flatMap((ws) => ws.nav ?? []);
  const placed = [...allNavQns].filter(([, nav]) => isPlacedInAWorkspace(nav)).map(([qn]) => qn);
  return new Set([...listed, ...placed]);
}

// App-provided navAllowlist always wins (app knowledge beats derivation).
// Falling back to derivation only when the app has workspaces at all avoids
// flagging every nav as unreachable in a workspace-free app.
export function resolveNavAllowlist(
  explicitAllowlist: ReadonlySet<string> | undefined,
  allNavQns: ReadonlyMap<string, NavDefinition & { readonly featureName: string }>,
  allWorkspaceQns: ReadonlyMap<string, WorkspaceDefinition & { readonly featureName: string }>,
): ReadonlySet<string> | undefined {
  if (explicitAllowlist !== undefined) return explicitAllowlist;
  if (allWorkspaceQns.size === 0) return undefined;
  return deriveNavAllowlistFromWorkspaces(allNavQns, allWorkspaceQns);
}

// Single-default rule across the entire app. Mirrors how createApp validates
// roles up front — a second `default: true` is a configuration error, not a
// runtime fallback. Apps without any default fall back to "first workspace
// the user has access to" at render time (handled by shellWorkspaces).
export function validateDefaultWorkspaceUniqueness(
  allWorkspaceQns: ReadonlyMap<string, WorkspaceDefinition & { readonly featureName: string }>,
): void {
  const defaults = [...allWorkspaceQns].filter(([, ws]) => ws.default === true).map(([qn]) => qn);
  if (defaults.length > 1) {
    throw bootRuleError(NAV_RULES.multipleDefaultWorkspaces, {
      message:
        `[Kumiko Workspaces] Multiple workspaces declare default: true — ` +
        `${defaults.join(", ")}. At most one workspace per app may be the default.`,
    });
  }
}
