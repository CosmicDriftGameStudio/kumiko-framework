import { mergeTranslations, type TranslationsByLocale } from "@cosmicdrift/kumiko-renderer";
import type { ClientFeatureDefinition } from "@cosmicdrift/kumiko-renderer/web";
import { TENANT_FEATURE } from "./constants.ts";

export type TenantClientOptions = {
  readonly translations?: TranslationsByLocale;
};

export function tenantClient(options?: TenantClientOptions): ClientFeatureDefinition {
  return {
    name: TENANT_FEATURE,
    translations: mergeTranslations({}, options?.translations ?? {}),
  };
}
