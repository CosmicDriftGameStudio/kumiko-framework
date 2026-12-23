import type { ProjectionDefinition } from "@cosmicdrift/kumiko-types/projection";
import { ENTITY_LIFECYCLE_VERBS } from "./registry-event-upcasters.ts";
import { allHandlerQns, projectionSourcesOf, type RegistryState } from "./registry-state.ts";
import type { FeatureDefinition } from "./types/index.ts";

// Every check here catches a name that points at nothing and would otherwise stay silent.

export function validateExtensionSelectors(state: RegistryState): void {
  // A typo'd extension or dropped key must fail the boot, not silently un-gate readiness.
  for (const [extensionName, qualifiedKey] of state.extensionSelectorMap) {
    if (!state.extensionMap.has(extensionName)) {
      throw new Error(
        `extensionSelector("${extensionName}") declared but no feature ` +
          `registers that extension via extendsRegistrar.`,
      );
    }
    if (!state.configKeyMap.has(qualifiedKey)) {
      throw new Error(
        `extensionSelector("${extensionName}") points at unknown config key ` +
          `"${qualifiedKey}" — no mounted feature declares it.`,
      );
    }
  }
}

export function validateRelationTargetsExist(state: RegistryState): void {
  for (const [entityName, rels] of state.relationMap) {
    for (const [relName, rel] of Object.entries(rels)) {
      if (!state.entityMap.has(rel.target)) {
        throw new Error(
          `Relation "${entityName}.${relName}" targets entity "${rel.target}" which does not exist`,
        );
      }
    }
  }
}

export function validateRequiredFeatures(
  state: RegistryState,
  features: readonly FeatureDefinition[],
): void {
  for (const feature of features) {
    for (const required of feature.requires ?? []) {
      if (!state.featureMap.has(required)) {
        throw new Error(
          `Feature "${feature.name}" requires feature "${required}" which is not registered`,
        );
      }
    }
  }
}

export function validateLifecycleHookTargets(state: RegistryState): void {
  const allHandlers = allHandlerQns(state);
  const lifecycleHookMaps = [
    { map: state.preSaveHooks, phase: "preSave" },
    { map: state.postSaveHooks, phase: "postSave" },
    { map: state.preDeleteHooks, phase: "preDelete" },
    { map: state.postDeleteHooks, phase: "postDelete" },
    { map: state.postQueryHooks, phase: "postQuery" },
  ] as const;

  for (const { map, phase } of lifecycleHookMaps) {
    for (const hookTarget of map.keys()) {
      if (!allHandlers.has(hookTarget)) {
        throw new Error(
          `${phase} hook targets "${hookTarget}" but no handler with that name exists. ` +
            `Check for typos — the hook will never fire.`,
        );
      }
    }
  }
}

export function validateEntityHookTargets(
  state: RegistryState,
  features: readonly FeatureDefinition[],
): void {
  const allEntities = new Set(features.flatMap((feature) => Object.keys(feature.entities ?? {})));
  const entityHookMaps = [
    { map: state.entityPostSaveHooks, phase: "postSave (entityHook)", kind: "hook" },
    { map: state.entityPreDeleteHooks, phase: "preDelete (entityHook)", kind: "hook" },
    { map: state.entityPostDeleteHooks, phase: "postDelete (entityHook)", kind: "hook" },
    { map: state.entityPostQueryHooks, phase: "postQuery (entityHook)", kind: "hook" },
    { map: state.searchPayloadExtensions, phase: "searchPayloadExtension", kind: "extension" },
  ] as const;
  for (const { map, phase, kind } of entityHookMaps) {
    for (const entityName of map.keys()) {
      if (!allEntities.has(entityName)) {
        throw new Error(
          `${phase} ${kind} targets entity "${entityName}" but no entity with that name exists. ` +
            `Check for typos — the ${kind} will never fire.`,
        );
      }
    }
  }
}

