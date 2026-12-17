import { afterAll, afterEach, beforeAll, describe, expect, spyOn, test } from "bun:test";
import type {
  DashboardScreenDefinition,
  ProjectionListScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { act } from "@testing-library/react";
import { Children, isValidElement, type ReactElement, type ReactNode } from "react";
import type { AppSchema, FeatureSchema } from "../../app/feature-schema.ts";
import { createStaticLocaleResolver, LocaleProvider } from "../../i18n.tsx";
import {
  AppFeaturesProvider,
  CustomScreensProvider,
  DashboardBodyProvider,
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
import type { NativeFileServer } from "../file-server.ts";
import type { HomeCreateEntry } from "../home-create-menu.ts";
import type { NativeSystemControls } from "../system-controls.ts";
import {
  activateNativeStack,
  deactivateNativeStack,
  mockNativeStack,
} from "../test-setup/native-stack-fake.ts";
import { mockSafeAreaContext } from "../test-setup/safe-area-mock.ts";

mockSafeAreaContext({ top: 0, left: 0, right: 0, bottom: 20 });

type FakeScreenProps = {
  readonly name: string;
  readonly initialParams: unknown;
  readonly children: (props: unknown) => ReactNode;
};

// The real native stack needs native modules; this one shows the start page, enough for the shell's wiring.
// A stack that starts with several pages carries its own params and no initialParams; width-change-keeps-state.test.tsx covers those.
function FakeNavigator({ children }: { readonly children: ReactNode }): ReactNode {
  const first = Children.toArray(children).find(
    (child): child is ReactElement<FakeScreenProps> =>
      isValidElement<FakeScreenProps>(child) && child.props.name === "screen",
  );
  if (first === undefined) return null;
  const noop = (): void => {};
  return first.props.children({
    route: {
      key: "route-1",
      name: "screen",
      params: first.props.initialParams ?? { screenId: "__home" },
    },
    navigation: {
      setOptions: noop,
      setParams: noop,
      navigate: noop,
      dispatch: noop,
      goBack: noop,
      getState: () => ({ routes: [], index: 0 }),
    },
  });
}
function FakeStackScreen(): ReactNode {
  return null;
}
mockNativeStack();
beforeAll(() => activateNativeStack({ Navigator: FakeNavigator, Screen: FakeStackScreen }));
afterAll(deactivateNativeStack);

function RecordingSplit({
  sidebar,
  detail,
}: {
  readonly sidebar: ReactNode;
  readonly detail: ReactNode;
}): ReactNode {
  return (
    <div data-testid="system-split">
      <div data-testid="split-sidebar">{sidebar}</div>
      <div data-testid="split-detail">{detail}</div>
    </div>
  );
}

await import("../test-setup/react-native-web-alias.ts");
const { Alert, Platform } = await import("react-native");
const { NativeShell } = await import("../native-shell.tsx");
const { GapBoardContext } = await import("../shell-shared.ts");
const { createGapBoard } = await import("../gaps.ts");
const { createNativePrimitives } = await import("../primitives.tsx");
const { SystemControlsContext, useSystemControls } = await import("../system-controls.ts");
const { NativeFileServerContext, useNativeFileServer } = await import("../file-server.ts");
const { NativeDashboardBody } = await import("../dashboard-body.tsx");

const NARROW = 400;
const WIDE = 1024;

// react-native-web reads the window size from the visual viewport and re-reads it on a resize event.
// The stub is restored after each test: later web tests subscribe to the real viewport.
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
  if (originalVisualViewport === undefined) {
    Reflect.deleteProperty(window, "visualViewport");
  } else {
    Object.defineProperty(window, "visualViewport", originalVisualViewport);
  }
  // react-native-web keeps the last size until the next resize; later files must see the real window again.
  window.dispatchEvent(new Event("resize"));
});

const dashboard: DashboardScreenDefinition = {
  id: "overview",
  type: "dashboard",
  panels: [
    {
      kind: "stat-group",
      id: "kpis",
      stats: [
        {
          kind: "stat",
          id: "failed",
          label: "Failed jobs",
          query: "ops:query:failed",
          valueField: "count",
          tone: "negative",
        },
      ],
    },
  ],
};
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

const feature: FeatureSchema = {
  featureName: "ops",
  entities: {},
  screens: [dashboard, tickets, notes],
  navs: [
    { id: "tickets", label: "Tickets", screen: "tickets", order: 1 },
    { id: "overview", label: "Overview", screen: "overview", home: true, order: 2 },
    { id: "notes", label: "Notes", screen: "notes", order: 3 },
  ],
};

