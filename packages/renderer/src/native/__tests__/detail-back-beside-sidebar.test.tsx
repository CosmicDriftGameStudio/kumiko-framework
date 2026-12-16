import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import type { ProjectionListScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import type { NavigationHelpers, ParamListBase } from "@react-navigation/native";
import type { NativeStackNavigationOptions } from "@react-navigation/native-stack";
import { act } from "@testing-library/react";
import { Children, createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import type { FeatureSchema } from "../../app/feature-schema.ts";
import { createStaticLocaleResolver, LocaleProvider } from "../../i18n.tsx";
import {
  AppFeaturesProvider,
  DispatcherProvider,
  PrimitivesProvider,
  UserRolesProvider,
} from "../../index.ts";
import {
  cleanup,
  createMockDispatcher,
  fireEvent,
  render,
  screen,
  waitFor,
} from "../../web/__tests__/test-utils.tsx";
import type { NativeSystemControls } from "../system-controls.ts";
import {
  activateNativeStack,
  deactivateNativeStack,
  mockNativeStack,
} from "../test-setup/native-stack-fake.ts";
import { mockSafeAreaContext } from "../test-setup/safe-area-mock.ts";

mockSafeAreaContext({ top: 0, left: 0, right: 0, bottom: 20 });

type ScreenElementProps = { readonly name: string } & Record<string, unknown>;

await import("../test-setup/react-native-web-alias.ts");
const { createNavigatorFactory, StackActions, StackRouter, useNavigationBuilder } = await import(
  "@react-navigation/native"
);

const screenOptions: NativeStackNavigationOptions = {};
let activeNavigation: NavigationHelpers<ParamListBase> | undefined;
let topOptions: NativeStackNavigationOptions = {};

// A real stack router (so initial state, keys and back work) that shows only the top page, like the native stack's visible page.
const { Screen: RoutedScreen } = createNavigatorFactory(RoutedNavigator)();
function RoutedNavigator({ children }: { readonly children: ReactNode }): ReactNode {
  const screens = Children.toArray(children)
    .filter((child): child is ReactElement<ScreenElementProps> => isValidElement(child))
    .map((child) => createElement(RoutedScreen, { ...child.props, key: child.props.name }));
  const { state, descriptors, navigation, NavigationContent } = useNavigationBuilder(StackRouter, {
    children: screens,
    screenOptions,
  });
  activeNavigation = navigation;
  const top = state.routes[state.index];
  topOptions = top === undefined ? {} : (descriptors[top.key]?.options ?? {});
  return (
    <NavigationContent>
      {top === undefined ? null : descriptors[top.key]?.render()}
    </NavigationContent>
  );
}

function FakeStackScreen(): ReactNode {
  return null;
}
mockNativeStack();
beforeAll(() => activateNativeStack({ Navigator: RoutedNavigator, Screen: FakeStackScreen }));
afterAll(deactivateNativeStack);

const { NativeShell } = await import("../native-shell.tsx");
const { GapBoardContext } = await import("../shell-shared.ts");
const { createGapBoard } = await import("../gaps.ts");
const { createNativePrimitives } = await import("../primitives.tsx");
const { SystemControlsContext } = await import("../system-controls.ts");
const { NativeDashboardBody } = await import("../dashboard-body.tsx");
const { DashboardBodyProvider } = await import("../../index.ts");

const NARROW = 400;
const WIDE = 1024;

const originalVisualViewport = Object.getOwnPropertyDescriptor(window, "visualViewport");
function setWindowWidth(width: number): void {
  Object.defineProperty(window, "visualViewport", {
    configurable: true,
    value: { width, height: 800, scale: 1 },
  });
  act(() => {
    window.dispatchEvent(new Event("resize"));
  });
}

afterEach(() => {
  cleanup();
  activeNavigation = undefined;
  topOptions = {};
  if (originalVisualViewport === undefined) {
    Reflect.deleteProperty(window, "visualViewport");
  } else {
    Object.defineProperty(window, "visualViewport", originalVisualViewport);
  }
  // react-native-web keeps the last size until the next resize; later files must see the real window again.
  window.dispatchEvent(new Event("resize"));
});

const tickets: ProjectionListScreenDefinition = {
  id: "tickets",
  type: "projectionList",
  query: "ops:query:tickets",
  columns: ["title"],
};
const notes: ProjectionListScreenDefinition = {
  id: "notes",
  type: "projectionList",
  query: "ops:query:notes",
  columns: ["title"],
};
const archive: ProjectionListScreenDefinition = {
  id: "archive",
  type: "projectionList",
  query: "ops:query:notes",
  columns: ["title"],
};

const feature: FeatureSchema = {
  featureName: "ops",
  entities: {},
  screens: [tickets, notes, archive],
  navs: [
    { id: "tickets", label: "Tickets", screen: "tickets", order: 1 },
    { id: "notes", label: "Notes", screen: "notes", order: 2 },
  ],
};

const dispatcher = createMockDispatcher({
  query: async (qn: string) => ({
    isSuccess: true,
    data: {
      rows:
        qn === "ops:query:tickets"
          ? [{ id: "t1", title: "Ticket one" }]
          : [{ id: "n1", title: "Note one" }],
      nextCursor: null,
      total: 1,
    },
  }),
});

function shell(
  controls: NativeSystemControls = {},
  hiddenScreens?: readonly string[],
  accountActions?: { readonly resetPassword?: boolean },
): ReactElement {
  return (
    <LocaleProvider resolver={createStaticLocaleResolver()}>
      <PrimitivesProvider value={createNativePrimitives()}>
        <AppFeaturesProvider features={[feature]}>
          <DispatcherProvider dispatcher={dispatcher}>
            <UserRolesProvider roles={["admin"]}>
              <GapBoardContext value={createGapBoard()}>
                <SystemControlsContext value={controls}>
                  <DashboardBodyProvider value={NativeDashboardBody}>
                    <NativeShell
                      app={{ features: [feature] }}
                      user={{
                        id: "u-1",
                        roles: ["admin"],
                        displayName: "Ada",
                        email: "a@example.test",
                      }}
                      showGaps={false}
                      appName="Ops"
                      {...(hiddenScreens !== undefined && { hiddenScreens })}
                      {...(accountActions !== undefined && { accountActions })}
                      onSignOut={() => {}}
                    />
                  </DashboardBodyProvider>
                </SystemControlsContext>
              </GapBoardContext>
            </UserRolesProvider>
          </DispatcherProvider>
        </AppFeaturesProvider>
      </PrimitivesProvider>
    </LocaleProvider>
  );
}

function navigation(): NavigationHelpers<ParamListBase> {
  if (activeNavigation === undefined) throw new Error("no navigation mounted");
  return activeNavigation;
}

function pushScreen(
  screenId: string,
  entityId?: string,
  searchParams?: Readonly<Record<string, string>>,
): void {
  act(() => {
    navigation().dispatch(
      StackActions.push("screen", {
        screenId,
        ...(entityId !== undefined && { entityId }),
        ...(searchParams !== undefined && { searchParams }),
      }),
    );
  });
}

let foldSystemSidebar: ((visible: boolean) => void) | undefined;
function RecordingSplit({
  sidebar,
  detail,
  onSidebarVisibleChange,
}: {
  readonly sidebar: ReactNode;
  readonly detail: ReactNode;
  readonly onSidebarVisibleChange?: ((visible: boolean) => void) | undefined;
}): ReactNode {
  foldSystemSidebar = onSidebarVisibleChange;
  return (
    <div>
      {sidebar}
      {detail}
    </div>
  );
}

describe("back arrow of the detail column", () => {
  test("a page the sidebar lists has no back arrow while the sidebar is shown", async () => {
    setWindowWidth(WIDE);
    render(shell());
    await waitFor(() => screen.getByText("Ticket one"));
    pushScreen("notes");
    await waitFor(() => screen.getByText("Note one"));
    expect(topOptions.headerBackVisible).toBe(false);
  });

  test("a deeper page the sidebar does not list keeps the back arrow", async () => {
    setWindowWidth(WIDE);
    render(shell());
    await waitFor(() => screen.getByText("Ticket one"));
    pushScreen("archive");
    await waitFor(() => screen.getByText("Note one"));
    expect(topOptions.headerBackVisible).not.toBe(false);
  });

  // The account page keeps its arrow: its password subpages reuse the page's header back as their only way out.
  test("the account page keeps the back arrow, the sidebar row breaks the mail after @", async () => {
    setWindowWidth(WIDE);
    render(shell());
    await waitFor(() => screen.getByText("Ticket one"));
    pushScreen("__account");
    await waitFor(() => screen.getByText("a@example.test"));
    expect(screen.getByTestId("account-row").textContent).toContain("a@\u200Bexample.test");
    expect(topOptions.headerBackVisible).not.toBe(false);
  });

  test("the password page under the account row keeps a way back", async () => {
    setWindowWidth(WIDE);
    render(shell({}, undefined, { resetPassword: true }));
    await waitFor(() => screen.getByText("Ticket one"));
    fireEvent.click(screen.getByTestId("account-row"));
    fireEvent.click(await waitFor(() => screen.getByTestId("account-change-password")));
    await waitFor(() => screen.getByTestId("change-password-page"));
    const headerBack = topOptions.headerBackVisible !== false && navigation().canGoBack();
    expect(headerBack || screen.queryByTestId("change-password-back") !== null).toBe(true);
  });

  test("the password page above a page below relies on the header arrow alone", async () => {
    setWindowWidth(WIDE);
    render(shell({}, undefined, { resetPassword: true }));
    await waitFor(() => screen.getByText("Ticket one"));
    pushScreen("__account");
    fireEvent.click(await waitFor(() => screen.getByTestId("account-change-password")));
    await waitFor(() => screen.getByTestId("change-password-page"));
    expect(topOptions.headerBackVisible).not.toBe(false);
    expect(screen.queryByTestId("change-password-back")).toBeNull();
  });

  test("a folded sidebar brings the back arrow back", async () => {
    setWindowWidth(WIDE);
    render(shell());
    await waitFor(() => screen.getByText("Ticket one"));
    pushScreen("notes");
    await waitFor(() => screen.getByText("Note one"));
    fireEvent.click(screen.getByTestId("sidebar-toggle"));
    await waitFor(() => expect(topOptions.headerBackVisible).not.toBe(false));
    fireEvent.click(screen.getByTestId("sidebar-toggle"));
    await waitFor(() => expect(topOptions.headerBackVisible).toBe(false));
  });

  test("a filtered version of a listed page keeps the back arrow", async () => {
    setWindowWidth(WIDE);
    render(shell());
    await waitFor(() => screen.getByText("Ticket one"));
    pushScreen("notes", undefined, { status: "open" });
    await waitFor(() => screen.getByText("Note one"));
    expect(topOptions.headerBackVisible).not.toBe(false);
  });

  test("the narrow layout keeps the back arrow", async () => {
    setWindowWidth(NARROW);
    render(shell());
    pushScreen("notes");
    await waitFor(() => screen.getByText("Note one"));
    expect(topOptions.headerBackVisible).not.toBe(false);
  });

  test("a screen hidden from the menu keeps the back arrow", async () => {
    setWindowWidth(WIDE);
    render(shell({}, ["ops:screen:notes"]));
    await waitFor(() => screen.getByText("Ticket one"));
    pushScreen("notes");
    await waitFor(() => screen.getByText("Note one"));
    expect(topOptions.headerBackVisible).not.toBe(false);
  });

  test("a record page of a listed screen keeps the back arrow", async () => {
    setWindowWidth(WIDE);
    render(shell());
    await waitFor(() => screen.getByText("Ticket one"));
    pushScreen("notes", "n1");
    await waitFor(() => screen.getByText("Note one"));
    expect(topOptions.headerBackVisible).not.toBe(false);
  });

  test("a system sidebar that folds away brings the back arrow back", async () => {
    setWindowWidth(WIDE);
    render(shell({ Split: RecordingSplit }));
    await waitFor(() => screen.getByText("Ticket one"));
    pushScreen("notes");
    await waitFor(() => expect(topOptions.headerBackVisible).toBe(false));
    act(() => foldSystemSidebar?.(false));
    await waitFor(() => expect(topOptions.headerBackVisible).not.toBe(false));
    act(() => foldSystemSidebar?.(true));
    await waitFor(() => expect(topOptions.headerBackVisible).toBe(false));
  });

  test("a listed page opened from a record page keeps the back arrow", async () => {
    setWindowWidth(WIDE);
    render(shell());
    await waitFor(() => screen.getByText("Ticket one"));
    pushScreen("tickets", "t1");
    pushScreen("notes");
    await waitFor(() => screen.getByText("Note one"));
    expect(topOptions.headerBackVisible).not.toBe(false);
  });

  test("a listed page opened from a filtered listed page keeps the back arrow", async () => {
    setWindowWidth(WIDE);
    render(shell());
    await waitFor(() => screen.getByText("Ticket one"));
    pushScreen("tickets", undefined, { status: "open" });
    pushScreen("notes");
    await waitFor(() => screen.getByText("Note one"));
    expect(topOptions.headerBackVisible).not.toBe(false);
  });
});
