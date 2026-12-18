import { afterEach, describe, expect, spyOn, test } from "bun:test";
import type { ReactElement } from "react";
import type { FeatureSchema } from "../../app/feature-schema.ts";
import type { NavApi, NavTarget } from "../../app/nav.tsx";
import { DispatcherProvider } from "../../context/dispatcher-context.tsx";
import { createStaticLocaleResolver, LocaleProvider } from "../../i18n.tsx";
import { AppFeaturesProvider, NavProvider, UserRolesProvider } from "../../index.ts";
import { createMockDispatcher } from "../../testing.ts";
import { cleanup, fireEvent, render, screen, waitFor } from "../../web/__tests__/test-utils.tsx";
import { mockSafeAreaContext } from "../test-setup/safe-area-mock.ts";

mockSafeAreaContext({ top: 0, left: 0, right: 0, bottom: 0 });

await import("../test-setup/react-native-web-alias.ts");
const { AccountPage } = await import("../account-page.tsx");
const { Platform } = await import("react-native");
const { AndroidDialogHost } = await import("../android-dialog.tsx");
const { AccountContext } = await import("../account-context.ts");
const { ScreenHeaderContext } = await import("../screen-header.ts");
const { kumikoDefaultTranslations } = await import("../../i18n-defaults.ts");
const { ActionSheetPresenterContext } = await import("../row-action-sheet.ts");
type AccountEntry = import("../account-context.ts").AccountEntry;
type ContextValue = import("../account-context.ts").AccountContextValue;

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
  extra: Partial<ContextValue> = {},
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
    <LocaleProvider
      resolver={createStaticLocaleResolver()}
      fallbackBundles={[kumikoDefaultTranslations]}
    >
      <NavProvider value={nav}>
        <AccountContext
          value={{
            user: { id: "u-1", roles: [] },
            workspaceChoice: undefined,
            entries,
            onSignOut: () => {},
            ...extra,
          }}
        >
          <DispatcherProvider dispatcher={createMockDispatcher()}>
            <AppFeaturesProvider features={[gated]}>
              <UserRolesProvider roles={roles}>
                <AccountPage />
              </UserRolesProvider>
            </AppFeaturesProvider>
          </DispatcherProvider>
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

  test("on iOS sign-out asks through the action sheet first and signs out only on confirm", () => {
    const originalOs = Platform.OS;
    Object.defineProperty(Platform, "OS", { value: "ios", configurable: true });
    try {
      const signedOut: string[] = [];
      const sheets: { title?: string; options: string[]; onSelect: (index: number) => void }[] = [];
      render(
        <ActionSheetPresenterContext
          value={(options, onSelect) =>
            sheets.push({ title: options.title, options: options.options, onSelect })
          }
        >
          <AccountContext
            value={{
              user: { id: "u-1", roles: [] },
              workspaceChoice: undefined,
              entries: [],
              onSignOut: () => signedOut.push("out"),
            }}
          >
            <LocaleProvider resolver={createStaticLocaleResolver()}>
              <UserRolesProvider roles={[]}>
                <AccountPage />
              </UserRolesProvider>
            </LocaleProvider>
          </AccountContext>
        </ActionSheetPresenterContext>,
      );
      fireEvent.click(screen.getByTestId("sign-out"));
      expect(signedOut).toEqual([]);
      expect(sheets[0]?.title).toBe("kumiko.native.signOut.question");
      expect(sheets[0]?.options).toEqual(["kumiko.native.signOut", "kumiko.actions.cancel"]);
      sheets[0]?.onSelect(1);
      expect(signedOut).toEqual([]);
      sheets[0]?.onSelect(0);
      expect(signedOut).toEqual(["out"]);
    } finally {
      Object.defineProperty(Platform, "OS", { value: originalOs, configurable: true });
    }
  });

  test("on Android sign-out opens a Material dialog titled as a question, without a message line", () => {
    const originalOs = Platform.OS;
    Object.defineProperty(Platform, "OS", { value: "android", configurable: true });
    try {
      const signedOut: string[] = [];
      render(
        <AccountContext
          value={{
            user: { id: "u-1", roles: [] },
            workspaceChoice: undefined,
            entries: [],
            onSignOut: () => signedOut.push("out"),
          }}
        >
          <LocaleProvider resolver={createStaticLocaleResolver()}>
            <UserRolesProvider roles={[]}>
              <AccountPage />
              <AndroidDialogHost />
            </UserRolesProvider>
          </LocaleProvider>
        </AccountContext>,
      );
      fireEvent.click(screen.getByTestId("sign-out"));
      const dialog = screen.getByTestId("android-dialog");
      expect(dialog.textContent).toBe(
        "kumiko.native.signOut.questionkumiko.actions.cancelkumiko.native.signOut",
      );
      expect(signedOut).toEqual([]);
    } finally {
      Object.defineProperty(Platform, "OS", { value: originalOs, configurable: true });
    }
  });

  test("without entries the page has no entry group", () => {
    render(page([], []));
    expect(screen.queryByTestId("account-entries")).toBeNull();
    screen.getByTestId("sign-out");
  });
});

