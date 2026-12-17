import { afterEach, describe, expect, spyOn, test } from "bun:test";
import type { DashboardScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import { type ReactElement, useState } from "react";
import {
  PageVisibilityProvider,
  type PageVisibilityState,
} from "../../context/page-visibility-context.tsx";
import type {
  Dispatcher,
  DispatcherError,
  NavNode,
  QueryResult,
  Store,
} from "../../headless/index.ts";
import { createStaticLocaleResolver, LocaleProvider } from "../../i18n.tsx";
import {
  DispatcherProvider,
  kumikoDefaultTranslations,
  type NavApi,
  NavProvider,
  PrimitivesProvider,
} from "../../index.ts";
import {
  act,
  cleanup,
  createMockDispatcher,
  render,
  screen,
  waitFor,
} from "../../web/__tests__/test-utils.tsx";
import type { HomeEntry, HomeGroup } from "../home-groups.ts";
import type { HomeListTarget } from "../home-lists.ts";
import { mockSafeAreaContext } from "../test-setup/safe-area-mock.ts";

mockSafeAreaContext({ top: 0, left: 0, right: 0, bottom: 20 });

await import("../test-setup/react-native-web-alias.ts");
const { EntryGroup } = await import("../home-parts.tsx");
const { NativeDashboardBody } = await import("../dashboard-body.tsx");
const { createNativePrimitives } = await import("../primitives.tsx");
const { GapCollectorProvider } = await import("../placeholders.tsx");
const { createGapCollector } = await import("../gaps.ts");
const { ScreenHeaderContext } = await import("../screen-header.ts");
const { StaleNoticeProvider } = await import("../stale-notice-provider.tsx");
const { OfflineNoticeProvider } = await import("../dashboard-offline-notice.tsx");
const { ScreenRefreshContext, useScreenRefresh } = await import("../screen-refresh.tsx");

afterEach(cleanup);

const NETWORK_ERROR: DispatcherError = {
  code: "network_error",
  httpStatus: 0,
  i18nKey: "dispatcher.errors.network",
  message: "offline",
};

const badgeEntry: HomeEntry = {
  qualifiedName: "ops:nav:inbox",
  label: "Inbox",
  screen: "ops:screen:inbox",
  icon: undefined,
  badge: { query: "ops:query:unread", field: "count" } as NavNode["badge"],
  home: false,
};
const listEntry: HomeEntry = {
  qualifiedName: "ops:nav:tickets",
  label: "Tickets",
  screen: "ops:screen:tickets",
  icon: undefined,
  badge: undefined,
  home: false,
};
const group: HomeGroup = { title: undefined, entries: [badgeEntry, listEntry] };
const targets = new Map<string, HomeListTarget>([
  [
    listEntry.qualifiedName,
    {
      entry: listEntry,
      query: "ops:query:tickets",
      basePayload: {},
      searchable: false,
      columns: [],
      entityName: undefined,
      creates: [],
    },
  ],
]);

type Network = { answer: (qn: string) => QueryResult<unknown>; readonly asked: string[] };

function answering(count: number): (qn: string) => QueryResult<unknown> {
  return (qn) => ({
    isSuccess: true,
    data: qn === "ops:query:unread" ? { count } : { rows: [], nextCursor: null, total: count },
  });
}

function dispatcherOf(network: Network): Dispatcher {
  return createMockDispatcher({
    query: async (qn: string) => {
      network.asked.push(qn);
      return network.answer(qn);
    },
    queryBatch: async (queries) =>
      queries.map((query) => {
        network.asked.push(query.type);
        return network.answer(query.type);
      }),
  });
}

const nav: NavApi = {
  route: undefined,
  navigate: () => {},
  replace: () => {},
  hrefFor: () => "",
  searchParams: {},
  setSearchParams: () => {},
};

type Pull = { current: (() => void) | undefined };

function Host({ pull }: { readonly pull: Pull }): ReactElement {
  const refresh = useScreenRefresh(true);
  pull.current = () => refresh.pullToRefresh.props.onRefresh?.();
  return (
    <ScreenRefreshContext value={refresh.registry}>
      <OfflineNoticeProvider>
        <EntryGroup group={group} targets={targets} onOpen={() => {}} />
      </OfflineNoticeProvider>
    </ScreenRefreshContext>
  );
}

function menu(network: Network, pull: Pull): ReactElement {
  return (
    <LocaleProvider
      resolver={createStaticLocaleResolver()}
      fallbackBundles={[kumikoDefaultTranslations]}
    >
      <NavProvider value={nav}>
        <DispatcherProvider dispatcher={dispatcherOf(network)} retainedAnswers={5}>
          <StaleNoticeProvider>
            <Host pull={pull} />
          </StaleNoticeProvider>
        </DispatcherProvider>
      </NavProvider>
    </LocaleProvider>
  );
}

describe("pulling the start page menu down", () => {
  test("keeps the last counters without network and shows exactly one offline line", async () => {
    const network: Network = { answer: answering(4), asked: [] };
    const pull: Pull = { current: undefined };
    render(menu(network, pull));
    await waitFor(() => expect(screen.getByTestId("home-badge").textContent).toBe("4"));
    await waitFor(() =>
      expect(screen.getByTestId("list-count-ops:nav:tickets").textContent).toBe("4"),
    );
    network.asked.length = 0;

    network.answer = () => ({ isSuccess: false, error: NETWORK_ERROR });
    act(() => pull.current?.());

    await waitFor(() => screen.getByTestId("kumiko-screen-offline"));
    expect(screen.getAllByTestId("kumiko-screen-offline")).toHaveLength(1);
    expect(screen.getByTestId("home-badge").textContent).toBe("4");
    expect(screen.getByTestId("list-count-ops:nav:tickets").textContent).toBe("4");
    expect([...new Set(network.asked)].sort()).toEqual(["ops:query:tickets", "ops:query:unread"]);
  });

  test("a server error still hides a counter", async () => {
    const network: Network = { answer: answering(4), asked: [] };
    const pull: Pull = { current: undefined };
    render(menu(network, pull));
    await waitFor(() => expect(screen.getByTestId("home-badge").textContent).toBe("4"));

    network.answer = () => ({
      isSuccess: false,
      error: { code: "failed", httpStatus: 500, i18nKey: "errors.internal", message: "boom" },
    });
    act(() => pull.current?.());

    await waitFor(() => expect(screen.queryByTestId("home-badge")).toBeNull());
    expect(screen.queryByTestId("kumiko-screen-offline")).toBeNull();
  });
});

type Visibility = Store<PageVisibilityState> & { set: (next: PageVisibilityState) => void };

function visibilityStore(): Visibility {
  let state: PageVisibilityState = "visible";
  const listeners = new Set<() => void>();
  return {
    getSnapshot: () => state,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    set: (next) => {
      state = next;
      for (const listener of [...listeners]) listener();
    },
  };
}

function statScreen(
  stat: Record<string, unknown>,
  extra: Partial<DashboardScreenDefinition> = {},
): DashboardScreenDefinition {
  return {
    id: "home",
    type: "dashboard",
    panels: [
      {
        kind: "stat-group",
        id: "kpis",
        stats: [
          {
            kind: "stat",
            id: "open",
            label: "Open",
            query: "demo:query:open",
            valueField: "count",
            ...stat,
          },
        ],
      },
    ],
    ...extra,
  } as DashboardScreenDefinition;
}

function StatusPage({
  dispatcher,
  pull,
  redraw,
  screen: dashboard,
  visibility,
}: {
  readonly screen: DashboardScreenDefinition;
  readonly visibility: Visibility;
  readonly dispatcher: Dispatcher;
  readonly pull: Pull;
  readonly redraw: Pull;
}): ReactElement {
  const [, setTick] = useState(0);
  redraw.current = () => setTick((tick) => tick + 1);
  const refresh = useScreenRefresh(true);
  pull.current = () => refresh.pullToRefresh.props.onRefresh?.();
  return (
    <PageVisibilityProvider value={visibility}>
      <LocaleProvider
        resolver={createStaticLocaleResolver()}
        fallbackBundles={[kumikoDefaultTranslations]}
      >
        <NavProvider value={nav}>
          <DispatcherProvider dispatcher={dispatcher} retainedAnswers={5}>
            <StaleNoticeProvider>
              <PrimitivesProvider value={createNativePrimitives()}>
                <GapCollectorProvider collector={createGapCollector()}>
                  <ScreenHeaderContext
                    value={{
                      setSpec: () => {},
                      enableLargeTitle: () => {},
                      setTitle: () => {},
                    }}
                  >
                    <ScreenRefreshContext value={refresh.registry}>
                      <NativeDashboardBody
                        featureName="demo"
                        screen={dashboard}
                        translate={(key) => key}
                        asHome
                        embedded
                      />
                    </ScreenRefreshContext>
                  </ScreenHeaderContext>
                </GapCollectorProvider>
              </PrimitivesProvider>
            </StaleNoticeProvider>
          </DispatcherProvider>
        </NavProvider>
      </LocaleProvider>
    </PageVisibilityProvider>
  );
}

describe("the status card after a pull", () => {
  test("shows the time of the new answer although the figures did not change", async () => {
    const morning = Date.UTC(2026, 0, 5, 8, 12);
    const clock = spyOn(Date, "now").mockReturnValue(morning);
    try {
      const network: Network = { answer: answering(5), asked: [] };
      const dispatcher = dispatcherOf(network);
      const pull: Pull = { current: undefined };
      const redraw: Pull = { current: undefined };
      render(
        <StatusPage
          screen={statScreen({})}
          visibility={visibilityStore()}
          dispatcher={dispatcher}
          pull={pull}
          redraw={redraw}
        />,
      );
      const card = await waitFor(() => screen.getByTestId("dashboard-home-status"));
      const before = card.textContent;

      clock.mockReturnValue(morning + 3 * 60 * 60 * 1000);
      act(() => pull.current?.());
      await waitFor(() =>
        expect(screen.getByTestId("dashboard-home-status").textContent).not.toBe(before),
      );
      const afterPull = screen.getByTestId("dashboard-home-status").textContent;

      // The card tells when the answer came, not when the screen last drew.
      clock.mockReturnValue(morning + 5 * 60 * 60 * 1000);
      act(() => redraw.current?.());
      expect(screen.getByTestId("dashboard-home-status").textContent).toBe(afterPull);
    } finally {
      clock.mockRestore();
    }
  });
});

describe("the status card tells the truth", () => {
  test("a tile whose field is missing in the answer leaves the card away", async () => {
    const network: Network = {
      answer: () => ({ isSuccess: true, data: { other: 1, count: null } }),
      asked: [],
    };
    render(
      <StatusPage
        screen={statScreen({ resultField: "count" })}
        visibility={visibilityStore()}
        dispatcher={dispatcherOf(network)}
        pull={{ current: undefined }}
        redraw={{ current: undefined }}
      />,
    );
    await waitFor(() => expect(network.asked.length).toBeGreaterThan(0));
    await act(async () => {});
    expect(screen.queryByTestId("dashboard-home-status")).toBeNull();
  });

  test("a tile that loses its figure takes the card away; without network the card stays", async () => {
    const network: Network = {
      answer: () => ({ isSuccess: true, data: { count: { count: 0 } } }),
      asked: [],
    };
    const pull: Pull = { current: undefined };
    render(
      <StatusPage
        screen={statScreen({ resultField: "count" })}
        visibility={visibilityStore()}
        dispatcher={dispatcherOf(network)}
        pull={pull}
        redraw={{ current: undefined }}
      />,
    );
    await waitFor(() => screen.getByTestId("dashboard-home-status"));

    network.answer = () => ({ isSuccess: false, error: NETWORK_ERROR });
    act(() => pull.current?.());
    await waitFor(() => screen.getByTestId("kumiko-screen-offline"));
    screen.getByTestId("dashboard-home-status");

    network.answer = () => ({ isSuccess: true, data: { count: null } });
    act(() => pull.current?.());
    await waitFor(() => expect(screen.queryByTestId("dashboard-home-status")).toBeNull());
  });

  test("the time keeps running with the polling although the answer stays the same", async () => {
    const morning = Date.UTC(2026, 0, 5, 8, 12);
    const clock = spyOn(Date, "now").mockReturnValue(morning);
    try {
      const network: Network = { answer: answering(5), asked: [] };
      const visibility = visibilityStore();
      render(
        <StatusPage
          screen={statScreen({}, { refresh: { seconds: 5 } })}
          visibility={visibility}
          dispatcher={dispatcherOf(network)}
          pull={{ current: undefined }}
          redraw={{ current: undefined }}
        />,
      );
      const before = (await waitFor(() => screen.getByTestId("dashboard-home-status"))).textContent;

      // Coming back to the page polls once, without a loading flag and with the same answer.
      clock.mockReturnValue(morning + 3 * 60 * 60 * 1000);
      act(() => visibility.set("visible"));

      await waitFor(() =>
        expect(screen.getByTestId("dashboard-home-status").textContent).not.toBe(before),
      );
    } finally {
      clock.mockRestore();
    }
  });
});
