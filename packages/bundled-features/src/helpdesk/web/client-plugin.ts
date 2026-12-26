import {
  mergeTranslations,
  type TranslationsByLocale,
  translationsByLocaleFromKeys,
} from "@cosmicdrift/kumiko-renderer";
import type { ClientFeatureDefinition } from "@cosmicdrift/kumiko-renderer/web";
import { createHelpdeskI18n } from "../i18n.ts";
import { HELPDESK_FEATURE, REPORT_PAGE_SCREEN_ID } from "./constants.ts";
import { ReportPageScreen } from "./report-page-screen.tsx";

export type HelpdeskClientOptions = {
  /** Overrides merged into the default bundles (de/en). */
  readonly translations?: TranslationsByLocale;
};

export function helpdeskClient(options?: HelpdeskClientOptions): ClientFeatureDefinition {
  return {
    name: HELPDESK_FEATURE,
    translations: mergeTranslations(
      translationsByLocaleFromKeys(createHelpdeskI18n()),
      options?.translations ?? {},
    ),
    // Drawn only where the app turns the screen into a custom one through `adaptSchema`.
    components: { [REPORT_PAGE_SCREEN_ID]: ReportPageScreen },
  };
}
