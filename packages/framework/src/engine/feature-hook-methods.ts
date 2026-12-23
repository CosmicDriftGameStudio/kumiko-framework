import type { HookDefinition } from "@cosmicdrift/kumiko-types/feature-registrar";
import type { EscapeHatchDeclaration, NameOrRef } from "@cosmicdrift/kumiko-types/handlers";
import { escapeHatchGrantsProblem } from "@cosmicdrift/kumiko-types/handlers";
import type {
  HookPhase,
  LifecycleHookFn,
  PostDeleteHookFn,
  PostQueryHookFn,
  PostSaveHookFn,
  PreDeleteHookFn,
  SearchPayloadContributorFn,
  ValidationHookFn,
} from "@cosmicdrift/kumiko-types/hooks";
import { bindHookEscapeHatchGrant } from "../pipeline/system-identity-switch.ts";
import { bootRuleError } from "./boot-validator/boot-rule.ts";
import { DEFINITION_UI_EXTENSION_RULES } from "./boot-validator/definition-ui-extensions-rules.ts";
import { LifecycleHookTypes } from "./constants.ts";
import { reasonProblem } from "./escape-hatch-reason.ts";
import type { FeatureBuilderState } from "./feature-builder-state.ts";
import { resolveName } from "./handler-helpers.ts";
import { HookPhases } from "./hook-helpers.ts";
import { isObjectArgument, throwObjectArgumentRequired } from "./object-form.ts";

type EntityWideHookType = "postSave" | "preDelete" | "postDelete" | "postQuery";

type PendingHook = {
  readonly type: HookDefinition["type"];
  readonly fn: LifecycleHookFn | ValidationHookFn;
  readonly featureName: string;
  readonly phase: HookPhase | undefined;
};

export function buildHookMethods(state: FeatureBuilderState, name: string) {
  return {
    hook(definition: HookDefinition): void {
      if (!isObjectArgument(definition)) throwObjectArgumentRequired(name, "hook");
      const { type, target, handler: fn, escapeHatch } = definition;
      assertHookEscapeHatch(name, type, escapeHatch);
      // Validation hooks stay unwrapped: they receive no context to switch identity with.
      const wrapped: LifecycleHookFn | ValidationHookFn =
        type === "validation"
          ? fn
          : bindHookEscapeHatchGrant(
              fn as LifecycleHookFn, // @cast-boundary engine-bridge
              `${type} hook of feature "${name}"`,
              escapeHatch,
            );
      const hook = { type, fn: wrapped, featureName: name, phase: definition.phase };

      // "All write/query handlers of this entity".
      if (
        typeof target === "object" &&
        target !== null &&
        !Array.isArray(target) &&
        "allOf" in target
      ) {
        registerEntityWideHook(state, resolveName(target.allOf), hook);
        // skip: entity-wide target fully handled above, nothing more to do
        return;
      }
      const targets = Array.isArray(target) ? target : [target];
      registerNamedHook(state, targets.map(resolveName), hook);
    },
    searchPayloadExtension(entityRef: NameOrRef, fn: SearchPayloadContributorFn): void {
      const entityName = resolveName(entityRef);
      state.searchPayloadExtensions[entityName] ??= [];
      state.searchPayloadExtensions[entityName].push({ fn, featureName: name });
    },
  };
}

function assertHookEscapeHatch(
  featureName: string,
  type: HookDefinition["type"],
  escapeHatch: EscapeHatchDeclaration | undefined,
): void {
  // skip: no escapeHatch declared
  if (escapeHatch === undefined) return;
  if (type === "validation") {
    throw bootRuleError(DEFINITION_UI_EXTENSION_RULES.hookValidationEscapeHatch, {
      message:
        `[Feature ${featureName}] r.hook({ type: "validation", … }) does not accept escapeHatch — ` +
        "validation hooks receive no context to switch identity with.",
    });
  }
  const problem = reasonProblem(escapeHatch.reason) ?? escapeHatchGrantsProblem(escapeHatch);
  if (problem) {
    throw bootRuleError(DEFINITION_UI_EXTENSION_RULES.hookEscapeHatchInvalid, {
      message: `[Feature ${featureName}] r.hook({ type: "${type}", … }) declares an invalid escapeHatch — ${problem}`,
    });
  }
}

