import {
  createStaticLocaleResolver,
  DispatcherProvider,
  kumikoDefaultTranslations,
  LiveEventsProvider,
  LocaleProvider,
  type NavApi,
  NavProvider,
  PrimitivesProvider,
  TokensProvider,
  translationsByLocaleFromKeys,
} from "@cosmicdrift/kumiko-renderer";
import type { Dispatcher } from "@cosmicdrift/kumiko-renderer/headless";
import { defaultPrimitives, defaultTokens } from "@cosmicdrift/kumiko-renderer/web";
import { type RenderResult, render } from "@testing-library/react";
import { createHelpdeskI18n } from "../../i18n.ts";
import { ReportPageScreen } from "../report-page-screen.tsx";

const resolver = createStaticLocaleResolver();
const tokens = {
  tokens: defaultTokens,
  mode: "light" as const,
  setMode: () => {},
  toggleMode: () => {},
};
const translations = translationsByLocaleFromKeys(createHelpdeskI18n());

export function renderReportPage(dispatcher: Dispatcher, nav: NavApi): RenderResult {
  return render(
    <TokensProvider value={tokens}>
      <LocaleProvider
        resolver={resolver}
        fallbackBundles={[translations, kumikoDefaultTranslations]}
      >
        <PrimitivesProvider value={defaultPrimitives}>
          <LiveEventsProvider value={() => () => {}}>
            <DispatcherProvider dispatcher={dispatcher}>
              <NavProvider value={nav}>
                <ReportPageScreen />
              </NavProvider>
            </DispatcherProvider>
          </LiveEventsProvider>
        </PrimitivesProvider>
      </LocaleProvider>
    </TokensProvider>,
  );
}
