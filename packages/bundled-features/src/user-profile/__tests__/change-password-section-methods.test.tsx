import { describe, expect, mock, test } from "bun:test";
import {
  createStaticLocaleResolver,
  DispatcherProvider,
  kumikoDefaultTranslations,
  type LiveEventSubscriber,
  LiveEventsProvider,
  LocaleProvider,
  PrimitivesProvider,
  TokensProvider,
} from "@cosmicdrift/kumiko-renderer";
import { createMockDispatcher } from "@cosmicdrift/kumiko-renderer/testing";
import { defaultPrimitives, defaultTokens } from "@cosmicdrift/kumiko-renderer/web";
import { render, waitFor } from "@testing-library/react";
import { AuthQueries } from "../../auth-email-password/web/constants.ts";
import { defaultTranslations } from "../web/i18n.ts";
import { ChangePasswordSection } from "../web/profile-screen.tsx";

const stubLiveEvents: LiveEventSubscriber = () => () => {};
const stubTokens = {
  tokens: defaultTokens,
  mode: "light" as const,
  setMode: () => {},
  toggleMode: () => {},
};

function renderSection(loginMethods: readonly string[]) {
  const queried: string[] = [];
  const reportEmpty = mock((_empty: boolean): void => {});
  const dispatcher = createMockDispatcher({
    write: async () => ({ isSuccess: true, data: {} }),
    query: async (type: string) => {
      queried.push(type);
      return {
        isSuccess: true,
        data: { passwordReset: false, accountUnlock: false, loginMethods },
      };
    },
    batch: async () => ({ isSuccess: true, results: [] }),
  });
  const view = render(
    <TokensProvider value={stubTokens}>
      <LocaleProvider
        resolver={createStaticLocaleResolver()}
        fallbackBundles={[defaultTranslations, kumikoDefaultTranslations]}
      >
        <PrimitivesProvider value={defaultPrimitives}>
          <LiveEventsProvider value={stubLiveEvents}>
            <DispatcherProvider dispatcher={dispatcher}>
              <ChangePasswordSection reportEmpty={reportEmpty} />
            </DispatcherProvider>
          </LiveEventsProvider>
        </PrimitivesProvider>
      </LocaleProvider>
    </TokensProvider>,
  );
  return { view, queried, reportEmpty };
}

describe("ChangePasswordSection follows the server's login methods", () => {
  test("shows the form when password login is offered", async () => {
    const { view, queried } = renderSection(["password", "code"]);
    await waitFor(() => expect(queried).toContain(AuthQueries.loginOptions));
    await waitFor(() => expect(view.queryByTestId("profile-password")).not.toBeNull());
  });

  test("renders nothing and reports the section empty when password login is off", async () => {
    const { view, queried, reportEmpty } = renderSection(["code"]);
    await waitFor(() => expect(queried).toContain(AuthQueries.loginOptions));
    await waitFor(() => expect(reportEmpty).toHaveBeenCalledWith(true));
    expect(view.queryByTestId("profile-password")).toBeNull();
  });

  test("does not report empty when password login is offered", async () => {
    const { view, queried, reportEmpty } = renderSection(["password"]);
    await waitFor(() => expect(queried).toContain(AuthQueries.loginOptions));
    await waitFor(() => expect(view.queryByTestId("profile-password")).not.toBeNull());
    expect(reportEmpty).not.toHaveBeenCalled();
  });
});