describe("account page change password", () => {
  const withEmail: Partial<ContextValue> = {
    user: { id: "u-1", roles: [], email: "ada@example.com" },
    serverUrl: "https://srv.test",
  };

  test("the row does not depend on the mailed reset; Forgot password does", () => {
    render(page([], [], [], { user: withEmail.user }));
    expect(screen.queryByTestId("account-change-password")).toBeNull();
    cleanup();
    render(page([], [], [], { user: withEmail.user, accountActions: { changePassword: true } }));
    screen.getByTestId("account-change-password");
    fireEvent.click(screen.getByTestId("account-change-password"));
    expect(screen.queryByTestId("change-password-forgot")).toBeNull();
    cleanup();
    render(
      page([], [], [], { serverUrl: "https://srv.test", accountActions: { resetPassword: true } }),
    );
    fireEvent.click(screen.getByTestId("account-change-password"));
    expect(screen.queryByTestId("change-password-forgot")).toBeNull();
  });

  test("it opens the change page; Forgot password leads to the reset page with the account address", () => {
    render(page([], [], [], { ...withEmail, accountActions: { resetPassword: true } }));
    fireEvent.click(screen.getByTestId("account-change-password"));
    expect(screen.queryByTestId("email-request-email")).toBeNull();
    expect(screen.getByTestId("change-password-forgot").textContent).toBe("Forgot password?");

    fireEvent.click(screen.getByTestId("change-password-forgot"));
    expect(screen.getByTestId("email-request-email")).toHaveProperty("value", "ada@example.com");
    expect(screen.getByTestId("email-request-back").textContent).toBe("Back");

    fireEvent.click(screen.getByTestId("email-request-back"));
    expect(screen.queryByTestId("email-request-email")).toBeNull();
    fireEvent.click(screen.getByTestId("change-password-back"));
    expect(screen.getByTestId("account-change-password").textContent).toContain("Change password");
  });

  test("the confirmation to a signed-in user does not promise a sign-in in the app", async () => {
    const fetchSpy = spyOn(globalThis, "fetch").mockImplementation(
      Object.assign(
        async () => new Response(JSON.stringify({ isSuccess: true }), { status: 200 }),
        { preconnect: fetch.preconnect },
      ),
    );
    try {
      render(page([], [], [], { ...withEmail, accountActions: { resetPassword: true } }));
      fireEvent.click(screen.getByTestId("account-change-password"));
      fireEvent.click(screen.getByTestId("change-password-forgot"));
      fireEvent.click(screen.getByTestId("email-request-submit"));

      const sent = await waitFor(() => screen.getByTestId("email-request-sent"));
      expect(sent.textContent).toContain("ada@example.com");
      expect(sent.textContent).toContain("where the new password is set");
      expect(sent.textContent).not.toContain("signing in continues");
    } finally {
      fetchSpy.mockRestore();
    }
  });

  test("under a screen header without a page below the subpage names itself there, repeats no title and keeps its back link", () => {
    const titles: string[] = [];
    render(
      <ScreenHeaderContext
        value={{
          setSpec: () => {},
          enableLargeTitle: () => {},
          setTitle: (title) => titles.push(title),
        }}
      >
        {page([], [], [], { ...withEmail, accountActions: { resetPassword: true } })}
      </ScreenHeaderContext>,
    );
    fireEvent.click(screen.getByTestId("account-change-password"));
    expect(titles).toEqual(["Change password"]);
    screen.getByTestId("change-password-back");
    expect(screen.queryByRole("heading")).toBeNull();

    fireEvent.click(screen.getByTestId("change-password-forgot"));
    expect(titles).toEqual(["Change password", "Reset password"]);

    fireEvent.click(screen.getByTestId("email-request-back"));
    expect(titles.at(-1)).toBe("Change password");
  });

  test("the large title is asked for in the iPhone system look only", () => {
    const originalOs = Platform.OS;
    const seen: Record<string, number> = {};
    const header = (key: string) => ({
      setSpec: () => {},
      enableLargeTitle: () => {
        seen[key] = (seen[key] ?? 0) + 1;
      },
      setTitle: () => {},
    });
    try {
      for (const os of ["ios", "android"] as const) {
        Object.defineProperty(Platform, "OS", { value: os, configurable: true });
        render(
          <ScreenHeaderContext value={header(os)}>
            {page([], [], [], withEmail)}
          </ScreenHeaderContext>,
        );
        cleanup();
      }
    } finally {
      Object.defineProperty(Platform, "OS", { value: originalOs, configurable: true });
    }
    expect(seen["ios"]).toBeGreaterThan(0);
    expect(seen["android"]).toBeUndefined();
  });
});
