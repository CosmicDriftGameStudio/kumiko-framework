import {
  createStaticLocaleResolver,
  DispatcherProvider,
  LeaveGuardDialog,
  LiveEventsProvider,
  LocaleProvider,
  NavProvider,
  PrimitivesProvider,
  translationsByLocaleFromKeys,
} from "@cosmicdrift/kumiko-renderer";
import type { Dispatcher } from "@cosmicdrift/kumiko-renderer/headless";
import { createMockDispatcher, createStubNav } from "@cosmicdrift/kumiko-renderer/testing";
import { defaultPrimitives } from "@cosmicdrift/kumiko-renderer/web";
import { render } from "@testing-library/react";
import type { ReactNode } from "react";
import { PAT_FEATURE_I18N } from "../i18n.ts";

const APP_TEXTS = {
  "app.incidents": { en: "Incidents" },
  "app.incidents.write.summary": { en: "view, report and close" },
  "app.monitors": { en: "Monitors" },
  "app.monitors.read": { en: "Monitors (read)" },
};

export function mount(ui: ReactNode, dispatcher: Dispatcher = createMockDispatcher()) {
  return render(
    <LocaleProvider
      resolver={createStaticLocaleResolver()}
      fallbackBundles={[translationsByLocaleFromKeys({ ...PAT_FEATURE_I18N, ...APP_TEXTS })]}
    >
      <PrimitivesProvider value={defaultPrimitives}>
        <NavProvider value={createStubNav()}>
          <DispatcherProvider dispatcher={dispatcher}>
            <LiveEventsProvider value={() => () => {}}>
              {ui}
              <LeaveGuardDialog />
            </LiveEventsProvider>
          </DispatcherProvider>
        </NavProvider>
      </PrimitivesProvider>
    </LocaleProvider>,
  );
}
