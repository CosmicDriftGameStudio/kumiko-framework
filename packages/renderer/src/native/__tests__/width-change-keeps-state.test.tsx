// A new window width swaps stack and sidebar layout; pages, history and typed text survive.
import { afterAll, afterEach, beforeAll, describe, expect, mock, spyOn, test } from "bun:test";
import type { ProjectionListScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import type { NativeStackNavigationOptions } from "@react-navigation/native-stack";
import { act } from "@testing-library/react";
import type { FeatureSchema } from "../../app/feature-schema.ts";
import { DashboardBodyProvider, UserRolesProvider } from "../../index.ts";
import {
  createMockDispatcher,
  fireEvent,
  screen,
  waitFor,
} from "../../web/__tests__/test-utils.tsx";
import {
  activateNativeStack,
  deactivateNativeStack,
  mockNativeStack,
} from "../test-setup/native-stack-fake.ts";
import {
  forgetRoutedNavigation,
  observeRoutedTopOptions,
  RoutedNavigator,
  routedNavigation,
} from "../test-setup/routed-navigator-fake.tsx";
import { mockSafeAreaContext } from "../test-setup/safe-area-mock.ts";
import { renderNative, restoreWindowSizeAfterEach, setWindowSize } from "./native-test-utils.tsx";

mockSafeAreaContext();
mockNativeStack();
const { StackActions } = await import("@react-navigation/native");
const { Alert } = await import("react-native");
const { NativeShell } = await import("../native-shell.tsx");
const { NativeNavigation } = await import("../navigation.tsx");
const { GapBoardContext } = await import("../shell-shared.ts");
const { createGapBoard } = await import("../gaps.ts");
const { NativeDashboardBody } = await import("../dashboard-body.tsx");

let headerButtons: ReturnType<
  NonNullable<NativeStackNavigationOptions["unstable_headerRightItems"]>
> = [];

beforeAll(() => {
  observeRoutedTopOptions((options) => {
    headerButtons =
      options.unstable_headerRightItems?.({ tintColor: undefined, canGoBack: true }) ?? [];
  });
  activateNativeStack({ Navigator: RoutedNavigator, Screen: () => null });
});
afterAll(() => {
  observeRoutedTopOptions(undefined);
  deactivateNativeStack();
});
restoreWindowSizeAfterEach();
afterEach(() => {
  mock.restore();
  forgetRoutedNavigation();
  headerButtons = [];
});

const listOf = (id: string): ProjectionListScreenDefinition => ({
  id,
  type: "projectionList",
  query: `ops:query:${id}`,
  columns: ["title"],
});
const text = { type: "text", allowPlaintext: "is_business_data" } as const;
const NOTE_LABEL = "Note for the manager";

const feature: FeatureSchema = {
  featureName: "ops",
  entities: { ticket: { name: "ticket", fields: { title: text, summary: text, owner: text } } },
  screens: [
    listOf("tickets"),
    listOf("notes"),
    {
      id: "quick-note",
      type: "actionForm",
      handler: "ops:write:note",
      fields: { note: { type: "text" } },
      fieldLabels: { note: NOTE_LABEL },
      layout: { sections: [{ columns: 1, fields: ["note"] }] },
    },
    {
      id: "ticket-edit",
      type: "entityEdit",
      entity: "ticket",
      layout: { sections: [{ columns: 1, fields: ["title", "summary", "owner"] }] },
    },
  ],
  navs: [
    { id: "tickets", label: "Tickets", screen: "tickets", order: 1 },
    { id: "notes", label: "Notes", screen: "notes", order: 2 },
  ],
};

const ANSWERS: Readonly<Record<string, unknown>> = {
  "ops:query:tickets": { rows: [{ id: "t1", title: "Ticket one" }], nextCursor: null, total: 1 },
  "ops:query:notes": { rows: [{ id: "n1", title: "Note one" }], nextCursor: null, total: 1 },
  "ops:query:ticket:detail": {
    id: "t1",
    version: 3,
    title: "Server title",
    summary: "Server summary",
    owner: "Server owner",
  },
};

/** The app on a phone or in the wide layout; returns what it writes to the server. */
function openApp(layout: "narrow" | "wide") {
  const dispatcher = createMockDispatcher({
    query: async (type) => {
      // The record arrives after the form page is on screen, as over a real network.
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      return { isSuccess: true, data: ANSWERS[type] ?? {} };
    },
  });
  setWindowSize(layout === "narrow" ? 400 : 1024);
  renderNative(
    <UserRolesProvider roles={["admin"]}>
      <GapBoardContext value={createGapBoard()}>
        <DashboardBodyProvider value={NativeDashboardBody}>
          <NativeShell
            app={{ features: [feature] }}
            user={{ id: "u-1", roles: ["admin"], displayName: "Ada", email: "a@example.test" }}
            showGaps={false}
            appName="Ops"
            onSignOut={() => {}}
          />
        </DashboardBodyProvider>
      </GapBoardContext>
    </UserRolesProvider>,
    { nativePrimitives: true, appFeatures: [feature], dispatcher },
  );
  return dispatcher.sent;
}

async function widen(): Promise<void> {
  setWindowSize(1024);
  await screen.findByTestId("split-drawn");
}

async function narrow(): Promise<void> {
  setWindowSize(400);
  await waitFor(() => expect(screen.queryByTestId("split-drawn")).toBeNull());
}

const push = (params: { readonly screenId: string; readonly entityId?: string }) =>
  act(() => routedNavigation().dispatch(StackActions.push("screen", params)));
const goBack = () => act(() => routedNavigation().goBack());

const stackScreenIds = (): readonly string[] =>
  routedNavigation()
    .getState()
    .routes.map(({ name, params }) =>
      params !== undefined && "screenId" in params ? String(params.screenId) : name,
    );

const expectMenuEntrySelected = (id: string) =>
  expect(screen.getByTestId(`nav-ops:nav:${id}`).getAttribute("aria-selected")).toBe("true");

describe("narrow to wide", () => {
  test("keeps the page on top, marks its menu entry and keeps the history", async () => {
    openApp("narrow");
    push({ screenId: "tickets" });
    push({ screenId: "notes" });
    await screen.findByText("Note one");
    await widen();
    await screen.findByText("Note one");
    expectMenuEntrySelected("notes");
    expect(stackScreenIds()).toEqual(["tickets", "notes"]);

    goBack();
    await screen.findByText("Ticket one");
    expectMenuEntrySelected("tickets");
  });

  test("a start page alone keeps the start entry", async () => {
    openApp("narrow");
    await widen();
    expectMenuEntrySelected("tickets");
    expect(stackScreenIds()).toEqual(["tickets"]);
  });
});

describe("wide to narrow", () => {
  test("puts the start page under the detail stack, so back ends on it", async () => {
    openApp("wide");
    await screen.findByText("Ticket one");
    push({ screenId: "notes" });
    await screen.findByText("Note one");
    await narrow();
    await screen.findByText("Note one");
    expect(stackScreenIds()).toEqual(["__home", "tickets", "notes"]);

    goBack();
    await screen.findByText("Ticket one");
    goBack();
    await screen.findByTestId("nav-list");
  });

  test("without any pick the default entry is the page under the start page", async () => {
    openApp("wide");
    await narrow();
    expect(stackScreenIds()).toEqual(["__home", "tickets"]);
  });
});

describe("unsaved input", () => {
  const inputs = () => [...document.querySelectorAll<HTMLInputElement>("input, textarea")];
  const expectInputs = (...values: string[]) =>
    waitFor(() => expect(inputs().map((input) => input.value)).toEqual(values));
  /** Replaces the text of the page's first input. */
  const type = (value: string) =>
    fireEvent.change(inputs()[0] as HTMLElement, { target: { value } });

  async function openNote(typed: string) {
    const sent = openApp("narrow");
    push({ screenId: "quick-note" });
    await screen.findAllByText(NOTE_LABEL);
    type(typed);
    await expectInputs(typed);
    return sent;
  }

  /** Goes back and gives the leave guard, which must ask once, the user's answer. */
  function leaveAnswering(style: "destructive" | "cancel"): void {
    const asked = spyOn(Alert, "alert").mockImplementation((_title, _message, buttons) =>
      buttons?.find((button) => button.style === style)?.onPress?.(),
    );
    goBack();
    expect(asked).toHaveBeenCalledTimes(1);
  }

  test("survives a switch to the other layout and back, still unsaved", async () => {
    await openNote("remember me");
    await widen();
    await expectInputs("remember me");
    await narrow();
    await expectInputs("remember me");
    leaveAnswering("cancel");
    await expectInputs("remember me");
  });

  test("a page that was left starts empty when opened again", async () => {
    await openNote("gone after back");
    leaveAnswering("destructive");
    await screen.findByTestId("nav-list");
    await widen();
    await narrow();
    push({ screenId: "quick-note" });
    await screen.findAllByText(NOTE_LABEL);
    expect(inputs().map((input) => input.value)).toEqual([""]);
  });

  test("an input cleared again leaves no draft for the next switch", async () => {
    await openNote("typed");
    type("");
    await expectInputs("");
    await widen();
    await screen.findAllByText(NOTE_LABEL);
    expect(inputs().map((input) => input.value)).toEqual([""]);
  });

  test("a saved form leaves no draft behind: the other layout opens it empty", async () => {
    const sent = await openNote("saved text");
    const save = headerButtons.find((item) => item.type === "button" && item.label === "Save");
    if (save?.type !== "button") throw new Error("the bar has no Save button");
    act(() => save.onPress());
    await waitFor(() =>
      expect(sent).toEqual([{ type: "ops:write:note", payload: { note: "saved text" } }]),
    );
    await widen();
    await screen.findAllByText(NOTE_LABEL);
    expect(inputs().map((input) => input.value)).toEqual([""]);
  });

  test("a loaded record keeps its values and the one change, and submits just that", async () => {
    const sent = openApp("narrow");
    push({ screenId: "ticket-edit", entityId: "t1" });
    await expectInputs("Server title", "Server summary", "Server owner");
    type("Edited title");
    const edited = ["Edited title", "Server summary", "Server owner"];
    await expectInputs(...edited);
    await widen();
    await expectInputs(...edited);
    await narrow();
    await expectInputs(...edited);

    fireEvent.click(screen.getByTestId("render-edit-submit"));
    const payload = { id: "t1", version: 3, changes: { title: "Edited title" } };
    await waitFor(() => expect(sent).toEqual([{ type: "ops:write:ticket:update", payload }]));
  });
});

test("the navigation reports the top screen and the stack on every change", async () => {
  const topScreens: string[] = [];
  const stackSizes: number[] = [];
  renderNative(
    <NativeNavigation
      initialRoute={{ screenId: "tickets" }}
      features={[feature]}
      renderScreen={(route) => route.screenId}
      titleFor={(route) => route.screenId}
      onStackChange={(stack) => stackSizes.push(stack.length)}
      onTopScreenChange={(screenId) => topScreens.push(screenId)}
    />,
    { nativePrimitives: true },
  );
  push({ screenId: "ticket-edit" });
  await waitFor(() => expect(topScreens.at(-1)).toBe("ticket-edit"));
  goBack();
  await waitFor(() => expect(topScreens.at(-1)).toBe("tickets"));
  expect(stackSizes.slice(-2)).toEqual([2, 1]);
});