export function validateLiveEntities(state: RegistryState): void {
  for (const [handlerQn, handler] of state.queryHandlerMap) {
    for (const entityName of handler.liveEntities ?? []) {
      if (state.entityMap.has(entityName)) continue;
      throw new Error(
        `Query handler "${handlerQn}" declares liveEntities "${entityName}" but no entity with that name is registered`,
      );
    }
  }
}

export function validateExtensionUsageTargets(state: RegistryState): void {
  for (const usage of state.extensionUsages) {
    if (!state.extensionMap.has(usage.extensionName)) {
      throw new Error(
        `Extension usage "${usage.extensionName}" on entity "${usage.entityName}" references an extension that does not exist`,
      );
    }
  }
}

// A typo in a source ("unti") or apply key ("unit.creatd") would be stored and never fire.
// A source is either a registered entity, or an events-only stream without CRUD lifecycle
// (delivery attempts, job runs), which needs at least one r.defineEvent apply key.
export function validateProjectionApplyKeys(state: RegistryState): void {
  for (const definition of state.projectionMap.values()) {
    const isEventsOnlySource = !projectionSourcesOf(definition).every((src) =>
      state.entityMap.has(src),
    );
    const validEventTypes = collectValidEventTypes(state, definition);

    if (isEventsOnlySource) assertHasDomainEventApplyKey(state, definition);
    assertApplyKeysAreValidEventTypes(definition, validEventTypes);
  }
}

function collectValidEventTypes(
  state: RegistryState,
  definition: ProjectionDefinition,
): ReadonlySet<string> {
  // extraSources (r.extendEntityProjection) sit in the rebuild filter. One of them may be a
  // stream the executor writes under a name that is no registered entity (document-extract).
  const extensionSources = definition.extraSources ?? [];
  const autoVerbEvents = [...projectionSourcesOf(definition), ...extensionSources]
    .filter((src) => state.entityMap.has(src) || extensionSources.includes(src))
    .flatMap((src) =>
      [...ENTITY_LIFECYCLE_VERBS, ...Object.keys(state.entityMap.get(src)?.verbs ?? {})].map(
        (verb) => `${src}.${verb}`,
      ),
    );
  // Any projection may observe domain events: the runtime matches them by event type.
  return new Set([...autoVerbEvents, ...state.eventMap.keys()]);
}

function assertHasDomainEventApplyKey(
  state: RegistryState,
  definition: ProjectionDefinition,
): void {
  const hasAnyDomainEvent = Object.keys(definition.apply).some((k) => state.eventMap.has(k));
  // skip: an apply key names a domain event
  if (hasAnyDomainEvent) return;
  const unregistered = projectionSourcesOf(definition).filter((src) => !state.entityMap.has(src));
  throw new Error(
    `Projection "${definition.name}" declares source(s) [${unregistered.join(", ")}] that are not registered entities, ` +
      `and has no domain-event apply-keys. This is either a typo or a missing r.defineEvent registration. ` +
      `Events-only projections need at least one apply-key from r.defineEvent; ` +
      `CRUD-style projections need r.entity({ name: "${unregistered[0]}", ... }).`,
  );
}

function assertApplyKeysAreValidEventTypes(
  definition: ProjectionDefinition,
  validEventTypes: ReadonlySet<string>,
): void {
  for (const applyKey of Object.keys(definition.apply)) {
    if (!validEventTypes.has(applyKey)) {
      throw new Error(
        `Projection "${definition.name}" has an apply handler for "${applyKey}" but no such event ` +
          `type exists for its source(s) [${projectionSourcesOf(definition).join(", ")}]. ` +
          `Valid types: ${[...validEventTypes].join(", ")}. ` +
          `Check for a typo — auto-verbs follow "<entity>.<verb>"; ` +
          `domain events follow "<feature>:event:<short-name>" (see r.defineEvent).`,
      );
    }
  }
}
