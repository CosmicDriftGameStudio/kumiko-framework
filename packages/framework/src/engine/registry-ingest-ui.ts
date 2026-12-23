import { toKebab } from "./qualified-name.ts";
import { qualify, type RegistryState } from "./registry-state.ts";
import type { FeatureDefinition } from "./types/index.ts";

const NAV_ORDER_UNSET = Number.MAX_SAFE_INTEGER;

// Prefixed `<feature>:` (i18next namespace). If a feature spells one key both bare and
// qualified, the later declaration wins. Handler QNs use the kebab scope, so a camelCase
// feature's full QN key (`my-feature:write:x:title`) must count as qualified too.
export function populateTranslations(state: RegistryState, feature: FeatureDefinition): void {
  const prefixes = [`${feature.name}:`, `${toKebab(feature.name)}:`];
  for (const [key, value] of Object.entries(feature.translations ?? {})) {
    const isQualified = prefixes.some((prefix) => key.startsWith(prefix));
    state.mergedTranslations[isQualified ? key : `${feature.name}:${key}`] = value;
  }
}

export function populateScreensNavWorkspaces(
  state: RegistryState,
  feature: FeatureDefinition,
): void {
  populateScreens(state, feature);
  populateNavs(state, feature);
  populateWorkspaces(state, feature);
  if (feature.treeActions !== undefined) {
    state.treeActionsMap.set(feature.name, feature.treeActions);
  }
}

// The stored copy carries the qualified name as `id`; `feature.screens` keeps the short one.
function populateScreens(state: RegistryState, feature: FeatureDefinition): void {
  for (const [screenId, screenDef] of Object.entries(feature.screens ?? {})) {
    const qualified = qualify(feature.name, "screen", screenId);
    const stored = { ...screenDef, id: qualified };
    state.screenMap.set(qualified, stored);
    state.screenFeatureMap.set(qualified, feature.name);
    if (stored.type === "entityList" || stored.type === "entityEdit") {
      state.screensByEntity.getOrInsertComputed(stored.entity, () => []).push(stored);
    }
  }
}

// `parent` is already a qualified name, so the parent index needs no resolution.
function populateNavs(state: RegistryState, feature: FeatureDefinition): void {
  for (const [navId, navDef] of Object.entries(feature.navs ?? {})) {
    const qualified = qualify(feature.name, "nav", navId);
    const stored = { ...navDef, id: qualified };
    state.navMap.set(qualified, stored);
    state.navFeatureMap.set(qualified, feature.name);
    if (stored.parent === undefined) {
      state.topLevelNavs.push(stored);
    } else {
      state.navsByParent.getOrInsertComputed(stored.parent, () => []).push(stored);
    }
  }
}

// Members start with the explicit nav refs; finalizeWorkspaceNavMembership adds the rest.
function populateWorkspaces(state: RegistryState, feature: FeatureDefinition): void {
  for (const [wsId, wsDef] of Object.entries(feature.workspaces ?? {})) {
    const qualified = qualify(feature.name, "workspace", wsId);
    const stored = { ...wsDef, id: qualified };
    state.workspaceMap.set(qualified, stored);
    state.workspaceFeatureMap.set(qualified, feature.name);
    state.navsByWorkspace.set(qualified, [...(stored.nav ?? [])]);
    // validateBoot reports a second default.
    if (stored.default === true) state.defaultWorkspace ??= stored;
  }
}

// Runs after all features are ingested: a nav may join a workspace of a later feature.
export function finalizeWorkspaceNavMembership(state: RegistryState): void {
  addSelfAssignedNavs(state);
  addAdminAreaNavs(state);
}

// Unknown workspace ids are left to the boot-validator.
function addSelfAssignedNavs(state: RegistryState): void {
  for (const [navQn, navDef] of state.navMap) {
    for (const wsQn of navDef.workspaces ?? []) {
      const members = state.navsByWorkspace.get(wsQn);
      if (members !== undefined) addMember(members, navQn);
    }
  }
}

function addAdminAreaNavs(state: RegistryState): void {
  for (const [wsQn, wsDef] of state.workspaceMap) {
    const area = wsDef.collectAdminArea;
    if (area === undefined) continue;
    const members = state.navsByWorkspace.get(wsQn);
    if (members === undefined) continue;
    const collected = [...state.navMap]
      .filter(([, navDef]) => navDef.adminArea === area)
      .sort(([, a], [, b]) => (a.order ?? NAV_ORDER_UNSET) - (b.order ?? NAV_ORDER_UNSET));
    for (const [navQn] of collected) addMember(members, navQn);
  }
}

function addMember(members: string[], navQn: string): void {
  if (!members.includes(navQn)) members.push(navQn);
}