function isEntityWideHookType(type: HookDefinition["type"]): type is EntityWideHookType {
  return (
    type === LifecycleHookTypes.postSave ||
    type === LifecycleHookTypes.preDelete ||
    type === LifecycleHookTypes.postDelete ||
    type === LifecycleHookTypes.postQuery
  );
}

// preDelete has no phase option (always inTransaction); postSave/postDelete default to afterCommit.
function storedPhase(type: HookDefinition["type"], declared: HookPhase | undefined): HookPhase {
  if (type === LifecycleHookTypes.preDelete) return HookPhases.inTransaction;
  return declared ?? HookPhases.afterCommit;
}

// Hook-fn casts below: @cast-boundary engine-bridge — typed Dev-API (LifecycleHookFn) →
// erased Map<entityName, fn>.
function registerEntityWideHook(
  state: FeatureBuilderState,
  entityName: string,
  { type, fn: wrapped, featureName, phase: declared }: PendingHook,
): void {
  if (!isEntityWideHookType(type)) {
    throw bootRuleError(DEFINITION_UI_EXTENSION_RULES.hookAllOfUnsupportedType, {
      message:
        `[Feature ${featureName}] r.hook({ type: "${type}", target: { allOf }, … }) only supports ` +
        `postSave/preDelete/postDelete/postQuery, not "${type}".`,
    });
  }
  const fn = wrapped as LifecycleHookFn; // @cast-boundary engine-bridge
  const phase = storedPhase(type, declared);
  if (type === LifecycleHookTypes.postSave) {
    state.entityPostSave[entityName] ??= [];
    state.entityPostSave[entityName].push({ fn: fn as PostSaveHookFn, phase, featureName }); // @cast-boundary engine-bridge
  } else if (type === LifecycleHookTypes.preDelete) {
    state.entityPreDelete[entityName] ??= [];
    state.entityPreDelete[entityName].push({ fn: fn as PreDeleteHookFn, phase, featureName }); // @cast-boundary engine-bridge
  } else if (type === LifecycleHookTypes.postDelete) {
    state.entityPostDelete[entityName] ??= [];
    state.entityPostDelete[entityName].push({ fn: fn as PostDeleteHookFn, phase, featureName }); // @cast-boundary engine-bridge
  } else {
    // postQuery is unphased: it fires synchronously after the query handler, before the
    // field-access filter.
    state.entityPostQuery[entityName] ??= [];
    state.entityPostQuery[entityName].push({ fn: fn as PostQueryHookFn, featureName }); // @cast-boundary engine-bridge
  }
}

function registerNamedHook(
  state: FeatureBuilderState,
  names: readonly string[],
  { type, fn: wrapped, featureName, phase: declared }: PendingHook,
): void {
  if (type === "validation") {
    for (const n of names) {
      state.validationHooks[n] = chainValidationHooks(
        state.validationHooks[n],
        wrapped as ValidationHookFn, // @cast-boundary engine-bridge
      );
    }
    // skip: validation hooks have no phase, stored and done
    return;
  }
  const fn = wrapped as LifecycleHookFn; // @cast-boundary engine-bridge
  if (type === LifecycleHookTypes.preSave || type === LifecycleHookTypes.postQuery) {
    state.lifecycleHooks[type] ??= {};
    const bucket = state.lifecycleHooks[type];
    for (const n of names) {
      bucket[n] ??= [];
      bucket[n].push({ fn, featureName });
    }
    // skip: pre/post-hooks without phase semantics, stored and done
    return;
  }
  if (!(type in state.phasedLifecycleHooks)) {
    throw bootRuleError(DEFINITION_UI_EXTENSION_RULES.hookTypeUnknown, {
      message:
        `[Feature ${featureName}] r.hook({ type: "${type}", … }) is not a known hook type ` +
        "(preQuery hooks were never invoked and have been removed).",
    });
  }
  const phase = storedPhase(type, declared);
  const bucket = state.phasedLifecycleHooks[type];
  for (const n of names) {
    bucket[n] ??= [];
    bucket[n].push({ fn, phase, featureName });
  }
}

// A second validation hook on the same target adds to the first instead of replacing it.
function chainValidationHooks(
  existing: ValidationHookFn | undefined,
  added: ValidationHookFn,
): ValidationHookFn {
  if (!existing) return added;
  return (data) => {
    const errors = [...(existing(data) ?? []), ...(added(data) ?? [])];
    return errors.length > 0 ? errors : null;
  };
}
