import type { ModelSettings } from "@cosmicdrift/kumiko-ai-foundation";
import type { FeatureRegistrar, Registry } from "@cosmicdrift/kumiko-framework/engine";
import { PROMPT_TEMPLATE_EXTENSION } from "./constants.ts";

export type PromptTemplateRegistration = {
  /** Code default shown as revision 0 until a tenant saves its own revision. */
  readonly fallback: string;
  readonly fallbackSettings?: ModelSettings;
};

/**
 * Declares a code-owned prompt key so the prompt admin lists and opens it before any
 * revision exists. The calling feature must `r.requires({ features: ["prompt-store"] })`; the boot
 * validator rejects the usage otherwise.
 */
export function registerPromptTemplate(
  r: FeatureRegistrar<string>,
  promptKey: string,
  registration: PromptTemplateRegistration,
): void {
  r.applyExtension({ name: PROMPT_TEMPLATE_EXTENSION, entity: promptKey, ...registration });
}

function isPromptTemplateRegistration(options: unknown): options is PromptTemplateRegistration {
  return (
    typeof options === "object" &&
    options !== null &&
    "fallback" in options &&
    typeof options.fallback === "string"
  );
}

export function registeredPromptTemplates(
  registry: Registry,
): ReadonlyMap<string, PromptTemplateRegistration> {
  const registrations = new Map<string, PromptTemplateRegistration>();
  for (const usage of registry.getExtensionUsages(PROMPT_TEMPLATE_EXTENSION)) {
    if (isPromptTemplateRegistration(usage.options)) {
      registrations.set(usage.entityName, usage.options);
    }
  }
  return registrations;
}
