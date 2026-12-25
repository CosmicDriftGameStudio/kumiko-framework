import type { ClientFeatureDefinition } from "@cosmicdrift/kumiko-renderer/web";
import { toLocaleTranslations } from "../../lib/locale-translations.ts";
import { TEMPLATE_RECORD_PREVIEW_FEATURE_NAME } from "../constants.ts";
import { TEMPLATE_RECORD_PREVIEW_I18N } from "../i18n.ts";
import { TemplateRecordPickerProvider } from "./picker-provider.tsx";

export function templateRecordPreviewClient(): ClientFeatureDefinition {
  return {
    name: TEMPLATE_RECORD_PREVIEW_FEATURE_NAME,
    translations: toLocaleTranslations(TEMPLATE_RECORD_PREVIEW_I18N),
    providers: [TemplateRecordPickerProvider],
  };
}
