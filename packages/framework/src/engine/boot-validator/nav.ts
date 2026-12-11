// Nav validation + collectKnownRoles (role synthesis for ownership
// validation in index.ts — thematically adjacent to ownership.ts, kept
// here since this is a structural move, not a semantic reorg).

import type { AccessRule } from "@cosmicdrift/kumiko-types/handlers";
import { isAnySignedInGranted, isOpenToAllGranted } from "@cosmicdrift/kumiko-types/handlers";
import type { NavDefinition } from "@cosmicdrift/kumiko-types/nav";
import type { WorkspaceDefinition } from "@cosmicdrift/kumiko-types/workspace";
import { qualifyEntityName } from "../qualified-name.ts";
import type { FeatureDefinition } from "../types/index.ts";
import { bootRuleError } from "./boot-rule.ts";
import type { BootWarningSink } from "./boot-warning.ts";
import { NAV_RULES } from "./nav-rules.ts";

export function collectWriteHandlerQns(features: readonly FeatureDefinition[]): Set<string> {
  const set = new Set<string>();
  for (const f of features) {
    for (const handlerName of Object.keys(f.writeHandlers)) {
      set.add(qualifyEntityName(f.name, "write", handlerName));
    }
  }
  return set;
}

export function collectNavQns(
  features: readonly FeatureDefinition[],
): Map<string, NavDefinition & { readonly featureName: string }> {
  const map = new Map<string, NavDefinition & { readonly featureName: string }>();
  for (const f of features) {
    for (const [navId, navDef] of Object.entries(f.navs)) {
      const qualified = qualifyEntityName(f.name, "nav", navId);
      map.set(qualified, { ...navDef, featureName: f.name });
    }
  }
  return map;
}

// Per-feature ref validation: screen + parent refs point at real QNs. Cycle
// detection runs once globally afterwards (it's cheaper to do a single DFS
// over the merged graph than restart it per feature).
export function validateNavs(
  feature: FeatureDefinition,
  allScreenQns: ReadonlySet<string>,
  allNavQns: ReadonlyMap<string, NavDefinition & { readonly featureName: string }>,
  allWorkspaceQns: ReadonlyMap<string, WorkspaceDefinition & { readonly featureName: string }>,
): void {
  for (const [navId, navDef] of Object.entries(feature.navs)) {
    if (navDef.screen !== undefined && !allScreenQns.has(navDef.screen)) {
      throw bootRuleError(NAV_RULES.screenUnregistered, {
        message:
          `[Feature ${feature.name}] Nav entry "${navId}" references screen "${navDef.screen}" ` +
          `which is not registered. Expected a qualified name of the form ` +
          `"<feature>:screen:<id>" pointing at an r.screen() declaration.`,
      });
    }
    if (navDef.parent !== undefined && !allNavQns.has(navDef.parent)) {
      throw bootRuleError(NAV_RULES.parentUnregistered, {
        message:
          `[Feature ${feature.name}] Nav entry "${navId}" references parent "${navDef.parent}" ` +
          `which is not a registered nav entry. Expected a qualified name of the form ` +
          `"<feature>:nav:<id>".`,
      });
    }
    validateNavWorkspaceRefs(feature.name, navId, navDef, allWorkspaceQns);
    validateCollapsibleIsPureGroup(feature.name, navId, navDef);
    validateHeadingIsPureGroup(feature.name, navId, navDef);
    if (navDef.home === true && navDef.screen === undefined) {
      throw bootRuleError(NAV_RULES.homeNeedsScreen, {
        message: `[Feature ${feature.name}] Nav entry "${navId}" sets home: true without a screen — set screen or remove home.`,
      });
    }
    if (navDef.createAction !== undefined) {
      validateTreeAction(feature.name, navId, "createAction", navDef.createAction, allScreenQns);
    }
    for (const [i, action] of (navDef.actions ?? []).entries()) {
      validateTreeAction(feature.name, navId, `actions[${i}]`, action, allScreenQns);
    }
  }
}

