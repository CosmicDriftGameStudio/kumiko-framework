import type {
  ExtensionSelectorPanel,
  RegistrarExtensionDef,
} from "@cosmicdrift/kumiko-types/config";
import type { ExtensionOptionsFor } from "@cosmicdrift/kumiko-types/extension-options-map";
import type { BootCheckFn, StoreTableOptions } from "@cosmicdrift/kumiko-types/feature";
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
import { isValidHttpRouteRateLimit } from "@cosmicdrift/kumiko-types/http-route";
import type {
  EntityProjectionExtension,
  MultiStreamProjectionDefinition,
  ProjectionDefinition,
} from "@cosmicdrift/kumiko-types/projection";
import type { TreeActionDef, TreeActionsHandle } from "@cosmicdrift/kumiko-types/tree-node";
import { isPlainObject } from "@cosmicdrift/kumiko-types/type-guards";
import {
  WEBSOCKET_MAX_CONNECTIONS_PER_USER_LIMIT,
  WEBSOCKET_MAX_PAYLOAD_BYTES,
  WEBSOCKET_ROUTE_PATH_PREFIX,
  type WebSocketRouteDefinition,
} from "@cosmicdrift/kumiko-types/websocket-route";
import type { EntityTableMeta } from "../db/entity-table-meta.ts";
import { markExecutorManagedTable } from "../db/executor-managed-tables.ts";
import { TENANT_COLUMN } from "../db/render-rls-ddl.ts";
import { bindHookEscapeHatchGrant } from "../pipeline/system-identity-switch.ts";
import { bootRuleError } from "./boot-validator/boot-rule.ts";
import { DEFINITION_UI_EXTENSION_RULES } from "./boot-validator/definition-ui-extensions-rules.ts";
import type { LifecycleHookType } from "./constants.ts";
import { LifecycleHookTypes } from "./constants.ts";
import { crossTenantTargetProblem } from "./cross-tenant-target.ts";
import { reasonProblem } from "./escape-hatch-reason.ts";
import type { FeatureBuilderState } from "./feature-builder-state.ts";
import { resolveName } from "./handler-helpers.ts";
import { HookPhases } from "./hook-helpers.ts";
import { isObjectArgument, throwObjectArgumentRequired } from "./object-form.ts";
import { columnSqlName } from "./ownership.ts";
import { isKebabSegment, isValidQn, qualifyEntityName, toKebab } from "./qualified-name.ts";
import type { HttpRouteDefinition } from "./types/http-route.ts";

import type { ContentCollectionDefinition, NavDefinition } from "./types/nav.ts";
import type { ScreenDefinition } from "./types/screen.ts";
import type { WorkspaceDefinition } from "./types/workspace.ts";

// Builds hooks/extensions/projections/screens/nav/workspace/tables/tree-actions
// registrar methods.

// Id the generated owner dashboard reserves for its selector panel.
const RESERVED_SELECTION_PANEL_ID = "selection";

function assertSelectorPanelIds(
  featureName: string,
  extensionName: string,
  panels: readonly ExtensionSelectorPanel[],
): void {
  const seen = new Set<string>();
  for (const { id } of panels) {
    if (id === "" || id === RESERVED_SELECTION_PANEL_ID || seen.has(id)) {
      throw bootRuleError(DEFINITION_UI_EXTENSION_RULES.extensionSelectorPanelIdInvalid, {
        message:
          `[Feature ${featureName}] extensionSelector("${extensionName}") panel id "${id}" must be unique, ` +
          `non-empty and not "${RESERVED_SELECTION_PANEL_ID}" (reserved for the selector panel).`,
      });
    }
    seen.add(id);
  }
}

// The owner dashboard lives in the "config" namespace, so a short screen ref must be
// qualified against the declaring feature here. Untyped authors can pass other kinds.
function qualifySelectorPanel(
  featureName: string,
  panel: ExtensionSelectorPanel,
): ExtensionSelectorPanel {
  if (panel.kind === "custom") return panel;
  if (panel.kind === "screen") {
    if ("label" in panel) {
      throw bootRuleError(DEFINITION_UI_EXTENSION_RULES.extensionSelectorScreenPanelLabel, {
        message:
          `[Feature ${featureName}] extensionSelector screen panel "${panel.id}" must not set a label — ` +
          `the settings dashboard has no i18n namespace for it; the embedded screen carries its own title.`,
      });
    }
    const qualify = (ref: string): string =>
      ref === "" || isValidQn(ref) ? ref : qualifyEntityName(featureName, "screen", ref);
    const screen = qualify(panel.screen);
    const fallback = panel.fallback === undefined ? undefined : qualify(panel.fallback);
    if (screen === panel.screen && fallback === panel.fallback) return panel;
    return { ...panel, screen, ...(fallback !== undefined && { fallback }) };
  }
  throw bootRuleError(DEFINITION_UI_EXTENSION_RULES.extensionSelectorPanelKindUnsupported, {
    message:
      `[Feature ${featureName}] extensionSelector panel ${JSON.stringify(panel)} has an unsupported kind — ` +
      `only "custom" and "screen" panels are allowed.`,
  });
}

