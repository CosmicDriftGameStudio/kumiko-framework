// @runtime client
import { mergeTranslations, type TranslationsByLocale } from "@cosmicdrift/kumiko-renderer";
import type { ClientFeatureDefinition } from "@cosmicdrift/kumiko-renderer/web";
import { PROMPT_ADMIN_AUTHOR_CELL_COMPONENT, PROMPT_STORE_FEATURE } from "../constants.ts";
import { defaultTranslations } from "./i18n.ts";
import { PromptAuthorCell } from "./prompt-author-cell.tsx";

export type PromptStoreClientOptions = {
  readonly translations?: TranslationsByLocale;
};

export function promptStoreClient(options?: PromptStoreClientOptions): ClientFeatureDefinition {
  return {
    name: PROMPT_STORE_FEATURE,
    translations: mergeTranslations(defaultTranslations, options?.translations ?? {}),
    columnRenderers: {
      [PROMPT_ADMIN_AUTHOR_CELL_COMPONENT]: PromptAuthorCell,
    },
  };
}
