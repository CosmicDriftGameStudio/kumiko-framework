// Qualified-name collection, access warnings across the merged nav graph, and the known
// roles that ownership validation checks against.

import type { AccessRule } from "@cosmicdrift/kumiko-types/handlers";
import { isAnySignedInGranted, isOpenToAllGranted } from "@cosmicdrift/kumiko-types/handlers";
import type { NavDefinition } from "@cosmicdrift/kumiko-types/nav";
import { qualifyEntityName } from "../qualified-name.ts";
import type { FeatureDefinition } from "../types/index.ts";
import type { BootWarningSink } from "./boot-warning.ts";

type NavsByQn = ReadonlyMap<string, NavDefinition & { readonly featureName: string }>;

export function collectWriteHandlerQns(features: readonly FeatureDefinition[]): Set<string> {
  return new Set(
    features.flatMap((f) =>
      Object.keys(f.writeHandlers).map((name) => qualifyEntityName(f.name, "write", name)),
    ),
  );
}

export function collectNavQns(
  features: readonly FeatureDefinition[],
): Map<string, NavDefinition & { readonly featureName: string }> {
  return new Map(
    features.flatMap((f) =>
      Object.entries(f.navs).map(([navId, navDef]) => [
        qualifyEntityName(f.name, "nav", navId),
        { ...navDef, featureName: f.name },
      ]),
    ),
  );
}

// undefined, granted openToAll or anySignedIn means visible to everyone (no role-set to compare); malformed/denied openToAll returns `[]`, same as an explicit `roles: []`.
function navViewerRoles(access: AccessRule | undefined): readonly string[] | undefined {
  if (access === undefined) return undefined;
  if ("openToAll" in access) return isOpenToAllGranted(access) ? undefined : [];
  if (isAnySignedInGranted(access)) return undefined;
  return access.roles;
}

// Warn (never throw — this is a real UX bug, not a broken ref)
// when a nav leaf's role gate is disjoint from its parent section's — no
// user who can see the section could ever see this child, so the section
// renders with zero visible children for every user who reaches it.
// Only fires when BOTH sides declare an explicit, non-empty role list:
// an unset/openToAll side is visible to everyone, so it can't invert.
export function warnOnNavAccessInversion(warn: BootWarningSink, allNavQns: NavsByQn): void {
  for (const [qn, navDef] of allNavQns) {
    if (navDef.parent === undefined) continue;
    const parentDef = allNavQns.get(navDef.parent);
    if (parentDef === undefined) continue; // dangling parent ref — validateNavs already throws for this
    const inversion = disjointRoles(parentDef.access, navDef.access);
    if (inversion === undefined) continue;
    const { parentRoles, leafRoles } = inversion;
    warn({
      kind: "nav/access-inversion",
      feature: navDef.featureName,
      message:
        `Nav entry "${qn}" requires roles [${leafRoles.join(", ")}] but its parent ` +
        `"${navDef.parent}" only allows [${parentRoles.join(", ")}] — no user who can see the ` +
        `parent section could ever see this entry. If this is intentional, ignore this warning; ` +
        `otherwise align the role sets.`,
    });
  }
}

function disjointRoles(
  parentAccess: AccessRule | undefined,
  leafAccess: AccessRule | undefined,
): { parentRoles: readonly string[]; leafRoles: readonly string[] } | undefined {
  const parentRoles = navViewerRoles(parentAccess);
  const leafRoles = navViewerRoles(leafAccess);
  if (parentRoles === undefined || leafRoles === undefined) return undefined;
  if (leafRoles.length === 0) return undefined; // leaf visible to nobody (empty roles or invalid openToAll) — not an inversion
  if (parentRoles.length === 0) return undefined; // parent already visible to nobody — a different problem
  if (leafRoles.some((role) => parentRoles.includes(role))) return undefined;
  return { parentRoles, leafRoles };
}

// Warn (never throw — a screen deliberately left out of the app's
// sidebar is legitimate) when a declared nav's screen isn't reachable from
// any allowlisted nav entry. Checking "nav QN not in allowlist" directly
// warned 28x on the real offlot-app schema (58 navs, 30 allowed) — most of
// them app-shell leaves that intentionally re-target a screen another,
// allowlisted nav already reaches. Reachability warns only for a screen no
// allowlisted nav points at, which is the actual "unreachable via sidebar"
// bug (offlot's VIN screen in pilot).
// "workspaces": no explicit navAllowlist, the allowlist was derived from workspace assignments.
export type NavAllowlistSource = "explicit" | "workspaces";

const UNREACHABLE_REMEDY: Record<NavAllowlistSource, string> = {
  workspaces: "add it to a workspace's `nav` array or set `workspaces` on the nav",
  explicit: "add it to the allowlist",
};

export function warnOnUnreachableNavScreens(
  warn: BootWarningSink,
  allNavQns: NavsByQn,
  allowedNavQns: ReadonlySet<string>,
  navAllowlistExempt: ReadonlySet<string> = new Set(),
  allowlistSource: NavAllowlistSource = "explicit",
): string | undefined {
  const reachableScreenQns = new Set(
    [...allNavQns].filter(([qn]) => allowedNavQns.has(qn)).map(([, navDef]) => navDef.screen),
  );
  const remedy = UNREACHABLE_REMEDY[allowlistSource];
  const unreachableQns: string[] = [];

  for (const [qn, navDef] of allNavQns) {
    if (allowedNavQns.has(qn) || navAllowlistExempt.has(qn)) continue;
    // validateNavs already guarantees a registered, qualified screen QN
    const screenQn = navDef.screen;
    if (screenQn === undefined || reachableScreenQns.has(screenQn)) continue;
    unreachableQns.push(qn);
    warn({
      kind: "nav/screen-unreachable",
      feature: navDef.featureName,
      message:
        `Nav entry "${qn}" declared by feature "${navDef.featureName}" points at ` +
        `screen "${screenQn}", which no allowlisted nav entry reaches — it is unreachable via ` +
        `the sidebar. If this is intentional (e.g. reachable through a generated hub), add ` +
        `"${qn}" to navAllowlistExempt; otherwise ${remedy}.`,
    });
  }

  if (unreachableQns.length === 0) return undefined;
  const subject = unreachableQns.length === 1 ? "nav entry is" : "nav entries are";
  return (
    `${unreachableQns.length} ${subject} not reachable from the sidebar: ${unreachableQns.join(", ")}. ` +
    `To show one, ${remedy}; if hidden on purpose, add it to navAllowlistExempt.`
  );
}

// Roles we recognise at boot time. The framework has no explicit
// role-registry (r.defineRoles is a type helper only), so we synthesise
// one from every handler-access rule plus the "all"/"system" built-ins.
export function collectKnownRoles(features: readonly FeatureDefinition[]): Set<string> {
  const handlers = features.flatMap((f) => [
    ...Object.values(f.writeHandlers),
    ...Object.values(f.queryHandlers),
    ...Object.values(f.streamHandlers),
  ]);
  const declaredRoles = handlers.flatMap((def) =>
    def.access && "roles" in def.access ? def.access.roles : [],
  );
  return new Set(["all", "system", ...declaredRoles]);
}