function validateNavWorkspaceRefs(
  featureName: string,
  navId: string,
  navDef: NavDefinition,
  allWorkspaceQns: ReadonlyMap<string, unknown>,
): void {
  for (const wsQn of navDef.workspaces ?? []) {
    if (!allWorkspaceQns.has(wsQn)) {
      throw bootRuleError(NAV_RULES.workspaceUnregistered, {
        message:
          `[Feature ${featureName}] Nav entry "${navId}" self-assigns to workspace "${wsQn}" ` +
          `which is not registered. Expected a qualified name of the form ` +
          `"<feature>:workspace:<id>" pointing at an r.workspace() declaration.`,
      });
    }
  }
}

function validateCollapsibleIsPureGroup(
  featureName: string,
  navId: string,
  navDef: NavDefinition,
): void {
  const hasOwnTarget =
    navDef.screen !== undefined || navDef.target !== undefined || navDef.provider !== undefined;
  if (navDef.collapsedByDefault === true && navDef.collapsible !== true) {
    throw bootRuleError(NAV_RULES.collapsedByDefaultWithoutCollapsible, {
      message: `[Feature ${featureName}] Nav entry "${navId}" sets collapsedByDefault without collapsible — add collapsible: true or remove collapsedByDefault.`,
    });
  }
  if (navDef.collapsible === true && hasOwnTarget) {
    throw bootRuleError(NAV_RULES.collapsibleNotPureGroup, {
      message: `[Feature ${featureName}] Nav entry "${navId}" is collapsible but sets screen, target or provider — collapsible only applies to a pure group of child entries.`,
    });
  }
  if (navDef.collapsible === true && navDef.parent !== undefined) {
    throw bootRuleError(NAV_RULES.collapsibleNotTopLevel, {
      message: `[Feature ${featureName}] Nav entry "${navId}" is collapsible but sets parent "${navDef.parent}" — collapsible only applies to a top-level group. Remove collapsible or parent.`,
    });
  }
}

function validateHeadingIsPureGroup(
  featureName: string,
  navId: string,
  navDef: NavDefinition,
): void {
  if (navDef.display !== "heading") return;
  const hasOwnTarget =
    navDef.screen !== undefined || navDef.target !== undefined || navDef.provider !== undefined;
  if (hasOwnTarget || navDef.collapsible === true) {
    throw bootRuleError(NAV_RULES.headingNotPureGroup, {
      message: `[Feature ${featureName}] Nav entry "${navId}" has display "heading" but sets screen, target, provider or collapsible — a heading is a pure group of child entries.`,
    });
  }
}

// A TreeAction (createAction or an actions[] entry) navigates via `screen`
// XOR dispatches via `target` — same polymorphism as the node's own
// `screen`/`target`. Without this check an action with neither is a
// Hover-Icon that does nothing; one with both is ambiguous about which
// click-mode wins.
function validateTreeAction(
  featureName: string,
  navId: string,
  actionPath: string,
  action: { readonly screen?: string; readonly target?: unknown },
  // Loose on purpose: this is the runtime guard for untyped input.
  allScreenQns: ReadonlySet<string>,
): void {
  const { screen, target } = action;
  const hasScreen = screen !== undefined;
  const hasTarget = target !== undefined;
  if (hasScreen === hasTarget) {
    throw bootRuleError(NAV_RULES.createActionTargetCount, {
      message:
        `[Feature ${featureName}] Nav entry "${navId}" ${actionPath} must set exactly one of ` +
        `"screen"/"target" (${hasScreen ? "both are set" : "neither is set"}).`,
    });
  }
  if (screen !== undefined && !allScreenQns.has(screen)) {
    throw bootRuleError(NAV_RULES.createActionScreenUnregistered, {
      message:
        `[Feature ${featureName}] Nav entry "${navId}" ${actionPath} references screen ` +
        `"${screen}" which is not registered. Expected a qualified name of the form ` +
        `"<feature>:screen:<id>" pointing at an r.screen() declaration.`,
    });
  }
}

