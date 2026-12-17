import { afterAll, afterEach, beforeAll, expect, onTestFinished, spyOn, test } from "bun:test";
import type { CustomScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import type { NativeStackNavigationOptions } from "@react-navigation/native-stack";
import { act } from "@testing-library/react";
import { Children, createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import type { AppSchema } from "../../app/feature-schema.ts";
import { useQuery } from "../../hooks/use-query.ts";
import { cleanup, fireEvent, render, screen } from "../../web/__tests__/test-utils.tsx";
import {
  activateNativeStack,
  deactivateNativeStack,
  mockNativeStack,
} from "../test-setup/native-stack-fake.ts";
import { mockSafeAreaContext } from "../test-setup/safe-area-mock.ts";

mockSafeAreaContext({ top: 0, left: 0, right: 0, bottom: 0 });

type ScreenElementProps = { readonly name: string } & Record<string, unknown>;

await import("../test-setup/react-native-web-alias.ts");
const { createNavigatorFactory, StackRouter, useNavigationBuilder } = await import(
  "@react-navigation/native"
);
const { Text } = await import("react-native");

const screenOptions: NativeStackNavigationOptions = {};

const { Screen: RoutedScreen } = createNavigatorFactory(RoutedNavigator)();
function RoutedNavigator({ children }: { readonly children: ReactNode }): ReactNode {
  const screens = Children.toArray(children)
    .filter((child): child is ReactElement<ScreenElementProps> => isValidElement(child))
    .map((child) => createElement(RoutedScreen, { ...child.props, key: child.props.name }));
  const { state, descriptors, NavigationContent } = useNavigationBuilder(StackRouter, {
    children: screens,
    screenOptions,
  });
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

const { KumikoNativeApp } = await import("../kumiko-native-app.tsx");
const { SystemControlsContext } = await import("../system-controls.ts");

const SERVER = "https://srv.test";

const startScreen: CustomScreenDefinition = {
  id: "start",
  type: "custom",
  renderer: {},
  native: "implemented",
};
const SERVER_APP: AppSchema = {
  features: [
    {
      featureName: "field",
      entities: {},
      screens: [startScreen],
      navs: [{ id: "start", label: "Start", screen: "start", order: 1 }],
    },
  ],
};

function NotesPage(): ReactNode {
  const { data } = useQuery<{ readonly owner: string }>("field:query:notes", {});
  return <Text testID="notes">{data === null ? "no data" : `notes of ${data.owner}`}</Text>;
}

let fetchSpy: { readonly mockRestore: () => void } | undefined;
afterEach(() => {
  cleanup();
  fetchSpy?.mockRestore();
  fetchSpy = undefined;
});

function server(state: { online: boolean }): void {
  const answer = async (input: RequestInfo | URL): Promise<Response> => {
    if (String(input) === `${SERVER}/api/schema`) return Response.json(SERVER_APP);
    if (!state.online) throw new TypeError("Network request failed");
    return Response.json({ isSuccess: true, data: { owner: "Alpha" } });
  };
  fetchSpy = spyOn(globalThis, "fetch").mockImplementation(
    Object.assign(answer, { preconnect: fetch.preconnect }),
  );
}

function app(userId: string): ReactElement {
  return (
    <SystemControlsContext value={{}}>
      <KumikoNativeApp
        serverUrl={SERVER}
        getToken={() => "tok"}
        user={{ id: userId, roles: ["Admin"] }}
        onSessionEnded={() => {}}
        locale="en"
        customScreens={{ start: NotesPage }}
      />
    </SystemControlsContext>
  );
}

test("another user on the same device never sees the answers the first one loaded", async () => {
  const originalViewport = Object.getOwnPropertyDescriptor(window, "visualViewport");
  onTestFinished(() => {
    Reflect.deleteProperty(window, "visualViewport");
    if (originalViewport !== undefined) {
      Object.defineProperty(window, "visualViewport", originalViewport);
    }
  });
  Object.defineProperty(window, "visualViewport", {
    configurable: true,
    value: { width: 400, height: 800, scale: 1 },
  });
  act(() => {
    window.dispatchEvent(new Event("resize"));
  });
  const state = { online: true };
  server(state);
  const view = render(app("u-1"));
  fireEvent.click(await screen.findByText("Start"));
  expect((await screen.findByTestId("notes")).textContent).toBe("notes of Alpha");

  state.online = false;
  view.rerender(app("u-2"));
  fireEvent.click(await screen.findByText("Start"));

  expect((await screen.findByTestId("notes")).textContent).toBe("no data");
  expect(screen.queryByText("notes of Alpha")).toBeNull();
});
