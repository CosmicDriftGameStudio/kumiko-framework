import type {
  ExtensionSelectorPanel,
  RegistrarExtensionDef,
} from "@cosmicdrift/kumiko-types/config";
import type { ExtensionOptionsFor } from "@cosmicdrift/kumiko-types/extension-options-map";
import type { BootCheckFn, StartCheckFn } from "@cosmicdrift/kumiko-types/feature";
import type { NameOrRef } from "@cosmicdrift/kumiko-types/handlers";
import { isPlainObject } from "@cosmicdrift/kumiko-types/type-guards";
import { bootRuleError } from "./boot-validator/boot-rule.ts";
import { DEFINITION_UI_EXTENSION_RULES } from "./boot-validator/definition-ui-extensions-rules.ts";
import { reasonProblem } from "./escape-hatch-reason.ts";
import type { FeatureBuilderState } from "./feature-builder-state.ts";
import { resolveName } from "./handler-helpers.ts";
import { isValidQn, qualifyEntityName } from "./qualified-name.ts";

// Id the generated owner dashboard reserves for its selector panel.
const RESERVED_SELECTION_PANEL_ID = "selection";

export function buildExtensionMethods(state: FeatureBuilderState, name: string) {
  return {
    extendsRegistrar(extensionName: string, def: RegistrarExtensionDef): void {
      state.registrarExtensions[extensionName] = def;
    },
    applyExtension<N extends string>(
      definition: { readonly name: N; readonly entity: NameOrRef } & ExtensionOptionsFor<N>,
    ): void {
      const { name: extensionName, entity: entityRef, ...resolvedOptions } = definition;
      const entityName = resolveName(entityRef);
      const options: Record<string, unknown> = resolvedOptions;
      assertExtensionEscapeHatch(
        options["escapeHatch"],
        `[Feature ${name}] r.applyExtension({ name: "${extensionName}", entity: "${entityName}", ... }) declares an invalid { escapeHatch }`,
      );
      state.extensionUsages.push({ extensionName, entityName, options });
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
    startCheck(fn: StartCheckFn): void {
      state.startChecks.push(fn);
    },
    referenceData(definition: {
      readonly entity: NameOrRef;
      readonly data: readonly Record<string, unknown>[];
      readonly upsertKey?: string;
    }): void {
      const { entity, data, upsertKey } = definition;
      state.referenceData.push({ entityName: resolveName(entity), data, upsertKey });
    },
  };
}

// Cross-cutting escapeHatch convention for hook-context db access, validated the
// same way for every extension regardless of its typed hook shape.
function assertExtensionEscapeHatch(escapeHatch: unknown, prefix: string): void {
  // skip: no escapeHatch declared
  if (escapeHatch === undefined) return;
  const invalid = (problem: string) =>
    bootRuleError(DEFINITION_UI_EXTENSION_RULES.applyExtensionEscapeHatchInvalid, {
      message: `${prefix} — ${problem}`,
    });
  const declared = isPlainObject(escapeHatch) ? escapeHatch : undefined;
  const reason = declared?.["reason"];
  if (declared === undefined || typeof reason !== "string") {
    throw invalid(
      `must be { reason: "<explanation>" } explaining why this usage needs unfiltered db access.`,
    );
  }
  const problem = reasonProblem(reason);
  if (problem !== undefined) throw invalid(problem);
  // An extension escapeHatch always means unsafeRaw, so a grants list has nothing to say.
  if (declared["grants"] !== undefined) {
    throw invalid("an extension escapeHatch always means unsafeRaw; remove grants.");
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