const dispatcher = createMockDispatcher({
  query: async (qn: string) =>
    qn === "ops:query:failed"
      ? { isSuccess: true, data: { count: 2 } }
      : { isSuccess: true, data: { rows: [], nextCursor: null, total: 0 } },
});

function shell(
  controls: NativeSystemControls = {},
  onSignOut: () => void = () => {},
  appOf: AppSchema = { features: [feature] },
  roles: readonly string[] = ["admin"],
  hiddenScreens?: readonly string[],
  visibleScreens?: readonly string[],
  customScreens: Readonly<Record<string, () => ReactNode>> = {},
  fileServer?: NativeFileServer,
  homeCreateEntries?: readonly HomeCreateEntry[],
): ReactElement {
  return (
    <LocaleProvider resolver={createStaticLocaleResolver()}>
      <PrimitivesProvider value={createNativePrimitives()}>
        <AppFeaturesProvider features={[feature]}>
          <DispatcherProvider dispatcher={dispatcher}>
            <UserRolesProvider roles={["admin"]}>
              <GapBoardContext value={createGapBoard()}>
                <SystemControlsContext value={controls}>
                  <NativeFileServerContext value={fileServer}>
                    <CustomScreensProvider value={customScreens}>
                      <DashboardBodyProvider value={NativeDashboardBody}>
                        <NativeShell
                          app={appOf}
                          user={{
                            id: "u-1",
                            roles,
                            displayName: "Ada Lovelace",
                            email: "ada@example.test",
                          }}
                          showGaps={false}
                          appName="Ops"
                          {...(hiddenScreens !== undefined && { hiddenScreens })}
                          {...(visibleScreens !== undefined && { visibleScreens })}
                          {...(homeCreateEntries !== undefined && { homeCreateEntries })}
                          onSignOut={onSignOut}
                        />
                      </DashboardBodyProvider>
                    </CustomScreensProvider>
                  </NativeFileServerContext>
                </SystemControlsContext>
              </GapBoardContext>
            </UserRolesProvider>
          </DispatcherProvider>
        </AppFeaturesProvider>
      </PrimitivesProvider>
    </LocaleProvider>
  );
}

const isSelected = (testId: string): boolean =>
  screen.getByTestId(testId).getAttribute("aria-selected") === "true";

const probeControls: NativeSystemControls = { haptic: () => {} };
const probeFileServer: NativeFileServer = {
  upload: async () => "file-1",
  fileUrl: () => undefined,
  serverUrl: () => undefined,
  headers: () => ({ Authorization: "Bearer token" }),
  fileMeta: async () => null,
};

function ShellProbe(): ReactNode {
  return (
    <div
      data-testid="probe"
      data-file-server={String(useNativeFileServer() === probeFileServer)}
      data-controls={String(useSystemControls() === probeControls)}
    />
  );
}

