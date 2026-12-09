import { afterEach, describe, expect, test } from "bun:test";
import type { ReactElement } from "react";
import type { FeatureSchema } from "../../app/feature-schema.ts";
import type { NavApi, NavTarget } from "../../app/nav.tsx";
import { createStaticLocaleResolver, LocaleProvider } from "../../i18n.tsx";
import { AppFeaturesProvider, NavProvider, UserRolesProvider } from "../../index.ts";
import { cleanup, fireEvent, render, screen } from "../../web/__tests__/test-utils.tsx";
import { mockSafeAreaContext } from "../test-setup/safe-area-mock.ts";

mockSafeAreaContext({ top: 0, left: 0, right: 0, bottom: 0 });

await import("../test-setup/react-native-web-alias.ts");
const { AccountPage } = await import("../account-page.tsx");
const { AccountContext } = await import("../account-context.ts");
type AccountEntry = import("../account-context.ts").AccountEntry;

afterEach(cleanup);

const gated: FeatureSchema = {
  featureName: "demo",
  entities: {},
  screens: [
    { id: "demo:screen:profile", type: "dashboard", panels: [] },
    { id: "demo:screen:privacy-center", type: "dashboard", panels: [] },
    {
      id: "demo:screen:admin-only",
      type: "dashboard",
      panels: [],
      access: { roles: ["Admin"] },
    },
  ],
  navs: [],
};

function page(
  entries: readonly AccountEntry[],
  navigations: NavTarget[],
  roles: readonly string[] = [],
): ReactElement {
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
          <AppFeaturesProvider features={[gated]}>
            <UserRolesProvider roles={roles}>
              <AccountPage />
            </UserRolesProvider>
          </AppFeaturesProvider>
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

  test("an entry whose screen the user may not open is left out", () => {
    const entries = [
      { screenId: "profile", label: "Profile" },
      { screenId: "admin-only", label: "Admin" },
    ];
    const { unmount } = render(page(entries, [], ["User"]));
    screen.getByTestId("account-entry-profile");
    expect(screen.queryByTestId("account-entry-admin-only")).toBeNull();
    unmount();
    render(page(entries, [], ["Admin"]));
    screen.getByTestId("account-entry-admin-only");
  });

  test("without entries the page has no entry group", () => {
    render(page([], []));
    expect(screen.queryByTestId("account-entries")).toBeNull();
    screen.getByTestId("sign-out");
  });
});
