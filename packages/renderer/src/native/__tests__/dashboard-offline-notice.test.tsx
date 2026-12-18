import { afterEach, describe, expect, test } from "bun:test";
import type { DashboardScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import { act } from "@testing-library/react";
import type { ReactElement } from "react";
import {
  PageVisibilityProvider,
  type PageVisibilityState,
} from "../../context/page-visibility-context.tsx";
import type { Dispatcher, DispatcherError, QueryResult, Store } from "../../headless/index.ts";
import { createStaticLocaleResolver, LocaleProvider } from "../../i18n.tsx";
import {
  DispatcherProvider,
  kumikoDefaultTranslations,
  type NavApi,
  NavProvider,
  PrimitivesProvider,
} from "../../index.ts";
import {
  cleanup,
  createMockDispatcher,
  fireEvent,
  render,
  screen,
  waitFor,
} from "../../web/__tests__/test-utils.tsx";
import { mockSafeAreaContext } from "../test-setup/safe-area-mock.ts";

mockSafeAreaContext({ top: 0, left: 0, right: 0, bottom: 20 });

await import("../test-setup/react-native-web-alias.ts");
const { createNativePrimitives } = await import("../primitives.tsx");
const { NativeDashboardBody } = await import("../dashboard-body.tsx");
const { StaleNoticeProvider } = await import("../stale-notice-provider.tsx");
const { GapCollectorProvider } = await import("../placeholders.tsx");
const { createGapCollector } = await import("../gaps.ts");
const { ScreenHeaderContext } = await import("../screen-header.ts");
const { Platform } = await import("react-native");
const { retryAccessibilityProps } = await import("../dashboard-offline-notice.tsx");
const { ScreenRefreshContext, useScreenRefresh } = await import("../screen-refresh.tsx");

afterEach(cleanup);

const NETWORK_ERROR: DispatcherError = {
  code: "network_error",
  httpStatus: 0,
  i18nKey: "dispatcher.errors.network",
  message: "offline",
};

const SERVER_ERROR: DispatcherError = {
  code: "failed",
  httpStatus: 500,
  i18nKey: "errors.internal",
  message: "boom",
};

const dashboard: DashboardScreenDefinition = {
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
        },
        {
          kind: "stat",
          id: "late",
          label: "Late",
          query: "demo:query:late",
          valueField: "count",
        },
      ],
    },
  ],
};

const nav: NavApi = {
  route: undefined,
  navigate: () => {},
  replace: () => {},
  hrefFor: () => "",
  searchParams: {},
  setSearchParams: () => {},
};

type Network = {
  answer: QueryResult<unknown>;
  readonly asked: string[];
  readonly dispatcher: Dispatcher;
};

function networkAnswering(answer: QueryResult<unknown>): Network {
  const asked: string[] = [];
  const network: Network = {
    answer,
    asked,
    dispatcher: createMockDispatcher({
      query: async (qualifiedName: string) => {
        asked.push(qualifiedName);
        return network.answer;
      },
    }),
  };
  return network;
}

function homePage(network: Network, show: boolean): ReactElement {
  return (
    <LocaleProvider
      resolver={createStaticLocaleResolver()}
      fallbackBundles={[kumikoDefaultTranslations]}
    >
      <NavProvider value={nav}>
        <DispatcherProvider dispatcher={network.dispatcher} retainedAnswers={5}>
          <StaleNoticeProvider>
            <PrimitivesProvider value={createNativePrimitives()}>
              <GapCollectorProvider collector={createGapCollector()}>
                <ScreenHeaderContext
                  value={{ setSpec: () => {}, enableLargeTitle: () => {}, setTitle: () => {} }}
                >
                  {show ? (
                    <NativeDashboardBody
                      featureName="demo"
                      screen={dashboard}
                      translate={(key) => key}
                      asHome
                      embedded
                    />
                  ) : null}
                </ScreenHeaderContext>
              </GapCollectorProvider>
            </PrimitivesProvider>
          </StaleNoticeProvider>
        </DispatcherProvider>
      </NavProvider>
    </LocaleProvider>
  );
}