type EntityWideHookType = "postSave" | "preDelete" | "postDelete" | "postQuery";

function isEntityWideHookType(type: LifecycleHookType | "validation"): type is EntityWideHookType {
  return (
    type === LifecycleHookTypes.postSave ||
    type === LifecycleHookTypes.preDelete ||
    type === LifecycleHookTypes.postDelete ||
    type === LifecycleHookTypes.postQuery
  );
}

// r.hook({ type, target: { allOf: entity }, handler }) — "all write/query handlers of
// this entity". Hook-fn casts
// below: @cast-boundary engine-bridge — typed Dev-API (LifecycleHookFn) →
// erased Map<entityName, fn>.
function registerEntityWideHook(
  state: FeatureBuilderState,
  featureName: string,
  type: EntityWideHookType,
  entityName: string,
  fn: LifecycleHookFn,
  options?: { phase?: HookPhase },
): void {
  if (type === LifecycleHookTypes.postSave) {
    const phase = options?.phase ?? HookPhases.afterCommit;
    if (!state.entityPostSave[entityName]) state.entityPostSave[entityName] = [];
    state.entityPostSave[entityName].push({
      fn: fn as PostSaveHookFn,
      phase,
      featureName,
    }); // @cast-boundary engine-bridge
  } else if (type === LifecycleHookTypes.preDelete) {
    if (!state.entityPreDelete[entityName]) state.entityPreDelete[entityName] = [];
    state.entityPreDelete[entityName].push({
      fn: fn as PreDeleteHookFn, // @cast-boundary engine-bridge
      phase: HookPhases.inTransaction,
      featureName,
    });
  } else if (type === LifecycleHookTypes.postDelete) {
    const phase = options?.phase ?? HookPhases.afterCommit;
    if (!state.entityPostDelete[entityName]) state.entityPostDelete[entityName] = [];
    state.entityPostDelete[entityName].push({
      fn: fn as PostDeleteHookFn,
      phase,
      featureName,
    }); // @cast-boundary engine-bridge
  } else {
    // postQuery is unphased (no inTransaction/afterCommit semantics — fires
    // synchronously after query-handler-execute, before field-access-filter)
    if (!state.entityPostQuery[entityName]) state.entityPostQuery[entityName] = [];
    state.entityPostQuery[entityName].push({ fn: fn as PostQueryHookFn, featureName }); // @cast-boundary engine-bridge
  }
}

function assertTenantRefColumn(
  featureName: string,
  kind: string,
  definition: { readonly name: string; readonly table?: unknown; readonly tenantRef?: string },
): void {
  if (definition.tenantRef === undefined) return;
  if (columnSqlName(definition.table, definition.tenantRef) !== null) return;
  throw bootRuleError(DEFINITION_UI_EXTENSION_RULES.projectionTenantRefColumnMissing, {
    message:
      `[Feature ${featureName}] ${kind} "${definition.name}" declares tenantRef "${definition.tenantRef}" ` +
      `but its table has no such column.`,
  });
}

