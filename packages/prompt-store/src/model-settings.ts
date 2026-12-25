import { isAiEffort, type ModelSettings } from "@cosmicdrift/kumiko-ai-foundation";

type StoredModelSettings = {
  readonly providerId: string | null;
  readonly model: string | null;
  readonly effort: string | null;
  readonly maxTokens: number | null;
};

export function modelSettingsOfRevision(row: StoredModelSettings): ModelSettings {
  return {
    ...(row.providerId !== null && { providerId: row.providerId }),
    ...(row.model !== null && { model: row.model }),
    ...(isAiEffort(row.effort) && { effort: row.effort }),
    ...(row.maxTokens !== null && { maxTokens: row.maxTokens }),
  };
}

/**
 * A revision that names a provider owns the provider/model pair, so a model
 * left open there means "that provider's default" and never inherits the
 * fallback's model, which may belong to another provider. Effort and maxTokens
 * merge per field.
 */
export function mergeModelSettings(
  revisionSettings: ModelSettings,
  fallbackSettings: ModelSettings,
): ModelSettings {
  const pair = revisionSettings.providerId !== undefined ? revisionSettings : fallbackSettings;
  const effort = revisionSettings.effort ?? fallbackSettings.effort;
  const maxTokens = revisionSettings.maxTokens ?? fallbackSettings.maxTokens;
  return {
    ...(pair.providerId !== undefined && { providerId: pair.providerId }),
    ...(pair.model !== undefined && { model: pair.model }),
    ...(effort !== undefined && { effort }),
    ...(maxTokens !== undefined && { maxTokens }),
  };
}
