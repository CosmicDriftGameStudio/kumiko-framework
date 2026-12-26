import type { TranslationsByLocale } from "@cosmicdrift/kumiko-renderer";
import type { ClientFeatureDefinition } from "@cosmicdrift/kumiko-renderer/web";
import { HELPDESK_FEATURE, REPORT_PAGE_SCREEN_ID } from "./constants.ts";
import { ReportPageScreen } from "./report-page-screen.tsx";

export type HelpdeskClientOptions = {
  /** Overrides of the texts the server feature registers. */
  readonly translations?: TranslationsByLocale;
};

export function helpdeskClient(options?: HelpdeskClientOptions): ClientFeatureDefinition {
  return {
    name: HELPDESK_FEATURE,
    ...(options?.translations !== undefined && { translations: options.translations }),
    // Drawn only where the app turns the screen into a custom one through `adaptSchema`.
    components: { [REPORT_PAGE_SCREEN_ID]: ReportPageScreen },
  };
}
