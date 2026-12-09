import { afterEach, describe, expect, test } from "bun:test";
import type { ReactElement } from "react";
import type { NavApi, NavTarget } from "../../app/nav.tsx";
import { createStaticLocaleResolver, LocaleProvider } from "../../i18n.tsx";
import { NavProvider } from "../../index.ts";
import { cleanup, fireEvent, render, screen } from "../../web/__tests__/test-utils.tsx";
import { mockSafeAreaContext } from "../test-setup/safe-area-mock.ts";

mockSafeAreaContext({ top: 0, left: 0, right: 0, bottom: 0 });

await import("../test-setup/react-native-web-alias.ts");
const { AccountPage } = await import("../account-page.tsx");
const { AccountContext } = await import("../account-context.ts");
type AccountEntry = import("../account-context.ts").AccountEntry;

afterEach(cleanup);

function page(entries: readonly AccountEntry[], navigations: NavTarget[]): ReactElement {
  const nav: NavApi = {
    route: undefined,
    navigate: (target) => {
      navigations.push(target);
    },
    replace: () => {},
    hrefFor: () => "",
    searchParams: {},
    setSearchParams: () => {},
  };
  return (
    <LocaleProvider resolver={createStaticLocaleResolver()}>
      <NavProvider value={nav}>
        <AccountContext
          value={{
            user: { id: "u-1", roles: [] },
            workspaceChoice: undefined,
            entries,
            onSignOut: () => {},
          }}
        >
          <AccountPage />
        </AccountContext>
      </NavProvider>
    </LocaleProvider>
  );
}

describe("account page entries", () => {
  test("the entries the app names sit above sign-out and open their screen", () => {
    const navigations: NavTarget[] = [];
    render(
      page(
        [
          { screenId: "profile", label: "Profile" },
          { screenId: "privacy-center", label: "Privacy" },
        ],
        navigations,
      ),
    );
    screen.getByText("Profile");
    screen.getByText("Privacy");
    fireEvent.click(screen.getByTestId("account-entry-privacy-center"));
    expect(navigations).toEqual([{ screenId: "privacy-center" }]);
    screen.getByTestId("sign-out");
  });

  test("without entries the page has no entry group", () => {
    render(page([], []));
    expect(screen.queryByTestId("account-entries")).toBeNull();
    screen.getByTestId("sign-out");
  });
});
