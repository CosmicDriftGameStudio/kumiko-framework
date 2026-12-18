import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type {
  DashboardScreenDefinition,
  EntityEditScreenDefinition,
  EntityListScreenDefinition,
  ProjectionListScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import type { ReactElement } from "react";
import type { FeatureSchema } from "../../app/feature-schema.ts";
import {
  PageVisibilityProvider,
  type PageVisibilityState,
} from "../../context/page-visibility-context.tsx";
import type { NavNode, QueryResult, Store } from "../../headless/index.ts";
import { createStaticLocaleResolver, LocaleProvider } from "../../i18n.tsx";
import { AppFeaturesProvider, DispatcherProvider, type NavApi, NavProvider } from "../../index.ts";
import { type LiveEvent, LiveEventsProvider } from "../../sse/live-events.tsx";
import {
  act,
  cleanup,
  createMockDispatcher,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "../../web/__tests__/test-utils.tsx";
import type { HomeCreateEntry } from "../home-create-menu.ts";
import { mockSafeAreaContext } from "../test-setup/safe-area-mock.ts";

mockSafeAreaContext({ top: 0, left: 0, right: 0, bottom: 20 });

await import("../test-setup/react-native-web-alias.ts");
const { HomeList } = await import("../native-home.tsx");
const { homeDashboardOf } = await import("../home-groups.ts");
const { HomeNoticeContext } = await import("../home-screen-context.ts");
const { GapBoardContext } = await import("../shell-shared.ts");
const { createGapBoard } = await import("../gaps.ts");
const { ScreenHeaderContext } = await import("../screen-header.ts");
const { Platform } = await import("react-native");
const { StaleNoticeProvider } = await import("../stale-notice-provider.tsx");
const { finishModalCloseAnimation } = await import("./modal-animation.ts");

afterEach(cleanup);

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
  columns: ["title", "state"],
  searchable: true,
  detailFor: "ticket",
  toolbarActions: [
    {
      kind: "navigate",
      id: "create",
      label: "New ticket",
      screen: "ticket-edit",
      style: "primary",
    },
  ],
};
const notes: EntityListScreenDefinition = {
  id: "notes",
  type: "entityList",
  entity: "note",
  columns: ["title"],
  createScreen: "note-edit",
  createLabel: "New note",
};
const ticketEdit: EntityEditScreenDefinition = {
  id: "ticket-edit",
  type: "entityEdit",
  entity: "ticket",
  layout: { sections: [{ columns: 1, fields: ["title"] }] },
};

const auditEdit: EntityEditScreenDefinition = {
  ...ticketEdit,
  id: "audit-edit",
  access: { roles: ["Auditor"] },
};

const feature: FeatureSchema = {
  featureName: "ops",
  entities: {},
  screens: [dashboard, tickets, notes, ticketEdit, auditEdit],
  navs: [
    { id: "overview", label: "Overview", screen: "overview", home: true, order: 1 },
    { id: "tickets", label: "Tickets", screen: "tickets", order: 2 },
    { id: "notes", label: "Notes", screen: "notes", order: 3 },
  ],
};

function node(id: string, label: string, home = false): NavNode {
  return {
    qualifiedName: `ops:nav:${id}`,
    label,
    screen: `ops:screen:${id}`,
    order: 0,
    children: [],
    ...(home && { home }),
  };
}
const nodes: readonly NavNode[] = [
  node("overview", "Overview", true),
  node("tickets", "Tickets"),
  node("notes", "Notes"),
];

const batchRequests: string[][] = [];
const singleQueries: string[] = [];

let networkLost = false;

async function answer(qn: string, payload: unknown): Promise<QueryResult<unknown>> {
  if (networkLost) {
    return {
      isSuccess: false,
      error: {
        code: "network_error",
        httpStatus: 0,
        i18nKey: "dispatcher.errors.network",
        message: "offline",
      },
    };
  }
  const search =
    typeof payload === "object" && payload !== null && "search" in payload
      ? payload.search
      : undefined;
  if (qn === "ops:query:failed") return { isSuccess: true, data: { count: 2 } };
  if (qn === "ops:query:tickets") {
    if (search === "printer") {
      return {
        isSuccess: true,
        data: { rows: [{ id: "t-1", title: "Printer jam", state: "open" }], nextCursor: null },
      };
    }
    return { isSuccess: true, data: { rows: [], nextCursor: null, total: 7 } };
  }
  if (qn === "ops:query:note:list") {
    return {
      isSuccess: false,
      error: {
        code: "forbidden",
        httpStatus: 403,
        i18nKey: "errors.forbidden",
        message: "no",
      },
    };
  }
  return { isSuccess: true, data: {} };
}

const dispatcher = createMockDispatcher({
  query: async (qn, payload) => {
    singleQueries.push(qn);
    return answer(qn, payload);
  },
  queryBatch: async (queries) => {
    batchRequests.push(queries.map((query) => query.type));
    return Promise.all(queries.map((query) => answer(query.type, query.payload)));
  },
});

type Specs = { search?: { onChangeText: (text: string) => void }; buttons?: readonly unknown[] }[];

function startPage(
  navigations: unknown[],
  specs: Specs,
  withDashboard: boolean,
  menuNodes: readonly NavNode[] = nodes,
  createEntries?: readonly HomeCreateEntry[],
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
  const app = { features: [feature] };
  return (
    <LocaleProvider resolver={createStaticLocaleResolver()}>
      <AppFeaturesProvider features={[feature]}>
        <NavProvider value={nav}>
          <DispatcherProvider dispatcher={dispatcher}>
            <GapBoardContext value={createGapBoard()}>
              <ScreenHeaderContext
                value={{
                  setSpec: (spec) => specs.push(spec),
                  enableLargeTitle: () => {},
                  setTitle: () => {},
                }}
              >
                <HomeList
                  nodes={menuNodes}
                  features={app.features}
                  {...(createEntries !== undefined && { createEntries })}
                  homeDashboard={
                    withDashboard ? homeDashboardOf(nodes, app, (label) => label) : undefined
                  }
                />
              </ScreenHeaderContext>
            </GapBoardContext>
          </DispatcherProvider>
        </NavProvider>
      </AppFeaturesProvider>
    </LocaleProvider>
  );
}

const Notice = (): ReactElement => <div data-testid="app-notice">Heads up</div>;
const Silent = (): null => null;

describe("HomeList start page", () => {
  test("a home dashboard sits above the groups with its status card; its entry leaves the menu", async () => {
    render(startPage([], [], true));
    await waitFor(() => screen.getByTestId("dashboard-home-status"));
    expect(screen.getByTestId("dashboard-home-status").textContent).toContain("2 Failed jobs");
    expect(screen.queryByTestId("nav-ops:nav:overview")).toBeNull();
    screen.getByTestId("nav-ops:nav:tickets");
  });

  test("in the app's own look the account row moves below the menu", async () => {
    const { COLORS } = await import("../palette.ts");
    const { NativeThemeProvider } = await import("../theme.tsx");
    const { AccountContext } = await import("../account-context.ts");
    const signedIn = (page: ReactElement) => (
      <AccountContext
        value={{
          user: { id: "u1", roles: [], displayName: "Ada" },
          workspaceChoice: undefined,
          entries: [],
          onSignOut: () => {},
        }}
      >
        {page}
      </AccountContext>
    );
    const rowOrder = () =>
      [
        ...document.querySelectorAll(
          "[data-testid='account-row'], [data-testid='nav-ops:nav:tickets']",
        ),
      ].map((row) => row.getAttribute("data-testid"));
    render(signedIn(startPage([], [], true)));
    expect(rowOrder()).toEqual(["account-row", "nav-ops:nav:tickets"]);
    cleanup();
    render(
      <NativeThemeProvider theme={{ ...COLORS, brandLook: true }}>
        {signedIn(startPage([], [], true))}
      </NativeThemeProvider>,
    );
    expect(rowOrder()).toEqual(["nav-ops:nav:tickets", "account-row"]);
  });

  test("the app's notice leads the start page, with a dashboard or only the menu", async () => {
    for (const withDashboard of [true, false]) {
      render(
        <HomeNoticeContext value={Notice}>{startPage([], [], withDashboard)}</HomeNoticeContext>,
      );
      const list = await screen.findByTestId("nav-list");
      expect(list.lastElementChild?.querySelector('[data-testid="app-notice"]')).not.toBeNull();
      cleanup();
    }
  });

  test("a notice that draws nothing leaves no gap above the menu", async () => {
    const before = render(startPage([], [], false)).container.innerHTML;
    cleanup();
    const withSilent = render(
      <HomeNoticeContext value={Silent}>{startPage([], [], false)}</HomeNoticeContext>,
    ).container.innerHTML;
    expect(withSilent).toBe(before);
  });

  test("without a home dashboard the start page stays the menu", () => {
    render(startPage([], [], false));
    expect(screen.queryByTestId("dashboard-home-status")).toBeNull();
    screen.getByTestId("nav-ops:nav:overview");
  });

  test("a list row shows its total; a failed list shows nothing", async () => {
    render(startPage([], [], true));
    await waitFor(() =>
      expect(screen.getByTestId("list-count-ops:nav:tickets").textContent).toBe("7"),
    );
    expect(screen.queryByTestId("list-count-ops:nav:notes")).toBeNull();
  });

  test("the counters of all menu lists load in one batch request", async () => {
    batchRequests.length = 0;
    singleQueries.length = 0;
    render(startPage([], [], false));
    await waitFor(() =>
      expect(screen.getByTestId("list-count-ops:nav:tickets").textContent).toBe("7"),
    );
    expect(batchRequests).toHaveLength(1);
    expect(batchRequests[0]).toEqual(["ops:query:tickets", "ops:query:note:list"]);
    expect(singleQueries).toEqual([]);
  });

  test("the plus menu lists the create targets of the menu lists", () => {
    const specs: Specs = [];
    render(startPage([], specs, true));
    const button = specs.at(-1)?.buttons?.[0];
    expect(button).toMatchObject({
      key: "create",
      symbol: "plus",
      menu: [
        { key: "create:ticket-edit", label: "New ticket" },
        { key: "create:note-edit", label: "New note" },
      ],
    });
  });

  test("the app's own plus entries leave out a screen that does not exist or the user may not open", () => {
    const specs: Specs = [];
    render(
      startPage([], specs, true, nodes, [
        { screenId: "ticket-edit", label: "Report damage" },
        { screenId: "no-such-screen", label: "Typo" },
        { screenId: "audit-edit", label: "Audit" },
      ]),
    );
    const button = specs.at(-1)?.buttons?.[0];
    expect(button).toMatchObject({ key: "create:ticket-edit", label: "Report damage" });
    expect(button).not.toHaveProperty("menu");
  });

  test("searching shows hits grouped by list, opens a hit, and says so when nothing matches", async () => {
    const navigations: unknown[] = [];
    const specs: Specs = [];
    render(startPage(navigations, specs, true));
    specs.at(-1)?.search?.onChangeText("printer");
    await waitFor(() => screen.getByTestId("search-hit-ops:nav:tickets-t-1"));
    expect(screen.queryByTestId("dashboard-home-status")).toBeNull();
    expect(screen.getByTestId("search-hit-ops:nav:tickets-t-1").textContent).toContain(
      "Printer jam",
    );
    fireEvent.click(screen.getByTestId("search-hit-ops:nav:tickets-t-1"));
    expect(navigations.at(-1)).toMatchObject({ entity: "ticket", id: "t-1" });

    specs.at(-1)?.search?.onChangeText("zzz");
    await waitFor(() => screen.getByTestId("home-search-empty"));
  });
});

describe("HomeList without a create cap", () => {
  test("a re-render does not rebuild the header spec", () => {
    const specs: Specs = [];
    const page = startPage([], specs, true);
    const view = render(page);
    const before = specs.length;
    view.rerender(page);
    expect(specs.length).toBe(before);
  });
});

describe("HomeList create cap", () => {
  const cappedNotes: EntityListScreenDefinition = { ...notes, createCap: "notes" };
  const cappedFeature: FeatureSchema = { ...feature, screens: [cappedNotes, ticketEdit] };
  const cappedNodes = [node("notes", "Notes")];

  test("a full cap greys the menu entry with its reason; a live event of the entity reloads it once", async () => {
    let used = 1;
    let usageRequests = 0;
    const listeners = new Set<(event: LiveEvent) => void>();
    const capDispatcher = createMockDispatcher({
      query: async (qn) => {
        if (qn === "cap-overview:query:caps:usage") {
          usageRequests += 1;
          return { isSuccess: true, data: { rows: [{ id: "notes", used, limit: 2 }] } };
        }
        return { isSuccess: true, data: { rows: [], nextCursor: null, total: 0 } };
      },
    });
    const specs: Specs = [];
    const nav: NavApi = {
      route: undefined,
      navigate: () => {},
      replace: () => {},
      hrefFor: () => "",
      searchParams: {},
      setSearchParams: () => {},
    };
    render(
      <LocaleProvider resolver={createStaticLocaleResolver()}>
        <LiveEventsProvider
          value={(entity, listener) => {
            if (entity !== "note") return () => {};
            listeners.add(listener);
            return () => listeners.delete(listener);
          }}
        >
          <AppFeaturesProvider features={[cappedFeature]}>
            <NavProvider value={nav}>
              <DispatcherProvider dispatcher={capDispatcher}>
                <GapBoardContext value={createGapBoard()}>
                  <ScreenHeaderContext
                    value={{
                      setSpec: (spec) => specs.push(spec),
                      enableLargeTitle: () => {},
                      setTitle: () => {},
                    }}
                  >
                    <HomeList
                      nodes={cappedNodes}
                      features={[cappedFeature]}
                      homeDashboard={undefined}
                    />
                  </ScreenHeaderContext>
                </GapBoardContext>
              </DispatcherProvider>
            </NavProvider>
          </AppFeaturesProvider>
        </LiveEventsProvider>
      </LocaleProvider>,
    );
    const entry = () => {
      const button = specs.at(-1)?.buttons?.[0] as
        | { menu?: { disabled?: boolean; subtitle?: string }[] }
        | undefined;
      return button?.menu?.[0];
    };
    await waitFor(() => expect(usageRequests).toBe(1));
    expect(entry()?.disabled).toBeUndefined();

    used = 2;
    const event: LiveEvent = {
      type: "entity",
      data: { aggregateType: "note", eventType: "note.created", createdAt: "2026-01-01" },
    };
    for (const emit of listeners) {
      emit(event);
      emit(event);
      emit(event);
    }
    await waitFor(() => expect(entry()?.disabled).toBe(true));
    expect(entry()?.subtitle).toBe("kumiko.list.createCapReached");
    expect(usageRequests).toBe(2);
  });
});

describe("HomeList start page on Android", () => {
  const originalOs = Platform.OS;
  beforeEach(() => {
    Object.defineProperty(Platform, "OS", { value: "android", configurable: true });
  });
  afterEach(() => {
    Object.defineProperty(Platform, "OS", { value: originalOs, configurable: true });
    networkLost = false;
  });

  test("the search page keeps the last counters without network, under one line of its own", async () => {
    let state: PageVisibilityState = "visible";
    const listeners = new Set<() => void>();
    const visibility: Store<PageVisibilityState> = {
      getSnapshot: () => state,
      subscribe: (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    };
    const moveTo = (next: PageVisibilityState): void => {
      state = next;
      for (const listener of [...listeners]) listener();
    };
    render(
      <PageVisibilityProvider value={visibility}>
        <StaleNoticeProvider>{startPage([], [], false)}</StaleNoticeProvider>
      </PageVisibilityProvider>,
    );
    await waitFor(() =>
      expect(screen.getByTestId("list-count-ops:nav:tickets").textContent).toBe("7"),
    );
    fireEvent.click(screen.getByTestId("sidebar-search"));
    const page = within(screen.getByTestId("android-page"));
    await waitFor(() =>
      expect(page.getByTestId("list-count-ops:nav:tickets").textContent).toBe("7"),
    );

    networkLost = true;
    act(() => moveTo("hidden"));
    act(() => moveTo("visible"));

    await waitFor(() => page.getByTestId("kumiko-screen-offline"));
    expect(page.getAllByTestId("kumiko-screen-offline")).toHaveLength(1);
    expect(page.getByTestId("list-count-ops:nav:tickets").textContent).toBe("7");
  });

  test("the search is a pill above the cards, not a field in the header, and the plus leaves the bar", () => {
    const specs: Specs = [];
    render(startPage([], specs, false));
    screen.getByTestId("sidebar-search");
    expect(specs).toEqual([]);
  });

  test("the pill opens a full-page search with the menu below; a hit opens and closes it, back closes it", async () => {
    const navigations: unknown[] = [];
    render(startPage(navigations, [], false));
    expect(screen.queryByTestId("android-page")).toBeNull();
    fireEvent.click(screen.getByTestId("sidebar-search"));
    screen.getByTestId("android-page");
    // The menu entries stand on the page as well as on the start page behind it.
    expect(screen.getAllByTestId("nav-ops:nav:tickets")).toHaveLength(2);

    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "printer" } });
    await waitFor(() => screen.getByTestId("search-hit-ops:nav:tickets-t-1"));
    fireEvent.click(screen.getByTestId("search-hit-ops:nav:tickets-t-1"));
    expect(navigations.at(-1)).toMatchObject({ entity: "ticket", id: "t-1" });
    await finishModalCloseAnimation();
    expect(screen.queryByTestId("android-page")).toBeNull();

    fireEvent.click(screen.getByTestId("sidebar-search"));
    screen.getByTestId("android-page");
    fireEvent.click(screen.getByTestId("android-page-back"));
    await finishModalCloseAnimation();
    expect(screen.queryByTestId("android-page")).toBeNull();
  });

  test("several create targets open a list of them from the floating button", () => {
    const navigations: unknown[] = [];
    render(startPage(navigations, [], false));
    expect(screen.queryByTestId("fab-target-create:ticket-edit")).toBeNull();
    fireEvent.click(screen.getByTestId("fab"));
    expect(screen.getByTestId("fab-target-create:note-edit").textContent).toContain("New note");
    fireEvent.click(screen.getByTestId("fab-target-create:ticket-edit"));
    expect(navigations.at(-1)).toMatchObject({ screenId: "ticket-edit" });
  });

  test("with the floating button the scrolling menu keeps room below its last row", () => {
    render(startPage([], [], false));
    screen.getByTestId("fab");
    // react-native-web puts the refresh control before the content container.
    const content = screen.getByTestId("nav-list").lastElementChild;
    expect(content === null ? "" : getComputedStyle(content).paddingBottom).toBe("96px");
  });

  test("a single create target opens at once", () => {
    const navigations: unknown[] = [];
    render(
      startPage(navigations, [], false, [
        node("overview", "Overview", true),
        node("tickets", "Tickets"),
      ]),
    );
    fireEvent.click(screen.getByTestId("fab"));
    expect(navigations.at(-1)).toMatchObject({ screenId: "ticket-edit" });
    expect(screen.queryByTestId("fab-target-create:ticket-edit")).toBeNull();
  });
});