export function buildUiExtensionsMethods<TName extends string>(
  state: FeatureBuilderState,
  name: TName,
) {
  // Shared by r.nav() and r.screen()'s inline nav-sugar path — one place
  // for id-validation + collision checks so future registration-time
  // checks (e.g. parent-format, reserved ids) apply to both call sites
  // instead of only the standalone r.nav() one.
  function registerNav(navDefinition: NavDefinition): void {
    if (!isKebabSegment(navDefinition.id)) {
      throw bootRuleError(DEFINITION_UI_EXTENSION_RULES.navIdNotKebab, {
        message:
          `[Feature ${name}] Nav id "${navDefinition.id}" must be kebab-case ` +
          `(lowercase letters, digits, dashes; start with a letter). ` +
          `Got "${navDefinition.id}" — try "${toKebab(navDefinition.id).replace(/_/g, "-")}".`,
      });
    }
    if (state.navs[navDefinition.id]) {
      throw bootRuleError(DEFINITION_UI_EXTENSION_RULES.navIdDuplicate, {
        message:
          `[Feature ${name}] Nav entry "${navDefinition.id}" already registered. ` +
          `Nav ids must be unique per feature — remove the standalone ` +
          `r.nav("${navDefinition.id}", ...) call or the screen's inline nav.`,
      });
    }
    // Explicit `undefined` values (e.g. `icon: cond ? "x" : undefined`) would trip
    // buildAppSchema's JSON-safety check, so strip them for every nav path.
    // @cast-boundary engine-bridge — filtering undefined keeps the NavDefinition shape.
    state.navs[navDefinition.id] = Object.fromEntries(
      Object.entries(navDefinition).filter(([, value]) => value !== undefined),
    ) as NavDefinition;
  }

  return {
    hook(definition: HookDefinition): void {
      if (!isObjectArgument(definition)) throwObjectArgumentRequired(name, "hook");
      const { type, target, handler: fn } = definition;
      const options: { phase?: HookPhase; escapeHatch?: EscapeHatchDeclaration } = {
        ...(definition.phase !== undefined && { phase: definition.phase }),
        ...(definition.escapeHatch !== undefined && { escapeHatch: definition.escapeHatch }),
      };
      if (type === "validation") {
        if (options?.escapeHatch !== undefined) {
          throw bootRuleError(DEFINITION_UI_EXTENSION_RULES.hookValidationEscapeHatch, {
            message:
              `[Feature ${name}] r.hook({ type: "validation", … }) does not accept escapeHatch — ` +
              "validation hooks receive no context to switch identity with.",
          });
        }
      } else if (options?.escapeHatch !== undefined) {
        const hookReasonProblem = reasonProblem(options.escapeHatch.reason);
        if (hookReasonProblem !== undefined) {
          throw bootRuleError(DEFINITION_UI_EXTENSION_RULES.hookEscapeHatchInvalid, {
            message: `[Feature ${name}] r.hook({ type: "${type}", … }) declares an invalid escapeHatch — ${hookReasonProblem}`,
          });
        }
      }
      const hookGrantsProblem =
        options?.escapeHatch && escapeHatchGrantsProblem(options.escapeHatch);
      if (hookGrantsProblem) {
        throw bootRuleError(DEFINITION_UI_EXTENSION_RULES.hookEscapeHatchInvalid, {
          message: `[Feature ${name}] r.hook({ type: "${type}", … }) declares an invalid escapeHatch — ${hookGrantsProblem}`,
        });
      }

      // Wrapped once for both branches below; validation hooks stay unwrapped (no context).
      const hookLabel = `${type} hook of feature "${name}"`;
      const wrapped: LifecycleHookFn | ValidationHookFn =
        type === "validation"
          ? fn
          : bindHookEscapeHatchGrant(fn as LifecycleHookFn, hookLabel, options?.escapeHatch); // @cast-boundary engine-bridge

      // Entity-wide target ("all write/query handlers of this entity") —
      // replaces the old r.entityHook(type, entity, fn).
      if (
        typeof target === "object" &&
        target !== null &&
        !Array.isArray(target) &&
        "allOf" in target
      ) {
        if (!isEntityWideHookType(type)) {
          throw bootRuleError(DEFINITION_UI_EXTENSION_RULES.hookAllOfUnsupportedType, {
            message:
              `[Feature ${name}] r.hook({ type: "${type}", target: { allOf }, … }) only supports ` +
              `postSave/preDelete/postDelete/postQuery, not "${type}".`,
          });
        }
        registerEntityWideHook(
          state,
          name,
          type,
          resolveName(target.allOf),
          wrapped as LifecycleHookFn, // @cast-boundary engine-bridge
          options,
        );
        // skip: entity-wide target fully handled above, nothing more to do
        return;
      }

      const targets = Array.isArray(target) ? target : [target];
      const names = targets.map(resolveName);

      // All hook-function casts below: @cast-boundary engine-bridge
      // — typed Dev-API (LifecycleHookFn|ValidationHookFn) → erased Map<name, fn>.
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

      if (type === LifecycleHookTypes.preSave || type === LifecycleHookTypes.postQuery) {
        if (!state.lifecycleHooks[type]) state.lifecycleHooks[type] = {};
        for (const n of names) {
          if (!state.lifecycleHooks[type][n]) state.lifecycleHooks[type][n] = [];
          state.lifecycleHooks[type][n].push({
            fn: wrapped as LifecycleHookFn, // @cast-boundary engine-bridge
            featureName: name,
          });
        }
        // skip: pre/post-hooks without phase semantics, stored and done
        return;
      }

      if (!(type in state.phasedLifecycleHooks)) {
        throw bootRuleError(DEFINITION_UI_EXTENSION_RULES.hookTypeUnknown, {
          message:
            `[Feature ${name}] r.hook({ type: "${type}", … }) is not a known hook type ` +
            "(preQuery hooks were never invoked and have been removed).",
        });
      }

      // Phased storage. preDelete has no phase option (always inTransaction);
      // postSave/postDelete default to afterCommit.
      const phase =
        type === LifecycleHookTypes.preDelete
          ? HookPhases.inTransaction
          : (options?.phase ?? HookPhases.afterCommit);
      const bucket = state.phasedLifecycleHooks[type];
      for (const n of names) {
        if (!bucket[n]) bucket[n] = [];
        bucket[n].push({
          fn: wrapped as LifecycleHookFn, // @cast-boundary engine-bridge
          phase,
          featureName: name,
        });
      }
    },
    searchPayloadExtension(entityRef: NameOrRef, fn: SearchPayloadContributorFn): void {
      const entityName = resolveName(entityRef);
      if (!state.searchPayloadExtensions[entityName])
        state.searchPayloadExtensions[entityName] = [];
      state.searchPayloadExtensions[entityName].push({ fn, featureName: name });
    },
    extendsRegistrar(extensionName: string, def: RegistrarExtensionDef): void {
      state.registrarExtensions[extensionName] = def;
    },
    applyExtension<N extends string>(
      definition: { readonly name: N; readonly entity: NameOrRef } & ExtensionOptionsFor<N>,
    ): void {
      const { name: extensionName, entity: resolvedEntityRef, ...resolvedOptions } = definition;
      const resolvedEntityName = resolveName(resolvedEntityRef);
      const optionsBag: Record<string, unknown> = resolvedOptions;
      // Cross-cutting escapeHatch convention for hook-context db
      // access (mirrors r.hook's validation above). Validated the same way
      // for every extension regardless of its typed hook shape.
      const escapeHatch = optionsBag["escapeHatch"];
      if (escapeHatch !== undefined) {
        const escapeHatchObject = isPlainObject(escapeHatch) ? escapeHatch : undefined;
        const reason = escapeHatchObject?.["reason"];
        if (escapeHatchObject === undefined || typeof reason !== "string") {
          throw bootRuleError(DEFINITION_UI_EXTENSION_RULES.applyExtensionEscapeHatchInvalid, {
            message:
              `[Feature ${name}] r.applyExtension({ name: "${extensionName}", entity: "${resolvedEntityName}", ... }) declares an invalid { escapeHatch } — ` +
              `must be { reason: "<explanation>" } explaining why this usage needs unfiltered db access.`,
          });
        }
        const extReasonProblem = reasonProblem(reason);
        if (extReasonProblem !== undefined) {
          throw bootRuleError(DEFINITION_UI_EXTENSION_RULES.applyExtensionEscapeHatchInvalid, {
            message: `[Feature ${name}] r.applyExtension({ name: "${extensionName}", entity: "${resolvedEntityName}", ... }) declares an invalid { escapeHatch } — ${extReasonProblem}`,
          });
        }
        // An extension escapeHatch always means unsafeRaw, so a grants list has nothing to say.
        if (escapeHatchObject["grants"] !== undefined) {
          throw bootRuleError(DEFINITION_UI_EXTENSION_RULES.applyExtensionEscapeHatchInvalid, {
            message: `[Feature ${name}] r.applyExtension({ name: "${extensionName}", entity: "${resolvedEntityName}", ... }) declares an invalid { escapeHatch } — an extension escapeHatch always means unsafeRaw; remove grants.`,
          });
        }
      }
      state.extensionUsages.push({
        extensionName,
        entityName: resolvedEntityName,
        options: optionsBag,
      });
    },
    extensionSelector(
      extensionName: string,
      key: { readonly name: string } | string,
      options?: { readonly panels?: readonly ExtensionSelectorPanel[] },
    ): void {
      if (state.extensionSelectors.some((s) => s.extensionName === extensionName)) {
        throw bootRuleError(DEFINITION_UI_EXTENSION_RULES.extensionSelectorDuplicate, {
          message:
            `[Feature ${name}] extensionSelector("${extensionName}") declared twice — ` +
            `one selector key per extension point.`,
        });
      }
      const qualifiedKey = typeof key === "string" ? key : key.name;
      const panels = options?.panels?.map((panel) => qualifySelectorPanel(name, panel));
      assertSelectorPanelIds(name, extensionName, panels ?? []);
      state.extensionSelectors.push({
        extensionName,
        qualifiedKey,
        ...(panels !== undefined && { panels }),
      });
    },
    /**
     * Marker declaration: this feature provides a cross-feature API under
     * the given name. The implementation is registered separately as a query
     * or write handler under the QN pattern; r.exposesApi only feeds the
     * boot check.
     *
     * Example:
     *   defineFeature("compliance-profiles", (r) => {
     *     r.exposesApi("compliance.forTenant");
     *     r.queryHandler({ name: "compliance:query:for-tenant", ... });
     *   });
     *   defineFeature("user-data-rights", (r) => {
     *     r.requires({ features: ["compliance-profiles"] });
     *     r.usesApi("compliance.forTenant");
     *     // in a handler: ctx.callQuery("compliance:query:for-tenant", ...)
     *   });
     */
    exposesApi(apiName: string): void {
      if (state.exposedApis.has(apiName)) {
        throw bootRuleError(DEFINITION_UI_EXTENSION_RULES.exposesApiTwice, {
          message: `[Feature ${name}] r.exposesApi("${apiName}") called twice — API names must be unique within a feature.`,
        });
      }
      state.exposedApis.add(apiName);
    },
    /**
     * Declares that this feature calls a cross-feature API. The boot validator
     * checks that another feature calls `r.exposesApi(name)` and that this
     * feature declares a corresponding `r.requires` dependency.
     */
    usesApi(apiName: string): void {
      state.usedApis.add(apiName);
    },
    bootCheck(fn: BootCheckFn): void {
      state.bootChecks.push(fn);
    },
    projection(definition: ProjectionDefinition): void {
      // Reject names that would blow up at registry-boot when we qualify them.
      // Catch it at the registration site so the stack trace points at the
      // feature file, not at framework internals.
      if (!isKebabSegment(definition.name)) {
        throw bootRuleError(DEFINITION_UI_EXTENSION_RULES.projectionNameNotKebab, {
          message:
            `[Feature ${name}] Projection name "${definition.name}" must be kebab-case ` +
            `(lowercase letters, digits, dashes; start with a letter). ` +
            `Got "${definition.name}" — try "${toKebab(definition.name).replace(/_/g, "-")}".`,
        });
      }
      if (state.projections[definition.name]) {
        throw bootRuleError(DEFINITION_UI_EXTENSION_RULES.projectionNameDuplicate, {
          message:
            `[Feature ${name}] Projection "${definition.name}" already registered. ` +
            `Projection names must be unique per feature.`,
        });
      }
      assertTenantRefColumn(name, "Projection", definition);
      if (typeof definition.table === "object" && definition.table !== null) {
        markExecutorManagedTable(definition.table);
      }
      state.projections[definition.name] = definition;
    },
    multiStreamProjection(definition: MultiStreamProjectionDefinition): void {
      if (!isKebabSegment(definition.name)) {
        throw bootRuleError(DEFINITION_UI_EXTENSION_RULES.multiStreamProjectionNameNotKebab, {
          message:
            `[Feature ${name}] MultiStreamProjection name "${definition.name}" must be kebab-case ` +
            `(lowercase letters, digits, dashes; start with a letter). ` +
            `Got "${definition.name}" — try "${toKebab(definition.name).replace(/_/g, "-")}".`,
        });
      }
      if (state.multiStreamProjections[definition.name] || state.projections[definition.name]) {
        throw bootRuleError(DEFINITION_UI_EXTENSION_RULES.multiStreamProjectionNameDuplicate, {
          message:
            `[Feature ${name}] Projection name "${definition.name}" already registered. ` +
            `r.projection and r.multiStreamProjection share a namespace — pick a unique short name.`,
        });
      }
      if (Object.keys(definition.apply).length === 0) {
        throw bootRuleError(DEFINITION_UI_EXTENSION_RULES.multiStreamProjectionWithoutApply, {
          message:
            `[Feature ${name}] MultiStreamProjection "${definition.name}" has no apply handlers. ` +
            `Declare at least one event type it reacts to, otherwise the dispatcher has nothing to route.`,
        });
      }
      if (definition.crossTenant !== undefined) {
        const { targetTenant, reason } = definition.crossTenant;
        const crossTenantProblem =
          typeof targetTenant !== "function" && crossTenantTargetProblem(targetTenant) !== undefined
            ? crossTenantTargetProblem(targetTenant)
            : typeof reason !== "string"
              ? "reason is required: state why this projection reads every tenant"
              : (reasonProblem(reason) ??
                (definition.table !== undefined &&
                columnSqlName(definition.table, "tenantId") !== TENANT_COLUMN
                  ? `its table needs a "${TENANT_COLUMN}" column, otherwise row-level security cannot keep the rows in the target tenant`
                  : undefined));
        if (crossTenantProblem !== undefined) {
          throw bootRuleError(
            DEFINITION_UI_EXTENSION_RULES.multiStreamProjectionCrossTenantInvalid,
            {
              message: `[Feature ${name}] MultiStreamProjection "${definition.name}" declares an invalid crossTenant — ${crossTenantProblem}`,
            },
          );
        }
      }
      assertTenantRefColumn(name, "MultiStreamProjection", definition);
      state.multiStreamProjections[definition.name] = definition;
    },
    extendEntityProjection(entityName: string, extension: EntityProjectionExtension): void {
      if (Object.keys(extension.apply).length === 0) {
        throw bootRuleError(DEFINITION_UI_EXTENSION_RULES.extendEntityProjectionWithoutApply, {
          message:
            `[Feature ${name}] extendEntityProjection("${entityName}") has no apply handlers. ` +
            `Declare at least one event type, otherwise the rebuild replay has nothing to do.`,
        });
      }
      // Entity existence + apply-key collisions are validated at registry
      // build — r.entity may legally be called after this in the same feature.
      const list = state.entityProjectionExtensions[entityName] ?? [];
      list.push(extension);
      state.entityProjectionExtensions[entityName] = list;
    },
    referenceData(definition: {
      readonly entity: NameOrRef;
      readonly data: readonly Record<string, unknown>[];
      readonly upsertKey?: string;
    }): void {
      const { entity: entityRef, data: resolvedData, upsertKey } = definition;
      state.referenceData.push({
        entityName: resolveName(entityRef),
        data: resolvedData,
        upsertKey,
      });
    },
    screen(definition: ScreenDefinition): void {
      // Reject kebab-drift at registration-time so the stack trace points at
      // the feature file, not at registry-boot. Same guard pattern as
      // r.projection / r.multiStreamProjection.
      if (!isKebabSegment(definition.id)) {
        throw bootRuleError(DEFINITION_UI_EXTENSION_RULES.screenIdNotKebab, {
          message:
            `[Feature ${name}] Screen id "${definition.id}" must be kebab-case ` +
            `(lowercase letters, digits, dashes; start with a letter). ` +
            `Got "${definition.id}" — try "${toKebab(definition.id).replace(/_/g, "-")}".`,
        });
      }
      if (state.screens[definition.id]) {
        throw bootRuleError(DEFINITION_UI_EXTENSION_RULES.screenIdDuplicate, {
          message:
            `[Feature ${name}] Screen "${definition.id}" already registered. ` +
            `Screen ids must be unique per feature.`,
        });
      }
      state.screens[definition.id] = definition;
      if (definition.nav) {
        // Sugar for the common "one nav entry pointing at this screen"
        // case — synthesizes id/screen from the screen's own id. Beyond
        // label/icon/parent/order, declare a standalone r.nav() instead.
        registerNav({
          id: definition.id,
          label: definition.nav.label,
          icon: definition.nav.icon,
          parent: definition.nav.parent,
          order: definition.nav.order,
          screen: `${name}:screen:${definition.id}`,
        });
      }
    },
    nav(definition: NavDefinition): void {
      registerNav(definition);
    },
    contentCollection(definition: ContentCollectionDefinition): string {
      if (state.contentCollections[definition.id]) {
        throw bootRuleError(DEFINITION_UI_EXTENSION_RULES.contentCollectionIdDuplicate, {
          message:
            `[Feature ${name}] Content collection "${definition.id}" already registered. ` +
            `Collection ids must be unique per feature.`,
        });
      }
      // registerNav owns the kebab + collision checks, including collisions
      // with a plain r.nav() of the same id.
      registerNav({
        id: definition.id,
        label: definition.nav.label,
        icon: definition.nav.icon,
        parent: definition.nav.parent,
        order: definition.nav.order,
        // Nav visibility follows the collection's access unless the caller
        // overrode it — a node the handler would refuse has no business in
        // the sidebar.
        access: definition.nav.access ?? definition.access,
        workspaces: definition.nav.workspaces,
        createAction: definition.nav.createAction,
        actions: definition.nav.actions,
        // The tree children come from a runtime provider keyed on this QN —
        // a collection without it would render as an empty leaf.
        provider: true,
      });
      state.contentCollections[definition.id] = definition;
      return `${name}:nav:${definition.id}`;
    },
    workspace(definition: WorkspaceDefinition): void {
      // Same kebab guard as r.screen / r.nav so authoring-time mistakes
      // surface at the feature file, not deep in registry boot.
      if (!isKebabSegment(definition.id)) {
        throw bootRuleError(DEFINITION_UI_EXTENSION_RULES.workspaceIdNotKebab, {
          message:
            `[Feature ${name}] Workspace id "${definition.id}" must be kebab-case ` +
            `(lowercase letters, digits, dashes; start with a letter). ` +
            `Got "${definition.id}" — try "${toKebab(definition.id).replace(/_/g, "-")}".`,
        });
      }
      if (state.workspaces[definition.id]) {
        throw bootRuleError(DEFINITION_UI_EXTENSION_RULES.workspaceIdDuplicate, {
          message:
            `[Feature ${name}] Workspace "${definition.id}" already registered. ` +
            `Workspace ids must be unique per feature.`,
        });
      }
      state.workspaces[definition.id] = definition;
    },
    httpRoute(definition: HttpRouteDefinition): void {
      // Path validation: must start with "/"; /api/ routes are reserved for the
      // dispatcher. An HTTP route occupying /api/foo could bypass the auth
      // middleware without the author explicitly intending it, so block it.
      if (!definition.path.startsWith("/")) {
        throw bootRuleError(DEFINITION_UI_EXTENSION_RULES.httpRoutePathNotAbsolute, {
          message:
            `[Feature ${name}] httpRoute path "${definition.path}" must start with "/". ` +
            `Got "${definition.path}".`,
        });
      }
      if (definition.path === "/api" || definition.path.startsWith("/api/")) {
        throw bootRuleError(DEFINITION_UI_EXTENSION_RULES.httpRoutePathReserved, {
          message:
            `[Feature ${name}] httpRoute path "${definition.path}" is in the /api/* namespace ` +
            `which is reserved for the dispatcher (write/query/batch/auth/sse). ` +
            `Pick a different path or use r.queryHandler / r.writeHandler.`,
        });
      }
      if (typeof definition.anonymous !== "boolean") {
        throw bootRuleError(DEFINITION_UI_EXTENSION_RULES.httpRouteAnonymousMissing, {
          message:
            `[Feature ${name}] httpRoute "${definition.method} ${definition.path}" must declare ` +
            `anonymous: true | false — true mounts it public, false behind the session auth chain.`,
        });
      }
      const routeLimit = definition.rateLimit;
      if (routeLimit !== undefined && !isValidHttpRouteRateLimit(routeLimit)) {
        throw bootRuleError(DEFINITION_UI_EXTENSION_RULES.httpRouteRateLimitInvalid, {
          message:
            `[Feature ${name}] httpRoute "${definition.method} ${definition.path}" rateLimit needs ` +
            `positive integer limit and windowSeconds.`,
        });
      }
      const key = `${definition.method} ${definition.path}`;
      if (state.httpRoutes[key]) {
        throw bootRuleError(DEFINITION_UI_EXTENSION_RULES.httpRouteDuplicate, {
          message:
            `[Feature ${name}] HTTP-Route "${key}" already registered. ` +
            `method + path must be unique per feature.`,
        });
      }
      state.httpRoutes[key] = definition;
    },
    webSocketRoute(definition: WebSocketRouteDefinition): void {
      if (!definition.path.startsWith(WEBSOCKET_ROUTE_PATH_PREFIX)) {
        throw bootRuleError(DEFINITION_UI_EXTENSION_RULES.webSocketRoutePathPrefix, {
          message:
            `[Feature ${name}] webSocketRoute path "${definition.path}" must start with ` +
            `"${WEBSOCKET_ROUTE_PATH_PREFIX}" — only that namespace rides the /api/* auth chain ` +
            "the upgrade relies on.",
        });
      }
      if (definition.path.includes("*")) {
        throw bootRuleError(DEFINITION_UI_EXTENSION_RULES.webSocketRoutePathWildcard, {
          message:
            `[Feature ${name}] webSocketRoute path "${definition.path}" must not contain "*" — ` +
            "wildcards would let one route swallow unrelated /api/ws/* paths.",
        });
      }
      const { maxMessageBytes } = definition;
      if (
        maxMessageBytes !== undefined &&
        (!Number.isInteger(maxMessageBytes) ||
          maxMessageBytes < 1 ||
          maxMessageBytes > WEBSOCKET_MAX_PAYLOAD_BYTES)
      ) {
        throw bootRuleError(DEFINITION_UI_EXTENSION_RULES.webSocketRouteMaxMessageBytesInvalid, {
          message:
            `[Feature ${name}] webSocketRoute "${definition.path}" maxMessageBytes must be an ` +
            `integer between 1 and ${WEBSOCKET_MAX_PAYLOAD_BYTES}, got ${maxMessageBytes}.`,
        });
      }
      const { maxConnectionsPerUser } = definition;
      if (
        maxConnectionsPerUser !== undefined &&
        (!Number.isInteger(maxConnectionsPerUser) ||
          maxConnectionsPerUser < 1 ||
          maxConnectionsPerUser > WEBSOCKET_MAX_CONNECTIONS_PER_USER_LIMIT)
      ) {
        throw bootRuleError(DEFINITION_UI_EXTENSION_RULES.webSocketRouteMaxConnectionsInvalid, {
          message:
            `[Feature ${name}] webSocketRoute "${definition.path}" maxConnectionsPerUser must be an ` +
            `integer between 1 and ${WEBSOCKET_MAX_CONNECTIONS_PER_USER_LIMIT}, got ${maxConnectionsPerUser}.`,
        });
      }
      if (state.webSocketRoutes[definition.path]) {
        throw bootRuleError(DEFINITION_UI_EXTENSION_RULES.webSocketRouteDuplicate, {
          message:
            `[Feature ${name}] WebSocket route "${definition.path}" already registered. ` +
            "path must be unique per feature.",
        });
      }
      state.webSocketRoutes[definition.path] = definition;
    },
    storeTable(meta: EntityTableMeta, options: StoreTableOptions): void {
      // Name comes from the meta itself — apps already give the table a
      // name when calling defineUnmanagedTable, no need to repeat it.
      const tableName = meta.tableName;
      if (!isKebabSegment(tableName.replace(/_/g, "-"))) {
        // EntityTableMeta uses snake_case for tableName (matches Postgres
        // convention); we just guard against truly broken input.
        throw bootRuleError(DEFINITION_UI_EXTENSION_RULES.storeTableNameInvalid, {
          message:
            `[Feature ${name}] Store-table name "${tableName}" must be a ` +
            `valid identifier (lowercase letters, digits, underscores; start with a letter).`,
        });
      }
      if (state.storeTables[tableName]) {
        throw bootRuleError(DEFINITION_UI_EXTENSION_RULES.storeTableDuplicate, {
          message:
            `[Feature ${name}] r.storeTable("${tableName}") already registered. ` +
            `Store-table names must be unique per feature.`,
        });
      }
      // `read_` is reserved for r.entity()/r.projection() (managed,
      // event-sourced, rebuildable). storeTable is the unmanaged
      // direct-write escape hatch — the prefix must say so.
      if (tableName.startsWith("read_")) {
        throw bootRuleError(DEFINITION_UI_EXTENSION_RULES.storeTableReadPrefixReserved, {
          message:
            `[Feature ${name}] r.storeTable("${tableName}"): the "read_" prefix is reserved ` +
            `for managed r.entity()/r.projection() tables. Pick an unprefixed name or a ` +
            `distinct prefix (e.g. "store_${tableName.slice("read_".length)}").`,
        });
      }
      // `kumiko_` belongs to the framework's own tables (events, snapshots, cursors). defineUnmanagedTable
      // rejects it, but a plain literal meta skips that factory.
      if (tableName.startsWith("kumiko_")) {
        throw bootRuleError(DEFINITION_UI_EXTENSION_RULES.storeTableFrameworkPrefixReserved, {
          message:
            `[Feature ${name}] r.storeTable("${tableName}"): the "kumiko_" prefix is reserved ` +
            `for framework tables. Pick an unprefixed name or a distinct prefix (e.g. "store_").`,
        });
      }
      // meta.source must agree with the r.storeTable() escape hatch, or the
      // migrate-generator treats schema drift on this table as safe to
      // DROP+rebuild-from-events — wiping direct-write data with no events
      // to replay it from.
      if (meta.source !== "unmanaged") {
        throw bootRuleError(DEFINITION_UI_EXTENSION_RULES.storeTableMetaNotUnmanaged, {
          message:
            `[Feature ${name}] r.storeTable("${tableName}") was given an EntityTableMeta with ` +
            `source: "${meta.source}". r.storeTable() requires source: "unmanaged" (via ` +
            `defineUnmanagedTable(), or deriveEntityTableMeta(..., { source: "unmanaged" })) — ` +
            `otherwise the migration generator will treat schema drift on this table as safe ` +
            `to DROP+rebuild, wiping any direct-write data.`,
        });
      }
      // The `reason` is the marker that justifies the bypass — empty
      // strings would defeat the audit trail. Reject early so the
      // failure points at the feature file.
      if (typeof options.reason !== "string" || options.reason.trim().length === 0) {
        throw bootRuleError(DEFINITION_UI_EXTENSION_RULES.storeTableReasonMissing, {
          message:
            `[Feature ${name}] r.storeTable("${tableName}"): options.reason must be a ` +
            `non-empty string. The reason justifies the audit-trail bypass — ` +
            `if you can't write one, declare data via r.entity() instead.`,
        });
      }
      state.storeTables[tableName] = {
        name: tableName,
        meta,
        reason: options.reason,
        ...(options.piiEncryptedOnWrite && { piiEncryptedOnWrite: true }),
      };
    },
    treeActions<const TActions extends Record<string, TreeActionDef>>(
      actions: TActions,
    ): TreeActionsHandle<TName, TActions> {
      // Only-once guard: a second call is an authoring error that should surface in
      // the feature file (matching the behavior of r.toggleable).
      if (state.treeActions !== undefined) {
        throw bootRuleError(DEFINITION_UI_EXTENSION_RULES.treeActionsTwice, {
          message:
            `[Feature ${name}] r.treeActions() already called. ` +
            `Each feature may declare a single tree-actions schema.`,
        });
      }
      state.treeActions = actions;
      // Return a typed handle for the setup export. Freeze it so callers cannot
      // mutate the map afterward, which would make the pattern AST and runtime
      // lookup diverge.
      return Object.freeze({
        id: name,
        treeActions: actions,
      });
    },
  };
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