async function reopenedWith(network: Network, answer: QueryResult<unknown>): Promise<void> {
  const view = render(homePage(network, true));
  await waitFor(() => expect(screen.getByTestId("dashboard-home").textContent).toContain("5"));
  view.rerender(homePage(network, false));
  network.answer = answer;
  view.rerender(homePage(network, true));
}

describe("the start page without network", () => {
  test("shows one offline line with the time of the last answer and keeps the numbers", async () => {
    const network = networkAnswering({ isSuccess: true, data: { count: 5 } });
    await reopenedWith(network, { isSuccess: false, error: NETWORK_ERROR });

    const line = await waitFor(() => screen.getByTestId("kumiko-screen-offline"));
    expect(line.textContent).toMatch(/No connection, as of \d{2}:\d{2}/);
    expect(screen.getAllByTestId("kumiko-screen-offline")).toHaveLength(1);
    expect(screen.getAllByTestId("kumiko-screen-retry")).toHaveLength(1);
    expect(screen.queryByTestId("kumiko-screen-error")).toBeNull();
    expect(screen.getByTestId("dashboard-home").textContent).toContain("5");
  });

  test("the retry line loads every affected query again and goes away once they answer", async () => {
    const network = networkAnswering({ isSuccess: true, data: { count: 5 } });
    await reopenedWith(network, { isSuccess: false, error: NETWORK_ERROR });
    await waitFor(() => screen.getByTestId("kumiko-screen-offline"));
    network.asked.length = 0;

    network.answer = { isSuccess: true, data: { count: 7 } };
    fireEvent.click(screen.getByTestId("kumiko-screen-retry"));

    await waitFor(() => expect(screen.queryByTestId("kumiko-screen-offline")).toBeNull());
    expect([...new Set(network.asked)].sort()).toEqual(["demo:query:late", "demo:query:open"]);
    expect(screen.getByTestId("dashboard-home").textContent).toContain("7");
  });

  test("shows no line while every query answers", async () => {
    const network = networkAnswering({ isSuccess: true, data: { count: 5 } });
    await reopenedWith(network, { isSuccess: true, data: { count: 6 } });

    await waitFor(() => expect(screen.getByTestId("dashboard-home").textContent).toContain("6"));
    expect(screen.queryByTestId("kumiko-screen-offline")).toBeNull();
    expect(screen.queryByTestId("kumiko-screen-error")).toBeNull();
  });

  test("shows no such line when nothing was answered before", async () => {
    const network = networkAnswering({ isSuccess: false, error: NETWORK_ERROR });
    render(homePage(network, true));

    await waitFor(() => expect(network.asked.length).toBeGreaterThan(0));
    expect(screen.queryByTestId("kumiko-screen-offline")).toBeNull();
  });

  test("a server error is no offline case", async () => {
    const network = networkAnswering({ isSuccess: true, data: { count: 5 } });
    await reopenedWith(network, { isSuccess: false, error: SERVER_ERROR });

    await waitFor(() => expect(network.asked.length).toBeGreaterThan(2));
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

type Pull = { current: (() => void) | undefined };

// Stands in for the home list, which owns the pull and the return from the background.
function HomeHost({ pull, children }: { readonly pull: Pull; readonly children: ReactElement }) {
  const refresh = useScreenRefresh(true);
  pull.current = () => refresh.pullToRefresh.props.onRefresh?.();
  return <ScreenRefreshContext value={refresh.registry}>{children}</ScreenRefreshContext>;
}

function hostedHome(network: Network, visibility: Visibility, pull: Pull): ReactElement {
  return (
    <PageVisibilityProvider value={visibility}>
      <HomeHost pull={pull}>{homePage(network, true)}</HomeHost>
    </PageVisibilityProvider>
  );
}

describe("reloading the start page", () => {
  test("pulling it down loads every query again and a network failure shows one line", async () => {
    const network = networkAnswering({ isSuccess: true, data: { count: 5 } });
    const pull: Pull = { current: undefined };
    render(hostedHome(network, visibilityStore(), pull));
    await waitFor(() => expect(screen.getByTestId("dashboard-home").textContent).toContain("5"));
    expect(screen.queryByTestId("kumiko-screen-offline")).toBeNull();
    network.asked.length = 0;

    network.answer = { isSuccess: false, error: NETWORK_ERROR };
    act(() => pull.current?.());

    await waitFor(() => screen.getByTestId("kumiko-screen-offline"));
    expect([...new Set(network.asked)].sort()).toEqual(["demo:query:late", "demo:query:open"]);
    expect(screen.getAllByTestId("kumiko-screen-offline")).toHaveLength(1);
    expect(screen.getByTestId("dashboard-home").textContent).toContain("5");
  });

  test("pulling it down while the network is back takes the line away", async () => {
    const network = networkAnswering({ isSuccess: true, data: { count: 5 } });
    const pull: Pull = { current: undefined };
    render(hostedHome(network, visibilityStore(), pull));
    await waitFor(() => expect(screen.getByTestId("dashboard-home").textContent).toContain("5"));
    network.answer = { isSuccess: false, error: NETWORK_ERROR };
    act(() => pull.current?.());
    await waitFor(() => screen.getByTestId("kumiko-screen-offline"));

    network.answer = { isSuccess: true, data: { count: 8 } };
    act(() => pull.current?.());
    await waitFor(() => expect(screen.queryByTestId("kumiko-screen-offline")).toBeNull());
    expect(screen.getByTestId("dashboard-home").textContent).toContain("8");
  });

  test("coming back from the background loads it once more", async () => {
    const network = networkAnswering({ isSuccess: true, data: { count: 5 } });
    const visibility = visibilityStore();
    render(hostedHome(network, visibility, { current: undefined }));
    await waitFor(() => expect(screen.getByTestId("dashboard-home").textContent).toContain("5"));
    network.asked.length = 0;
    act(() => visibility.set("hidden"));
    expect(network.asked).toHaveLength(0);

    network.answer = { isSuccess: false, error: NETWORK_ERROR };
    act(() => visibility.set("visible"));

    await waitFor(() => screen.getByTestId("kumiko-screen-offline"));
    expect([...network.asked].sort()).toEqual(["demo:query:late", "demo:query:open"]);
  });
});

describe("the start page without network in the iPhone system look", () => {
  const originalOs = Platform.OS;
  afterEach(() => {
    Object.defineProperty(Platform, "OS", { value: originalOs, configurable: true });
  });

  test("a grey line instead of the banner, without a button", async () => {
    Object.defineProperty(Platform, "OS", { value: "ios", configurable: true });
    const network = networkAnswering({ isSuccess: true, data: { count: 5 } });
    await reopenedWith(network, { isSuccess: false, error: NETWORK_ERROR });

    const line = await waitFor(() => screen.getByTestId("kumiko-screen-offline"));
    expect(line.textContent).toMatch(/No connection, as of \d{2}:\d{2}/);
    expect(screen.queryByTestId("kumiko-screen-retry")).toBeNull();
    expect(screen.getByTestId("dashboard-home").textContent).toContain("5");
  });

  test("screen readers get the retry as an action", () => {
    let retried = 0;
    const props = retryAccessibilityProps("Retry", () => {
      retried += 1;
    });
    expect(props.accessibilityActions).toEqual([{ name: "retry", label: "Retry" }]);
    props.onAccessibilityAction?.({ nativeEvent: { actionName: "other" } } as never);
    expect(retried).toBe(0);
    props.onAccessibilityAction?.({ nativeEvent: { actionName: "retry" } } as never);
    expect(retried).toBe(1);
  });
});
