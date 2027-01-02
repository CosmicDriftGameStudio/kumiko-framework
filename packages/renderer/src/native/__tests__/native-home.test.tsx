import { describe, expect, test } from "bun:test";
import type { ScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import { type ComponentProps, type ComponentType, type ReactElement, useReducer } from "react";
import type { FeatureSchema } from "../../app/feature-schema.ts";
import { PageVisibilityProvider } from "../../context/page-visibility-context.tsx";
import type { NavNode, QueryResult } from "../../headless/index.ts";
import { type LiveEvent, LiveEventsProvider } from "../../sse/live-events.tsx";
import {
  act,
  createMockDispatcher,
  fireEvent,
  screen,
  waitFor,
  within,
} from "../../web/__tests__/test-utils.tsx";
import { absent, found, shows, statOf, textOf } from "./_dashboard-stage.tsx";
import {
  FORBIDDEN_ERROR,
  type NativeProviders,
  NETWORK_ERROR,
  onPlatform,
  recordedHeader,
  renderNative,
  switchableVisibility,
} from "./native-test-utils.tsx";

const { HomeList } = await import("../native-home.tsx");
const { ScreenReturnContext } = await import("../screen-return.ts");
const { homeDashboardOf } = await import("../home-groups.ts");
const { HomeNoticeContext } = await import("../home-screen-context.ts");
const { GapBoardContext } = await import("../shell-shared.ts");
const { createGapBoard } = await import("../gaps.ts");
const { AccountContext } = await import("../account-context.ts");
const { COLORS } = await import("../palette.ts");
const { finishModalCloseAnimation } = await import("./modal-animation.ts");

const editScreen = (entity: string): ScreenDefinition => ({
  id: `${entity}-edit`,
  type: "entityEdit",
  entity,
  layout: { sections: [{ columns: 1, fields: ["title"] }] },
});
const notes: ScreenDefinition = {
  id: "notes",
  type: "entityList",
  entity: "note",
  columns: ["title"],
  createScreen: "note-edit",
  createLabel: "New note",
};
const createTicket = {
  kind: "navigate",
  id: "create",
  label: "New ticket",
  screen: "ticket-edit",
  style: "primary",
} as const;
const failedStat = { ...statOf("failed", "Failed jobs"), tone: "negative" } as const;
const feature: FeatureSchema = {
  featureName: "ops",
  entities: {},
  screens: [
    {
      id: "overview",
      type: "dashboard",
      panels: [{ kind: "stat-group", id: "kpis", stats: [failedStat] }],
    },
    {
      id: "tickets",
      type: "projectionList",
      query: "ops:query:tickets",
      columns: ["title", "state"],
      searchable: true,
      detailFor: "ticket",
      toolbarActions: [createTicket],
    },
    notes,
    editScreen("ticket"),
    { ...editScreen("audit"), access: { roles: ["Auditor"] } },
  ],
  navs: [
    { id: "overview", label: "Overview", screen: "overview", home: true, order: 1 },
    { id: "tickets", label: "Tickets", screen: "tickets", order: 2 },
    { id: "notes", label: "Notes", screen: "notes", order: 3 },
  ],
};

const node = (id: string, label: string): NavNode => ({
  qualifiedName: `ops:nav:${id}`,
  label,
  screen: `ops:screen:${id}`,
  order: 0,
  children: [],
});
const homeNode = { ...node("overview", "Overview"), home: true };
const menuNodes = [homeNode, node("tickets", "Tickets"), node("notes", "Notes")];

const TICKETS = "nav-ops:nav:tickets";
const TICKET_COUNT = "list-count-ops:nav:tickets";
const HIT = "search-hit-ops:nav:tickets-t-1";

/** Seven tickets, one of them found by "printer"; the notes are forbidden. */
function ticketServer() {
  let lost = false;
  const singles: string[] = [];
  const batches: string[][] = [];
  const answer = (query: string, payload: unknown): QueryResult<unknown> => {
    if (lost) return { isSuccess: false, error: NETWORK_ERROR };
    if (query === "ops:query:note:list") return { isSuccess: false, error: FORBIDDEN_ERROR };
    if (query === "ops:query:failed") return { isSuccess: true, data: { count: 2 } };
    const search = payload instanceof Object && "search" in payload ? payload.search : undefined;
    if (search === undefined) return { isSuccess: true, data: { rows: [], total: 7 } };
    const rows = [{ id: "t-1", title: "Printer jam", state: "open" }];
    return { isSuccess: true, data: { rows: search === "printer" ? rows : [], nextCursor: null } };
  };
  const dispatcher = createMockDispatcher({
    query: async (query, payload) => {
      singles.push(query);
      return answer(query, payload);
    },
    queryBatch: async (queries) => {
      batches.push(queries.map(({ type }) => type));
      return queries.map(({ type, payload }) => answer(type, payload));
    },
  });
  const loseNetwork = () => {
    lost = true;
  };
  return { dispatcher, singles, batches, loseNetwork };
}

type HomeListProps = ComponentProps<typeof HomeList>;

/** The start page with a button that draws it again without any new input. */
function RedrawnHomeList(props: HomeListProps) {
  const [, redraw] = useReducer((times: number) => times + 1, 0);
  return (
    <>
      <button type="button" data-testid="redraw" onClick={redraw} />
      <HomeList {...props} />
    </>
  );
}

type HomeSetup = {
  /** Only the menu, no dashboard above it. */
  readonly menuOnly?: true;
  readonly list?: Partial<HomeListProps>;
  readonly notice?: ComponentType;
  readonly providers?: NativeProviders;
};

function renderHome({ menuOnly, list, notice, providers }: HomeSetup = {}) {
  const navigations: unknown[] = [];
  const header = recordedHeader();
  const server = ticketServer();
  const visibility = switchableVisibility();
  const returns: (() => void)[] = [];
  const onReturn = (reload: () => void) => {
    returns.push(reload);
    return () => {};
  };
  const comeBack = () => {
    for (const reload of returns) reload();
  };
  const homeDashboard = homeDashboardOf(menuNodes, { features: [feature] }, (label) => label);
  const page = (
    <ScreenReturnContext value={onReturn}>
      <PageVisibilityProvider value={visibility}>
        <GapBoardContext value={createGapBoard()}>
          <HomeNoticeContext value={notice}>
            <RedrawnHomeList
              nodes={menuNodes}
              features={[feature]}
              homeDashboard={menuOnly ? undefined : homeDashboard}
              {...list}
            />
          </HomeNoticeContext>
        </GapBoardContext>
      </PageVisibilityProvider>
    </ScreenReturnContext>
  );
  const view = renderNative(page, {
    nav: { navigate: (target) => void navigations.push(target) },
    dispatcher: server.dispatcher,
    header: { ...header, setTitle: () => {} },
    translations: {},
    appFeatures: [feature],
    ...providers,
  });
  const plus = () => header.specs.at(-1)?.buttons?.[0];
  const search = (text: string) => header.specs.at(-1)?.search?.onChangeText(text);
  return {
    view,
    page,
    navigations,
    specs: header.specs,
    server,
    visibility,
    comeBack,
    plus,
    search,
  };
}

function Notice(): ReactElement {
  return <div data-testid="app-notice">Heads up</div>;
}
const Silent = (): null => null;

describe("the start page", () => {
  test("a home dashboard sits above the groups, its entry leaves the menu", async () => {
    renderHome();
    await shows("dashboard-home-status", "2 Failed jobs");
    absent("nav-ops:nav:overview");
    screen.getByTestId(TICKETS);
  });

  test("without a home dashboard it stays the menu", () => {
    renderHome({ menuOnly: true });
    absent("dashboard-home-status");
    screen.getByTestId("nav-ops:nav:overview");
  });

  test.each([
    ["the system look the account row leads", false, ["account-row", TICKETS]],
    ["the app's own look the account row moves below", true, [TICKETS, "account-row"]],
  ])("in %s the menu", (_name, brandLook, order) => {
    const { page, view } = renderHome({ providers: { theme: { ...COLORS, brandLook } } });
    const user = { id: "u1", roles: [], displayName: "Ada" };
    const account = { user, workspaceChoice: undefined, entries: [], onSignOut: () => {} };
    view.update(<AccountContext value={account}>{page}</AccountContext>);
    const rows = screen.getAllByTestId(/^(account-row|nav-ops:nav:tickets)$/);
    expect(rows.map((row) => row.dataset["testid"])).toEqual(order);
  });

  test.each([[undefined], [true as const]])(
    "the app's notice leads it (menu only: %p)",
    (menuOnly) => {
      renderHome({ menuOnly, notice: Notice });
      const first = screen.getByTestId("nav-list").lastElementChild;
      expect(first?.querySelector('[data-testid="app-notice"]')).not.toBeNull();
    },
  );

  test("a notice that draws nothing leaves no gap above the menu", () => {
    const plain = renderHome({ menuOnly: true }).view;
    const before = plain.container.innerHTML;
    plain.unmount();
    const { view } = renderHome({ menuOnly: true, notice: Silent });
    expect(view.container.innerHTML).toBe(before);
  });

  test("the counters of all lists load in one batch, a failed list shows none", async () => {
    const { server } = renderHome({ menuOnly: true });
    await shows(TICKET_COUNT, "7");
    expect(textOf(TICKET_COUNT)).toBe("7");
    absent("list-count-ops:nav:notes");
    expect(server.batches).toEqual([["ops:query:tickets", "ops:query:note:list"]]);
    expect(server.singles).toEqual([]);
  });

  test("coming back to it reloads the counters and keeps the old ones meanwhile", async () => {
    const { server, comeBack } = renderHome({ menuOnly: true });
    await shows(TICKET_COUNT, "7");
    const loaded = server.batches.length;
    act(comeBack);
    expect(screen.getByTestId(TICKET_COUNT).textContent).toBe("7");
    await waitFor(() => expect(server.batches.length).toBeGreaterThan(loaded));
  });

  test("the plus menu lists the create targets of the lists, a re-render keeps it", () => {
    const { plus, specs } = renderHome();
    const menu = [
      { key: "create:ticket-edit", label: "New ticket" },
      { key: "create:note-edit", label: "New note" },
    ];
    expect(plus()).toMatchObject({ key: "create", symbol: "plus", menu });
    const before = specs.length;
    fireEvent.click(screen.getByTestId("redraw"));
    expect(specs).toHaveLength(before);
  });

  test("the app's own plus entries leave out an unknown and a forbidden screen", () => {
    const createEntries = [
      { screenId: "ticket-edit", label: "Report damage" },
      { screenId: "no-such-screen", label: "Typo" },
      { screenId: "audit-edit", label: "Audit" },
    ];
    const { plus } = renderHome({ list: { createEntries } });
    expect(plus()).toMatchObject({ key: "create:ticket-edit", label: "Report damage" });
    expect(plus()).not.toHaveProperty("menu");
  });

  test("searching shows hits by list, opens one and says so when nothing matches", async () => {
    const { search, navigations } = renderHome();
    act(() => search("printer"));
    const hit = await found(HIT);
    absent("dashboard-home-status");
    expect(hit.textContent).toContain("Printer jam");
    fireEvent.click(hit);
    expect(navigations.at(-1)).toMatchObject({ entity: "ticket", id: "t-1" });
    act(() => search("zzz"));
    await found("home-search-empty");
  });

  test("a full cap greys the menu entry; live events of the entity reload it once", async () => {
    let used = 1;
    let usageRequests = 0;
    const listeners = new Set<(event: LiveEvent) => void>();
    const dispatcher = createMockDispatcher({
      query: async (query) => {
        if (query !== "cap-overview:query:caps:usage") {
          return { isSuccess: true, data: { rows: [], nextCursor: null, total: 0 } };
        }
        usageRequests += 1;
        return { isSuccess: true, data: { rows: [{ id: "notes", used, limit: 2 }] } };
      },
    });
    const screens = [{ ...notes, createCap: "notes" }, editScreen("ticket")];
    const capped = { ...feature, screens };
    const { plus, page, view } = renderHome({
      menuOnly: true,
      list: { nodes: menuNodes.slice(2), features: [capped] },
      providers: { appFeatures: [capped], dispatcher },
    });
    const subscribe: ComponentProps<typeof LiveEventsProvider>["value"] = (entity, listener) => {
      if (entity !== "note") return () => {};
      listeners.add(listener);
      return () => listeners.delete(listener);
    };
    view.update(<LiveEventsProvider value={subscribe}>{page}</LiveEventsProvider>);
    await waitFor(() => expect(usageRequests).toBeGreaterThan(0));
    const requestsBefore = usageRequests;
    expect(plus()?.menu?.[0]?.disabled).toBeUndefined();

    used = 2;
    const data = { aggregateType: "note", eventType: "note.created", createdAt: "2026-01-01" };
    for (const emit of [...listeners, ...listeners, ...listeners]) emit({ type: "entity", data });
    await waitFor(() => expect(plus()?.menu?.[0]?.disabled).toBe(true));
    expect(plus()?.menu?.[0]?.subtitle).toBe("Limit reached");
    expect(usageRequests).toBe(requestsBefore + 1);
  });
});

describe("the start page on Android", () => {
  onPlatform("android");

  const openSearch = () => fireEvent.click(screen.getByTestId("sidebar-search"));

  test("the search page keeps the last counters without network, under one line", async () => {
    const { server, visibility } = renderHome({
      menuOnly: true,
      providers: { retainedAnswers: 5 },
    });
    await shows(TICKET_COUNT, "7");
    openSearch();
    const page = within(screen.getByTestId("android-page"));
    await waitFor(() => expect(page.getByTestId(TICKET_COUNT).textContent).toBe("7"));

    server.loseNetwork();
    act(() => visibility.set("hidden"));
    act(() => visibility.set("visible"));
    await waitFor(() => page.getByTestId("kumiko-screen-offline"));
    expect(page.getAllByTestId("kumiko-screen-offline")).toHaveLength(1);
    expect(page.getByTestId(TICKET_COUNT).textContent).toBe("7");
  });

  test("a search pill and a floating button replace the search field and plus of the bar", () => {
    const { specs } = renderHome({ menuOnly: true });
    screen.getByTestId("sidebar-search");
    expect(specs).toEqual([]);
    screen.getByTestId("fab");
    // The scrolling menu keeps room for the button; the content follows the refresh control.
    const content = screen.getByTestId("nav-list").lastElementChild;
    expect(content === null ? "" : getComputedStyle(content).paddingBottom).toBe("96px");
  });

  test("the pill opens a search page over the menu; a hit and back both close it", async () => {
    const { navigations } = renderHome({ menuOnly: true });
    absent("android-page");
    openSearch();
    screen.getByTestId("android-page");
    // The menu entries stand on the page as well as on the start page behind it.
    expect(screen.getAllByTestId(TICKETS)).toHaveLength(2);

    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "printer" } });
    fireEvent.click(await found(HIT));
    expect(navigations.at(-1)).toMatchObject({ entity: "ticket", id: "t-1" });
    await finishModalCloseAnimation();
    absent("android-page");

    openSearch();
    fireEvent.click(screen.getByTestId("android-page-back"));
    await finishModalCloseAnimation();
    absent("android-page");
  });

  test("several create targets open a list of them from the floating button", () => {
    const { navigations } = renderHome({ menuOnly: true });
    absent("fab-target-create:ticket-edit");
    fireEvent.click(screen.getByTestId("fab"));
    expect(textOf("fab-target-create:note-edit")).toContain("New note");
    fireEvent.click(screen.getByTestId("fab-target-create:ticket-edit"));
    expect(navigations.at(-1)).toMatchObject({ screenId: "ticket-edit" });
  });

  test("a single create target opens at once", () => {
    const list = { nodes: menuNodes.slice(0, 2) };
    const { navigations } = renderHome({ menuOnly: true, list });
    fireEvent.click(screen.getByTestId("fab"));
    expect(navigations.at(-1)).toMatchObject({ screenId: "ticket-edit" });
    absent("fab-target-create:ticket-edit");
  });
});
