import {
  type LLMProvider,
  type ModelSettings,
  resolveProviderForModelSettings,
} from "@cosmicdrift/kumiko-ai-foundation";
import type { HandlerContext } from "@cosmicdrift/kumiko-framework/engine";
import { resolveActivePromptWithRevision } from "./feature.ts";
import { mergeModelSettings } from "./model-settings.ts";

export type PromptAndProvider = {
  readonly content: string;
  readonly revision: number | undefined;
  readonly modelSettings: ModelSettings;
  readonly provider: LLMProvider;
};

/**
 * Prompt first, provider second: the provider is built from the model
 * settings the resolved prompt revision carries, so a prompt edit can switch
 * model, effort and token budget without a deploy. A dry-run can override the
 * revision per field via `modelSettingsOverride`.
 */
export async function resolvePromptAndProvider(
  ctx: HandlerContext,
  tenantId: string,
  promptKey: string,
  opts: {
    readonly fallback: string;
    readonly fallbackSettings?: ModelSettings;
    /** Ad-hoc settings of a dry-run, never persisted: they win over the active revision field by field (mergeModelSettings) before the provider is built. The caller validates them. */
    readonly modelSettingsOverride?: ModelSettings;
    readonly handlerName: string;
    /** `image`: the call sends photos or scans, so the tenant's image assignment applies. */
    readonly capability?: "text" | "image";
  },
): Promise<PromptAndProvider> {
  const { handlerName, capability, modelSettingsOverride, ...promptOpts } = opts;
  const resolved = await resolveActivePromptWithRevision(ctx, tenantId, promptKey, promptOpts);
  const modelSettings =
    modelSettingsOverride === undefined
      ? resolved.modelSettings
      : mergeModelSettings(modelSettingsOverride, resolved.modelSettings);
  const provider = await resolveProviderForModelSettings(
    ctx,
    tenantId,
    modelSettings,
    handlerName,
    capability,
  );
  return { ...resolved, modelSettings, provider };
}
