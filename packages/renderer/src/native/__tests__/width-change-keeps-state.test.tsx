import { afterAll, afterEach, beforeAll, describe, expect, spyOn, test } from "bun:test";
import type {
  ActionFormScreenDefinition,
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
let headerButtons: readonly unknown[] = [];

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
  const rightItems = state.routes[state.index]
    ? descriptors[state.routes[state.index]?.key ?? ""]?.options.unstable_headerRightItems
    : undefined;
  headerButtons = rightItems?.({ tintColor: undefined, canGoBack: true }) ?? [];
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

const { Alert } = await import("react-native");
const { NativeShell } = await import("../native-shell.tsx");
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
  headerButtons = [];
  written.length = 0;
  if (originalVisualViewport === undefined) {
    Reflect.deleteProperty(window, "visualViewport");
  } else {
    Object.defineProperty(window, "visualViewport", originalVisualViewport);
  }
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
const NOTE_LABEL = "Note for the manager";
const quickNote: ActionFormScreenDefinition = {
  id: "quick-note",
  type: "actionForm",
  handler: "ops:write:note",
  fields: { note: { type: "text" } },
  fieldLabels: { note: NOTE_LABEL },
  layout: { sections: [{ columns: 1, fields: ["note"] }] },
};

const feature: FeatureSchema = {
  featureName: "ops",
  entities: {},
  screens: [tickets, notes, quickNote],
  navs: [
    { id: "tickets", label: "Tickets", screen: "tickets", order: 1 },
    { id: "notes", label: "Notes", screen: "notes", order: 2 },
  ],
};

const written: string[] = [];
const dispatcher = createMockDispatcher({
  write: async (type: string) => {
    written.push(type);
    return { isSuccess: true, data: {} };
  },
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

function pushScreen(screenId: string): void {
  act(() => {
    navigation().dispatch(StackActions.push("screen", { screenId }));
  });
}

function pressHeaderButton(label: string): void {
  const button = headerButtons.find(
    (item) => typeof item === "object" && item !== null && "label" in item && item.label === label,
  );
  if (typeof button !== "object" || button === null || !("onPress" in button)) {
    throw new Error(`no header button ${label}`);
  }
  const { onPress } = button;
  if (typeof onPress !== "function") throw new Error(`header button ${label} cannot be pressed`);
  act(() => {
    onPress();
  });
}

function goBack(): void {
  act(() => {
    navigation().goBack();
  });
}

function stackScreenIds(): readonly string[] {
  return navigation()
    .getState()
    .routes.map((route) => {
      const params: unknown = route.params;
      return typeof params === "object" && params !== null && "screenId" in params
        ? String(params.screenId)
        : route.name;
    });
}

const isSelected = (testId: string): boolean =>
  screen.getByTestId(testId).getAttribute("aria-selected") === "true";

function noteInput(): HTMLInputElement {
  const input = document.querySelector("input[type='text'], input:not([type]), textarea");
  if (!(input instanceof HTMLInputElement)) throw new Error("no text input on the page");
  return input;
}

describe("narrow to wide", () => {
  test("keeps the page on top, marks its menu entry and walks back through the history", async () => {
    setWindowWidth(NARROW);
    render(shell());
    pushScreen("tickets");
    pushScreen("notes");
    await waitFor(() => screen.getByText("Note one"));

    setWindowWidth(WIDE);
    await waitFor(() => screen.getByTestId("split-drawn"));
    await waitFor(() => screen.getByText("Note one"));
    expect(isSelected("nav-ops:nav:notes")).toBe(true);
    expect(stackScreenIds()).toEqual(["tickets", "notes"]);

    goBack();
    await waitFor(() => screen.getByText("Ticket one"));
    expect(isSelected("nav-ops:nav:tickets")).toBe(true);
  });

  test("a start page alone keeps the start entry", async () => {
    setWindowWidth(NARROW);
    render(shell());
    setWindowWidth(WIDE);
    await waitFor(() => screen.getByTestId("split-drawn"));
    expect(isSelected("nav-ops:nav:tickets")).toBe(true);
    expect(stackScreenIds()).toEqual(["tickets"]);
  });
});

describe("wide to narrow", () => {
  test("puts the start page under the detail stack, so back ends on it", async () => {
    setWindowWidth(WIDE);
    render(shell());
    await waitFor(() => screen.getByText("Ticket one"));
    pushScreen("notes");
    await waitFor(() => screen.getByText("Note one"));

    setWindowWidth(NARROW);
    await waitFor(() => expect(screen.queryByTestId("split-drawn")).toBeNull());
    await waitFor(() => screen.getByText("Note one"));
    expect(stackScreenIds()).toEqual(["__home", "tickets", "notes"]);

    goBack();
    await waitFor(() => screen.getByText("Ticket one"));
    goBack();
    await waitFor(() => screen.getByTestId("nav-list"));
  });

  test("without any pick the default entry is the page under the start page", async () => {
    setWindowWidth(WIDE);
    render(shell());
    setWindowWidth(NARROW);
    await waitFor(() => expect(screen.queryByTestId("split-drawn")).toBeNull());
    expect(stackScreenIds()).toEqual(["__home", "tickets"]);
  });
});

describe("unsaved input", () => {
  // The leave guard asks before a dirty form is left; the answer is what the user taps.
  function leaveAnswering(answer: "discard" | "keep"): number {
    const asked = spyOn(Alert, "alert").mockImplementation((_title, _message, buttons) => {
      const button = buttons?.find((candidate) =>
        answer === "discard" ? candidate.style === "destructive" : candidate.style === "cancel",
      );
      button?.onPress?.();
    });
    goBack();
    const calls = asked.mock.calls.length;
    asked.mockRestore();
    return calls;
  }

  async function typeNote(value: string): Promise<void> {
    await waitFor(() => screen.getAllByText(NOTE_LABEL));
    fireEvent.change(noteInput(), { target: { value } });
    await waitFor(() => expect(noteInput().value).toBe(value));
  }

  test("survives a switch to the other layout and back, still unsaved", async () => {
    setWindowWidth(NARROW);
    render(shell());
    pushScreen("quick-note");
    await typeNote("remember me");

    setWindowWidth(WIDE);
    await waitFor(() => screen.getByTestId("split-drawn"));
    await waitFor(() => expect(noteInput().value).toBe("remember me"));

    setWindowWidth(NARROW);
    await waitFor(() => expect(screen.queryByTestId("split-drawn")).toBeNull());
    await waitFor(() => expect(noteInput().value).toBe("remember me"));
    expect(leaveAnswering("keep")).toBe(1);
    expect(noteInput().value).toBe("remember me");
  });

  test("a page that was left starts empty when opened again", async () => {
    setWindowWidth(NARROW);
    render(shell());
    pushScreen("quick-note");
    await typeNote("gone after back");
    expect(leaveAnswering("discard")).toBe(1);
    await waitFor(() => screen.getByTestId("nav-list"));
    setWindowWidth(WIDE);
    await waitFor(() => screen.getByTestId("split-drawn"));
    setWindowWidth(NARROW);
    await waitFor(() => expect(screen.queryByTestId("split-drawn")).toBeNull());
    pushScreen("quick-note");
    await waitFor(() => screen.getAllByText(NOTE_LABEL));
    expect(noteInput().value).toBe("");
  });

  test("an input cleared again leaves no draft for the next switch", async () => {
    setWindowWidth(NARROW);
    render(shell());
    pushScreen("quick-note");
    await typeNote("typed");
    fireEvent.change(noteInput(), { target: { value: "" } });
    await waitFor(() => expect(noteInput().value).toBe(""));
    setWindowWidth(WIDE);
    await waitFor(() => screen.getByTestId("split-drawn"));
    await waitFor(() => screen.getAllByText(NOTE_LABEL));
    expect(noteInput().value).toBe("");
  });

  test("a saved form leaves no draft behind: the other layout opens it empty", async () => {
    setWindowWidth(NARROW);
    render(shell());
    pushScreen("quick-note");
    await typeNote("saved text");
    pressHeaderButton("kumiko.actions.save");
    await waitFor(() => expect(written).toEqual(["ops:write:note"]));
    setWindowWidth(WIDE);
    await waitFor(() => screen.getByTestId("split-drawn"));
    await waitFor(() => screen.getAllByText(NOTE_LABEL));
    expect(noteInput().value).toBe("");
  });
});
