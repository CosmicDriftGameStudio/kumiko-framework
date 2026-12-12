import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import type {
  EntityDefinition,
  EntityEditScreenDefinition,
  ProjectionListScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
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
const { NativeNavigation } = await import("../navigation.tsx");
const { GapBoardContext } = await import("../shell-shared.ts");
const { createGapBoard } = await import("../gaps.ts");
const { createNativePrimitives } = await import("../primitives.tsx");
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
  written.length = 0;
  if (originalVisualViewport === undefined) {
    Reflect.deleteProperty(window, "visualViewport");
  } else {
    Object.defineProperty(window, "visualViewport", originalVisualViewport);
  }
});

const entity = {
  fields: {
    title: { type: "text" },
    summary: { type: "text" },
    owner: { type: "text" },
  },
} as unknown as EntityDefinition;

const ticketEdit: EntityEditScreenDefinition = {
  id: "ticket-edit",
  type: "entityEdit",
  entity: "ticket",
  layout: { sections: [{ columns: 1, fields: ["title", "summary", "owner"] }] },
};

const tickets: ProjectionListScreenDefinition = {
  id: "tickets",
  type: "projectionList",
  query: "ops:query:tickets",
  columns: ["title"],
};

const feature: FeatureSchema = {
  featureName: "ops",
  entities: { ticket: entity },
  screens: [tickets, ticketEdit],
  navs: [{ id: "tickets", label: "Tickets", screen: "tickets", order: 1 }],
};

const SERVER_RECORD = {
  id: "t1",
  version: 3,
  title: "Server title",
  summary: "Server summary",
  owner: "Server owner",
};

const written: { readonly type: string; readonly payload: unknown }[] = [];
const dispatcher = createMockDispatcher({
  write: async (type: string, payload: unknown) => {
    written.push({ type, payload });
    return { isSuccess: true, data: {} };
  },
  query: async (qn: string) => {
    // The record arrives after the form page is on screen, as over a real network.
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    return qn === "ops:query:ticket:detail"
      ? { isSuccess: true, data: SERVER_RECORD }
      : { isSuccess: true, data: {} };
  },
});

function shell(): ReactElement {
  return (
    <LocaleProvider resolver={createStaticLocaleResolver()}>
      <PrimitivesProvider value={createNativePrimitives()}>
        <AppFeaturesProvider features={[feature]}>
          <DispatcherProvider dispatcher={dispatcher}>
            <UserRolesProvider roles={["admin"]}>
              <GapBoardContext value={createGapBoard()}>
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
                    onSignOut={() => {}}
                  />
                </DashboardBodyProvider>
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

function inputValues(): readonly string[] {
  return Array.from(document.querySelectorAll("input, textarea")).map((input) => {
    if (!(input instanceof HTMLInputElement || input instanceof HTMLTextAreaElement)) {
      throw new Error("not a text input");
    }
    return input.value;
  });
}

function inputWithValue(value: string): HTMLInputElement | HTMLTextAreaElement {
  const input = Array.from(document.querySelectorAll("input, textarea")).find(
    (candidate) =>
      (candidate instanceof HTMLInputElement || candidate instanceof HTMLTextAreaElement) &&
      candidate.value === value,
  );
  if (!(input instanceof HTMLInputElement || input instanceof HTMLTextAreaElement)) {
    throw new Error(`no input showing ${value}`);
  }
  return input;
}

const EDITED = ["Edited title", "Server summary", "Server owner"];

describe("an edit form with a loaded record", () => {
  test("keeps the server values and only the changed field across both layout switches, and submits just that change", async () => {
    setWindowWidth(NARROW);
    render(shell());
    act(() => {
      navigation().dispatch(
        StackActions.push("screen", { screenId: "ticket-edit", entityId: "t1" }),
      );
    });
    await waitFor(() =>
      expect(inputValues()).toEqual(["Server title", "Server summary", "Server owner"]),
    );

    fireEvent.change(inputWithValue("Server title"), { target: { value: "Edited title" } });
    await waitFor(() => expect(inputValues()).toEqual(EDITED));

    setWindowWidth(WIDE);
    await waitFor(() => screen.getByTestId("split-drawn"));
    await waitFor(() => expect(inputValues()).toEqual(EDITED));

    setWindowWidth(NARROW);
    await waitFor(() => expect(screen.queryByTestId("split-drawn")).toBeNull());
    await waitFor(() => expect(inputValues()).toEqual(EDITED));

    fireEvent.click(screen.getByTestId("render-edit-submit"));
    await waitFor(() => expect(written).toHaveLength(1));
    expect(written[0]).toEqual({
      type: "ops:write:ticket:update",
      payload: { id: "t1", version: 3, changes: { title: "Edited title" } },
    });
  });
});

describe("NativeNavigation", () => {
  test("reports the top screen on every stack change next to the whole stack", async () => {
    const topScreens: string[] = [];
    const stackSizes: number[] = [];
    render(
      <LocaleProvider resolver={createStaticLocaleResolver()}>
        <PrimitivesProvider value={createNativePrimitives()}>
          <NativeNavigation
            initialRoute={{ screenId: "tickets" }}
            features={[feature]}
            renderScreen={(route) => route.screenId}
            titleFor={(route) => route.screenId}
            onStackChange={(stack) => stackSizes.push(stack.length)}
            onTopScreenChange={(screenId) => topScreens.push(screenId)}
          />
        </PrimitivesProvider>
      </LocaleProvider>,
    );
    act(() => {
      navigation().dispatch(StackActions.push("screen", { screenId: "ticket-edit" }));
    });
    await waitFor(() => expect(topScreens.at(-1)).toBe("ticket-edit"));
    act(() => {
      navigation().goBack();
    });
    await waitFor(() => expect(topScreens.at(-1)).toBe("tickets"));
    expect(stackSizes.slice(-2)).toEqual([2, 1]);
  });
});