// Walks parent-refs across ALL nav entries (cross-feature). A cycle here
// would crash client-side tree assembly — easier to fail loud at boot than
// to debug a React "Maximum update depth exceeded" stack trace.
export function validateNavCycles(
  allNavQns: ReadonlyMap<string, NavDefinition & { readonly featureName: string }>,
): void {
  const visited = new Set<string>();
  const stack = new Set<string>();

  function visit(qualified: string, path: string[]): void {
    if (stack.has(qualified)) {
      throw bootRuleError(NAV_RULES.parentCycle, {
        message: `[Kumiko Nav] Nav entry parent cycle detected: ${[...path, qualified].join(" → ")}. Change or remove the parent of one entry in the cycle.`,
      });
    }
    // skip: already visited — cycle-detection only needs to traverse each
    // node once, and the `stack` check above catches any actual cycles
    // reached via a different path.
    if (visited.has(qualified)) return;
    visited.add(qualified);
    stack.add(qualified);
    const navDef = allNavQns.get(qualified);
    if (navDef?.parent) {
      visit(navDef.parent, [...path, qualified]);
    }
    stack.delete(qualified);
  }

  for (const qualified of allNavQns.keys()) {
    visit(qualified, []);
  }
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
export function warnOnNavAccessInversion(
  warn: BootWarningSink,
  allNavQns: ReadonlyMap<string, NavDefinition & { readonly featureName: string }>,
): void {
  for (const [qn, navDef] of allNavQns) {
    if (navDef.parent === undefined) continue;
    const parentDef = allNavQns.get(navDef.parent);
    if (parentDef === undefined) continue; // dangling parent ref — validateNavs already throws for this
    const parentRoles = navViewerRoles(parentDef.access);
    const leafRoles = navViewerRoles(navDef.access);
    if (parentRoles === undefined || leafRoles === undefined) continue;
    if (leafRoles.length === 0) continue; // leaf visible to nobody (empty roles or invalid openToAll) — not an inversion
    if (parentRoles.length === 0) continue; // parent already visible to nobody — a different problem
    if (leafRoles.some((role) => parentRoles.includes(role))) continue;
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

export function warnOnUnreachableNavScreens(
  warn: BootWarningSink,
  allNavQns: ReadonlyMap<string, NavDefinition & { readonly featureName: string }>,
  allowedNavQns: ReadonlySet<string>,
  navAllowlistExempt: ReadonlySet<string> = new Set(),
  allowlistSource: NavAllowlistSource = "explicit",
): void {
  const reachableScreenQns = new Set<string>();
  for (const [qn, navDef] of allNavQns) {
    if (!allowedNavQns.has(qn) || navDef.screen === undefined) continue;
    reachableScreenQns.add(navDef.screen);
  }

  for (const [qn, navDef] of allNavQns) {
    if (allowedNavQns.has(qn) || navDef.screen === undefined || navAllowlistExempt.has(qn)) {
      continue;
    }
    // validateNavs already guarantees a registered, qualified screen QN
    const screenQn = navDef.screen;
    if (reachableScreenQns.has(screenQn)) continue;
    const remedy =
      allowlistSource === "workspaces"
        ? "add it to a workspace's `nav` array or set `workspaces` on the nav"
        : "add it to the allowlist";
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
}

// Roles we recognise at boot time. The framework has no explicit
// role-registry (r.defineRoles is a type helper only), so we synthesise
// one from every handler-access rule plus the "all"/"system" built-ins.
export function collectKnownRoles(features: readonly FeatureDefinition[]): Set<string> {
  const roles = new Set<string>(["all", "system"]);
  for (const f of features) {
    for (const def of Object.values(f.writeHandlers)) {
      if (def.access && "roles" in def.access) {
        for (const r of def.access.roles) roles.add(r);
      }
    }
    for (const def of Object.values(f.queryHandlers)) {
      if (def.access && "roles" in def.access) {
        for (const r of def.access.roles) roles.add(r);
      }
    }
    for (const def of Object.values(f.streamHandlers)) {
      if (def.access && "roles" in def.access) {
        for (const r of def.access.roles) roles.add(r);
      }
    }
  }
  return roles;
}
