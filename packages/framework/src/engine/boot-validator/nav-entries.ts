// Checks of nav entries: references, which options a node may combine, parent cycles.

import type { NavDefinition } from "@cosmicdrift/kumiko-types/nav";
import type { WorkspaceDefinition } from "@cosmicdrift/kumiko-types/workspace";
import type { FeatureDefinition } from "../types/index.ts";
import { bootRuleError } from "./boot-rule.ts";
import { NAV_RULES } from "./nav-rules.ts";
import { featurePlace } from "./place.ts";

type NavEntry = {
  readonly navDef: NavDefinition;
  readonly where: string;
};

// Cycle detection runs once globally afterwards (one DFS over the merged graph is
// cheaper than restarting it per feature).
export function validateNavs(
  feature: FeatureDefinition,
  allScreenQns: ReadonlySet<string>,
  allNavQns: ReadonlyMap<string, NavDefinition & { readonly featureName: string }>,
  allWorkspaceQns: ReadonlyMap<string, WorkspaceDefinition & { readonly featureName: string }>,
): void {
  for (const [navId, navDef] of Object.entries(feature.navs)) {
    const where = `${featurePlace(feature.name)} Nav entry "${navId}"`;
    const entry: NavEntry = { navDef, where };
    validateScreenAndParentRefs(entry, allScreenQns, allNavQns);
    validateNavWorkspaceRefs(entry, allWorkspaceQns);
    validateCollapsibleIsPureGroup(entry);
    validateHeadingIsPureGroup(entry);
    validateHomeHasScreen(entry);
    validateActions(entry, allScreenQns);
  }
}

function validateScreenAndParentRefs(
  { navDef, where }: NavEntry,
  allScreenQns: ReadonlySet<string>,
  allNavQns: ReadonlyMap<string, unknown>,
): void {
  if (navDef.screen !== undefined && !allScreenQns.has(navDef.screen)) {
    throw bootRuleError(NAV_RULES.screenUnregistered, {
      message:
        `${where} references screen "${navDef.screen}" ` +
        `which is not registered. Expected a qualified name of the form ` +
        `"<feature>:screen:<id>" pointing at an r.screen() declaration.`,
    });
  }
  if (navDef.parent !== undefined && !allNavQns.has(navDef.parent)) {
    throw bootRuleError(NAV_RULES.parentUnregistered, {
      message:
        `${where} references parent "${navDef.parent}" ` +
        `which is not a registered nav entry. Expected a qualified name of the form ` +
        `"<feature>:nav:<id>".`,
    });
  }
}

function validateNavWorkspaceRefs(
  { navDef, where }: NavEntry,
  allWorkspaceQns: ReadonlyMap<string, unknown>,
): void {
  for (const wsQn of navDef.workspaces ?? []) {
    if (!allWorkspaceQns.has(wsQn)) {
      throw bootRuleError(NAV_RULES.workspaceUnregistered, {
        message:
          `${where} self-assigns to workspace "${wsQn}" ` +
          `which is not registered. Expected a qualified name of the form ` +
          `"<feature>:workspace:<id>" pointing at an r.workspace() declaration.`,
      });
    }
  }
}

function hasOwnTarget(navDef: NavDefinition): boolean {
  return (
    navDef.screen !== undefined || navDef.target !== undefined || navDef.provider !== undefined
  );
}

function validateCollapsibleIsPureGroup({ navDef, where }: NavEntry): void {
  if (navDef.collapsedByDefault === true && navDef.collapsible !== true) {
    throw bootRuleError(NAV_RULES.collapsedByDefaultWithoutCollapsible, {
      message: `${where} sets collapsedByDefault without collapsible — add collapsible: true or remove collapsedByDefault.`,
    });
  }
  // skip: the remaining rules only constrain collapsible entries
  if (navDef.collapsible !== true) return;
  if (hasOwnTarget(navDef)) {
    throw bootRuleError(NAV_RULES.collapsibleNotPureGroup, {
      message: `${where} is collapsible but sets screen, target or provider — collapsible only applies to a pure group of child entries.`,
    });
  }
  if (navDef.parent !== undefined) {
    throw bootRuleError(NAV_RULES.collapsibleNotTopLevel, {
      message: `${where} is collapsible but sets parent "${navDef.parent}" — collapsible only applies to a top-level group. Remove collapsible or parent.`,
    });
  }
}

function validateHeadingIsPureGroup({ navDef, where }: NavEntry): void {
  // skip: only headings are restricted here
  if (navDef.display !== "heading") return;
  if (hasOwnTarget(navDef) || navDef.collapsible === true) {
    throw bootRuleError(NAV_RULES.headingNotPureGroup, {
      message: `${where} has display "heading" but sets screen, target, provider or collapsible — a heading is a pure group of child entries.`,
    });
  }
}

function validateHomeHasScreen({ navDef, where }: NavEntry): void {
  if (navDef.home === true && navDef.screen === undefined) {
    throw bootRuleError(NAV_RULES.homeNeedsScreen, {
      message: `${where} sets home: true without a screen — set screen or remove home.`,
    });
  }
}

// A TreeAction (createAction or an actions[] entry) navigates via `screen`
// XOR dispatches via `target` — same polymorphism as the node's own
// `screen`/`target`. Without this check an action with neither is a
// Hover-Icon that does nothing; one with both is ambiguous about which
// click-mode wins.
function validateActions({ navDef, where }: NavEntry, allScreenQns: ReadonlySet<string>): void {
  const { createAction, actions } = navDef;
  const declared = [
    ...(createAction === undefined ? [] : [{ path: "createAction", action: createAction }]),
    ...(actions ?? []).map((action, i) => ({ path: `actions[${i}]`, action })),
  ];
  for (const { path: actionPath, action } of declared) {
    // Loose on purpose: this is the runtime guard for untyped input.
    const { screen, target }: { readonly screen?: string; readonly target?: unknown } = action;
    const hasScreen = screen !== undefined;
    const hasTarget = target !== undefined;
    if (hasScreen === hasTarget) {
      throw bootRuleError(NAV_RULES.createActionTargetCount, {
        message: `${where} ${actionPath} must set exactly one of "screen"/"target" (${hasScreen ? "both are set" : "neither is set"}).`,
      });
    }
    if (screen !== undefined && !allScreenQns.has(screen)) {
      throw bootRuleError(NAV_RULES.createActionScreenUnregistered, {
        message: `${where} ${actionPath} references screen "${screen}" which is not registered. Expected a qualified name of the form "<feature>:screen:<id>" pointing at an r.screen() declaration.`,
      });
    }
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