describe("wide window", () => {
  test("the sidebar lists the home dashboard first, selected, and the detail shows it", async () => {
    setWindowWidth(WIDE);
    render(shell());
    screen.getByTestId("split-drawn");
    const order = screen.getAllByTestId(/^nav-ops:/).map((row) => row.getAttribute("data-testid"));
    expect(order).toEqual(["nav-ops:nav:overview", "nav-ops:nav:tickets", "nav-ops:nav:notes"]);
    expect(isSelected("nav-ops:nav:overview")).toBe(true);
    expect(isSelected("nav-ops:nav:tickets")).toBe(false);
    await waitFor(() => screen.getByTestId("dashboard-home-status"));
  });

  test("a hidden screen leaves the sidebar, the others stay", () => {
    setWindowWidth(WIDE);
    render(shell({}, () => {}, { features: [feature] }, ["admin"], ["ops:screen:notes"]));
    const order = screen.getAllByTestId(/^nav-ops:/).map((row) => row.getAttribute("data-testid"));
    expect(order).toEqual(["nav-ops:nav:overview", "nav-ops:nav:tickets"]);
  });

  test("an allow list keeps only the listed screens, hiddenScreens still removes on top", () => {
    setWindowWidth(WIDE);
    render(
      shell(
        {},
        () => {},
        { features: [feature] },
        ["admin"],
        ["ops:screen:notes"],
        ["ops:screen:overview", "ops:screen:tickets", "ops:screen:notes"],
      ),
    );
    const order = screen.getAllByTestId(/^nav-ops:/).map((row) => row.getAttribute("data-testid"));
    expect(order).toEqual(["nav-ops:nav:overview", "nav-ops:nav:tickets"]);
  });

  test("an allow list leaves out every screen it does not name", () => {
    setWindowWidth(WIDE);
    render(
      shell({}, () => {}, { features: [feature] }, ["admin"], undefined, ["ops:screen:notes"]),
    );
    const order = screen.getAllByTestId(/^nav-ops:/).map((row) => row.getAttribute("data-testid"));
    expect(order).toEqual(["nav-ops:nav:notes"]);
  });

  test("a custom screen inside the shell reaches the file server and the system controls", async () => {
    setWindowWidth(WIDE);
    const probeFeature: FeatureSchema = {
      ...feature,
      screens: [...feature.screens, { id: "probe", type: "custom", renderer: { react: "probe" } }],
      navs: [...(feature.navs ?? []), { id: "probe", label: "Probe", screen: "probe", order: 4 }],
    };
    render(
      shell(
        probeControls,
        () => {},
        { features: [probeFeature] },
        ["admin"],
        undefined,
        undefined,
        { probe: ShellProbe },
        probeFileServer,
      ),
    );
    fireEvent.click(screen.getByTestId("nav-ops:nav:probe"));
    const probe = await waitFor(() => screen.getByTestId("probe"));
    expect(probe.getAttribute("data-file-server")).toBe("true");
    expect(probe.getAttribute("data-controls")).toBe("true");
  });

  test("a single own plus entry opens its screen on the first tap, without a menu", async () => {
    setWindowWidth(WIDE);
    render(
      shell(
        { Split: RecordingSplit },
        () => {},
        { features: [feature] },
        ["admin"],
        undefined,
        undefined,
        {},
        undefined,
        [{ screenId: "notes", label: "Write a note" }],
      ),
    );
    const plus = screen.getByTestId("sidebar-create");
    expect(plus.getAttribute("aria-label")).toBe("Write a note");
    fireEvent.click(plus);
    await waitFor(() => expect(isSelected("nav-ops:nav:notes")).toBe(true));
  });

  test("picking an entry replaces the detail; the sidebar stays and marks the pick", async () => {
    setWindowWidth(WIDE);
    render(shell());
    await waitFor(() => screen.getByTestId("dashboard-home-status"));
    fireEvent.click(screen.getByTestId("nav-ops:nav:tickets"));
    await waitFor(() => expect(screen.queryByTestId("dashboard-home-status")).toBeNull());
    expect(isSelected("nav-ops:nav:tickets")).toBe(true);
    expect(isSelected("nav-ops:nav:overview")).toBe(false);
    screen.getByTestId("nav-ops:nav:notes");
  });

  test("the drawn sidebar hides and shows with its toggle", () => {
    setWindowWidth(WIDE);
    render(shell());
    const toggle = screen.getByTestId("sidebar-toggle");
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(toggle);
    expect(screen.getByTestId("sidebar-toggle").getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(screen.getByTestId("sidebar-toggle"));
    expect(screen.getByTestId("sidebar-toggle").getAttribute("aria-expanded")).toBe("true");
  });

  test("a system split binding gets the sidebar and the detail instead of the drawn columns", async () => {
    setWindowWidth(WIDE);
    render(shell({ Split: RecordingSplit }));
    expect(screen.queryByTestId("split-drawn")).toBeNull();
    const sidebar = screen.getByTestId("split-sidebar");
    const detail = screen.getByTestId("split-detail");
    expect(sidebar.querySelector('[data-testid="nav-ops:nav:overview"]')).toBeTruthy();
    await waitFor(() =>
      expect(detail.querySelector('[data-testid="dashboard-home-status"]')).toBeTruthy(),
    );
    expect(detail.querySelector('[data-testid="nav-list"]')).toBeNull();
  });

  test("with a system split the sidebar draws its own search field, which filters the menu", () => {
    setWindowWidth(WIDE);
    render(shell({ Split: RecordingSplit }));
    fireEvent.change(screen.getByTestId("sidebar-search"), { target: { value: "tick" } });
    expect(screen.queryByTestId("nav-ops:nav:notes")).toBeNull();
    screen.getByTestId("nav-ops:nav:tickets");
    expect(screen.queryByTestId("account-row")).toBeNull();
    fireEvent.change(screen.getByTestId("sidebar-search"), { target: { value: "" } });
    screen.getByTestId("account-row");
  });

  test("the account row in the sidebar opens the account page in the detail column", async () => {
    setWindowWidth(WIDE);
    render(shell());
    expect(screen.queryByTestId("sign-out")).toBeNull();
    fireEvent.click(screen.getByTestId("account-row"));
    await waitFor(() => screen.getByTestId("account-page"));
    screen.getByTestId("sign-out");
    screen.getByTestId("nav-ops:nav:tickets");
  });

  test("on Android the account page asks before signing out in the Material dialog, not the system alert", async () => {
    const originalOs = Platform.OS;
    Object.defineProperty(Platform, "OS", { value: "android", configurable: true });
    const systemAlert = spyOn(Alert, "alert").mockImplementation(() => {});
    try {
      const signedOut: string[] = [];
      setWindowWidth(WIDE);
      render(shell({}, () => signedOut.push("out")));
      fireEvent.click(screen.getByTestId("account-row"));
      await waitFor(() => screen.getByTestId("account-page"));
      fireEvent.click(screen.getByTestId("sign-out"));
      const dialog = screen.getByTestId("android-dialog");
      expect(systemAlert).not.toHaveBeenCalled();
      expect(signedOut).toEqual([]);
      const confirm = [...dialog.querySelectorAll("[role='button'], button")].find(
        (button) => button.textContent === "kumiko.native.signOut",
      );
      expect(confirm).toBeDefined();
      if (confirm !== undefined) fireEvent.click(confirm);
      expect(signedOut).toEqual(["out"]);
    } finally {
      systemAlert.mockRestore();
      Object.defineProperty(Platform, "OS", { value: originalOs, configurable: true });
    }
  });

  test("the drawn sidebar keeps the search in its navigation header", () => {
    setWindowWidth(WIDE);
    render(shell());
    expect(screen.queryByTestId("sidebar-search")).toBeNull();
  });
});

describe("resizing", () => {
  test("narrowing and widening again keeps the pick", async () => {
    setWindowWidth(WIDE);
    render(shell());
    fireEvent.click(screen.getByTestId("nav-ops:nav:notes"));
    setWindowWidth(NARROW);
    await waitFor(() => expect(screen.queryByTestId("split-drawn")).toBeNull());
    setWindowWidth(WIDE);
    await waitFor(() => screen.getByTestId("split-drawn"));
    expect(isSelected("nav-ops:nav:notes")).toBe(true);
  });
});

describe("one declared workspace", () => {
  const adminOnly: AppSchema = {
    features: [feature],
    workspaces: [
      {
        definition: { id: "admin", label: "Admin", access: { roles: ["Admin"] } },
        navMembers: ["ops:nav:tickets"],
      },
    ],
  };

  test("a user without access to it sees none of its entries", () => {
    setWindowWidth(NARROW);
    render(shell({}, undefined, adminOnly, ["driver"]));
    expect(screen.queryByTestId("nav-ops:nav:tickets")).toBeNull();
    expect(screen.queryByTestId("nav-ops:nav:notes")).toBeNull();
    expect(screen.queryByTestId("nav-ops:nav:overview")).toBeNull();
  });

  test("a user with access sees only the entries the workspace lists", () => {
    setWindowWidth(NARROW);
    render(shell({}, undefined, adminOnly, ["Admin"]));
    screen.getByTestId("nav-ops:nav:tickets");
    expect(screen.queryByTestId("nav-ops:nav:notes")).toBeNull();
  });
});

describe("workspaces the app hides entirely", () => {
  const twoAreas: AppSchema = {
    features: [feature],
    workspaces: [
      { definition: { id: "desk", label: "Desk" }, navMembers: ["ops:nav:notes"] },
      { definition: { id: "field", label: "Field" }, navMembers: ["ops:nav:tickets"] },
    ],
  };

  async function openAccount(): Promise<void> {
    fireEvent.click(screen.getByTestId("account-row"));
    await waitFor(() => screen.getByTestId("account-page"));
  }

  test("an area whose whole menu is hidden is no choice, so the choice disappears", async () => {
    setWindowWidth(WIDE);
    render(shell({}, () => {}, twoAreas, ["admin"], ["ops:screen:notes"]));
    await openAccount();
    expect(screen.queryByTestId("workspace-list")).toBeNull();
    screen.getByTestId("nav-ops:nav:tickets");
  });

  test("with both areas showing something, both stay a choice", async () => {
    setWindowWidth(WIDE);
    render(shell({}, () => {}, twoAreas));
    await openAccount();
    screen.getByTestId("workspace-desk");
    screen.getByTestId("workspace-field");
  });
});

describe("narrow window", () => {
  test("stays the start page: the menu with the dashboard above, no sidebar", async () => {
    setWindowWidth(NARROW);
    render(shell());
    expect(screen.queryByTestId("split-drawn")).toBeNull();
    screen.getByTestId("nav-list");
    await waitFor(() => screen.getByTestId("dashboard-home-status"));
    expect(screen.queryByTestId("nav-ops:nav:overview")).toBeNull();
    screen.getByTestId("nav-ops:nav:tickets");
  });
});
