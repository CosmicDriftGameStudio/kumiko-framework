import type { HookPhase, OwnedFn, PhasedHook } from "@cosmicdrift/kumiko-types/hooks";
import { qualify, type RegistryState } from "./registry-state.ts";
import type { FeatureDefinition } from "./types/index.ts";

// `phase === undefined` lets any phase pass, `effectiveFeatures === undefined` any owner.
export function filterByPhase<TFn>(
  list: readonly PhasedHook<TFn>[] | undefined,
  phase: HookPhase | undefined,
  effectiveFeatures?: ReadonlySet<string>,
): readonly TFn[] {
  const inPhase = (list ?? []).filter((entry) => phase === undefined || entry.phase === phase);
  return filterOwned(inPhase, effectiveFeatures);
}

export function filterOwned<TFn>(
  list: readonly OwnedFn<TFn>[] | undefined,
  effectiveFeatures?: ReadonlySet<string>,
): readonly TFn[] {
  return (list ?? [])
    .filter((entry) => ownerEnabled(entry.featureName, effectiveFeatures))
    .map((entry) => entry.fn);
}

// "*" is reserved for extension-provided plumbing hooks, which no feature toggle may switch off.
function ownerEnabled(
  owner: string | undefined,
  effectiveFeatures: ReadonlySet<string> | undefined,
): boolean {
  if (!effectiveFeatures) return true;
  if (owner === undefined || owner === "*") return true;
  return effectiveFeatures.has(owner);
}

export function populateHooks(state: RegistryState, feature: FeatureDefinition): void {
  // Lifecycle hooks are keyed by the handler they target: save/delete write, query read.
  const onWrite = (name: string) => qualify(feature.name, "write", name);
  const onQuery = (name: string) => qualify(feature.name, "query", name);
  mergeHookList(state.preSaveHooks, feature.hooks?.preSave, onWrite);
  mergeHookList(state.postSaveHooks, feature.hooks?.postSave, onWrite);
  mergeHookList(state.preDeleteHooks, feature.hooks?.preDelete, onWrite);
  mergeHookList(state.postDeleteHooks, feature.hooks?.postDelete, onWrite);
  mergeHookList(state.postQueryHooks, feature.hooks?.postQuery, onQuery);

  // Entity hooks are keyed by the unprefixed entity name.
  mergeHookList(state.entityPostSaveHooks, feature.entityHooks?.postSave);
  mergeHookList(state.entityPreDeleteHooks, feature.entityHooks?.preDelete);
  mergeHookList(state.entityPostDeleteHooks, feature.entityHooks?.postDelete);
  mergeHookList(state.entityPostQueryHooks, feature.entityHooks?.postQuery);
  mergeHookList(state.searchPayloadExtensions, feature.searchPayloadExtensions);
}

// The slot may be missing on hand-built definitions (fixtures, partial boots).
function mergeHookList<T>(
  map: Map<string, T[]>,
  source: Readonly<Record<string, readonly T[]>> | undefined,
  keyOf: (name: string) => string = (name) => name,
): void {
  for (const [name, fns] of Object.entries(source ?? {})) {
    map.getOrInsertComputed(keyOf(name), () => []).push(...fns);
  }
}
