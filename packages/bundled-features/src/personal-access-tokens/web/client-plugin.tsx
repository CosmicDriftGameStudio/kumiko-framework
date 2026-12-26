import { translationsByLocaleFromKeys } from "@cosmicdrift/kumiko-renderer";
import type { ClientFeatureDefinition } from "@cosmicdrift/kumiko-renderer/web";
import { PAT_FEATURE, PAT_MINT_SCREEN_ID } from "./constants.ts";
import { PAT_FEATURE_I18N } from "./i18n.ts";
import { TokenCreateScreen } from "./token-create-screen.tsx";

export function personalAccessTokensClient(): ClientFeatureDefinition {
  return {
    name: PAT_FEATURE,
    translations: translationsByLocaleFromKeys(PAT_FEATURE_I18N),
    components: { [PAT_MINT_SCREEN_ID]: () => <TokenCreateScreen /> },
    columnRenderers: {},
  };
}
