import { afterEach, describe, expect, test } from "bun:test";
import type { ReactElement } from "react";
import type { FeatureSchema } from "../../app/feature-schema.ts";
import type { NavNode } from "../../headless/index.ts";
import { createStaticLocaleResolver, LocaleProvider } from "../../i18n.tsx";
import { AppFeaturesProvider, DispatcherProvider, type NavApi, NavProvider } from "../../index.ts";
import {
  cleanup,
  createMockDispatcher,
  render,
  screen,
  within,
} from "../../web/__tests__/test-utils.tsx";
import { mockSafeAreaContext } from "../test-setup/safe-area-mock.ts";

mockSafeAreaContext({ top: 0, left: 0, right: 0, bottom: 20 });

await import("../test-setup/react-native-web-alias.ts");
const { HomeList } = await import("../native-home.tsx");
const { SidebarLookContext } = await import("../home-parts.tsx");
const { GapBoardContext } = await import("../shell-shared.ts");
const { createGapBoard } = await import("../gaps.ts");
const { kumikoDefaultTranslations } = await import("../../i18n-defaults.ts");
const { ScreenHeaderContext } = await import("../screen-header.ts");
const { webAddressOf, webOnlyScreenIdsOf, WebOnlyScreensContext } = await import(
  "../custom-screen-web.ts"
);

afterEach(cleanup);

const feature: FeatureSchema = {
  featureName: "ops",
  entities: {},
  screens: [
    { id: "print", type: "custom", renderer: { react: "stub" } },
    { id: "native-print", type: "custom", renderer: { react: "stub" } },
  ],
  navs: [
    { id: "print", label: "Print", screen: "print", order: 1 },
    { id: "native-print", label: "Native print", screen: "native-print", order: 2 },
  ],
};

function node(id: string, label: string): NavNode {
  return {
    qualifiedName: `ops:nav:${id}`,
    label,
    screen: `ops:screen:${id}`,
    order: 0,
    children: [],
  };
}
const nodes = [node("print", "Print"), node("native-print", "Native print")];

const nav: NavApi = {
  route: undefined,
  navigate: () => {},
  replace: () => {},
  hrefFor: () => "",
  searchParams: {},
  setSearchParams: () => {},
};

function startPage(webOnly: ReadonlySet<string>, sidebar: boolean): ReactElement {
  return (
    <LocaleProvider
      resolver={createStaticLocaleResolver()}
      fallbackBundles={[kumikoDefaultTranslations]}
    >
      <AppFeaturesProvider features={[feature]}>
        <NavProvider value={nav}>
          <DispatcherProvider dispatcher={createMockDispatcher({})}>
            <GapBoardContext value={createGapBoard()}>
              <ScreenHeaderContext
                value={{ setSpec: () => {}, enableLargeTitle: () => {}, setTitle: () => {} }}
              >
                <WebOnlyScreensContext value={webOnly}>
                  <SidebarLookContext value={sidebar}>
                    <HomeList nodes={nodes} features={[feature]} homeDashboard={undefined} />
                  </SidebarLookContext>
                </WebOnlyScreensContext>
              </ScreenHeaderContext>
            </GapBoardContext>
          </DispatcherProvider>
        </NavProvider>
      </AppFeaturesProvider>
    </LocaleProvider>
  );
}

describe.each([
  ["start page", false],
  ["sidebar", true],
])("web-only hint on the %s", (_name, sidebar) => {
  test("a screen without a native component says it is on the web, one with a component does not", () => {
    const webOnly = webOnlyScreenIdsOf([feature], { "native-print": () => null });
    expect([...webOnly]).toEqual(["print"]);
    render(startPage(webOnly, sidebar));
    const hint = within(screen.getByTestId("nav-ops:nav:print")).getByTestId("home-in-web");
    expect(hint.textContent).toBe("On the web");
    expect(
      within(screen.getByTestId("nav-ops:nav:native-print")).queryByTestId("home-in-web"),
    ).toBeNull();
  });
});

describe("webAddressOf", () => {
  const screenId = "ops:screen:print";

  test("without a workspace the short id follows the base", () => {
    expect(webAddressOf({ webBaseUrl: "https://x.test", workspaceId: undefined, screenId })).toBe(
      "https://x.test/print",
    );
  });

  test("with a workspace its id sits between base and screen", () => {
    expect(webAddressOf({ webBaseUrl: "https://x.test", workspaceId: "w1", screenId })).toBe(
      "https://x.test/w1/print",
    );
  });

  test("a base path of the web app stays in front, a trailing slash does not double", () => {
    expect(
      webAddressOf({ webBaseUrl: "https://x.test/app/", workspaceId: undefined, screenId }),
    ).toBe("https://x.test/app/print");
    expect(webAddressOf({ webBaseUrl: "https://x.test/app", workspaceId: "w1", screenId })).toBe(
      "https://x.test/app/w1/print",
    );
  });
});
