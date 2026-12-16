import { afterAll, afterEach, beforeAll, describe, expect, spyOn, test } from "bun:test";
import type { CustomScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import type { NativeStackNavigationOptions } from "@react-navigation/native-stack";
import { act } from "@testing-library/react";
import {
  Children,
  createElement,
  isValidElement,
  type ReactElement,
  type ReactNode,
  useContext,
} from "react";
import type { AppSchema } from "../../app/feature-schema.ts";
import { cleanup, fireEvent, render, screen } from "../../web/__tests__/test-utils.tsx";
import type { NativeFileStore } from "../system-controls.ts";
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
const { Pressable, Text } = await import("react-native");
const { useNav } = await import("../../app/nav.tsx");
const { ScreenTitleContext } = await import("../screen-title-context.ts");

const screenOptions: NativeStackNavigationOptions = {};

// A real stack router that shows only the top page, like the native stack's visible page.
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
const NARROW = 400;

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

function StartPage(): ReactNode {
  const nav = useNav();
  return (
    <Pressable role="button" onPress={() => nav.navigate({ screenId: "report" })}>
      <Text>Open report</Text>
    </Pressable>
  );
}

function ReportPage(): ReactNode {
  const title = useContext(ScreenTitleContext);
  return <Text testID="report-page">{title}</Text>;
}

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

let fetchSpy: { readonly mockRestore: () => void } | undefined;

afterEach(() => {
  cleanup();
  fetchSpy?.mockRestore();
  fetchSpy = undefined;
  if (originalVisualViewport === undefined) {
    Reflect.deleteProperty(window, "visualViewport");
  } else {
    Object.defineProperty(window, "visualViewport", originalVisualViewport);
  }
  window.dispatchEvent(new Event("resize"));
});

function serverReachable(reachable: boolean): void {
  const answer = async (input: RequestInfo | URL): Promise<Response> => {
    if (!reachable) throw new TypeError("Network request failed");
    if (String(input) === `${SERVER}/api/schema`) return Response.json(SERVER_APP);
    return Response.json({ isSuccess: true, data: {} });
  };
  fetchSpy = spyOn(globalThis, "fetch").mockImplementation(
    Object.assign(answer, { preconnect: fetch.preconnect }),
  );
}

function memoryFileStore(): {
  readonly files: Map<string, string>;
  readonly store: NativeFileStore;
} {
  const files = new Map<string, string>();
  return {
    files,
    store: {
      readText: async (name) => files.get(name),
      writeText: async (name, text) => {
        files.set(name, text);
      },
      importFile: async () => {
        throw new Error("not used");
      },
      fileFor: async () => undefined,
      remove: async (name) => {
        files.delete(name);
      },
      list: async () => [...files.keys()],
    },
  };
}

function app(fileStore?: NativeFileStore): ReactElement {
  return (
    <SystemControlsContext value={fileStore === undefined ? {} : { fileStore }}>
      <KumikoNativeApp
        serverUrl={SERVER}
        getToken={() => "tok"}
        user={{ id: "u-1", roles: ["Admin"] }}
        onSessionEnded={() => {}}
        locale="en"
        translations={[{ en: { "screen:report.title": "New report" } }]}
        customScreens={{ start: StartPage }}
        appScreens={{ report: ReportPage }}
      />
    </SystemControlsContext>
  );
}

async function openReport(): Promise<void> {
  fireEvent.click(await screen.findByText("Start"));
  fireEvent.click(await screen.findByText("Open report"));
}

describe("screens only the phone app has", () => {
  test("open by navigate, carry their translated title and stay out of the menu", async () => {
    setWindowWidth(NARROW);
    serverReachable(true);
    render(app());
    await screen.findByText("Start");
    expect(screen.queryByText("New report")).toBeNull();
    await openReport();
    expect((await screen.findByTestId("report-page")).textContent).toBe("New report");
  });

  test("open from the stored schema without network and never enter the stored schema", async () => {
    setWindowWidth(NARROW);
    const { files, store } = memoryFileStore();
    serverReachable(true);
    render(app(store));
    await screen.findByText("Start");
    cleanup();
    fetchSpy?.mockRestore();
    const cachedSchemas = [...files].filter(([name]) => name.startsWith("app-schema-"));
    expect(cachedSchemas).toHaveLength(1);
    expect(cachedSchemas[0]?.[1]).not.toContain("native-app-screens");

    serverReachable(false);
    render(app(store));
    await openReport();
    expect((await screen.findByTestId("report-page")).textContent).toBe("New report");
  });
});
