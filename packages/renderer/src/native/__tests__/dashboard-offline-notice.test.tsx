import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import { act } from "@testing-library/react";
import { fireEvent, screen, waitFor } from "../../web/__tests__/test-utils.tsx";
import {
  absent,
  found,
  openDashboard,
  type Panel,
  shows,
  statOf,
  textOf,
} from "./_dashboard-stage.tsx";
import { NETWORK_ERROR, networkAnswering, onPlatform, SERVER_ERROR } from "./native-test-utils.tsx";

const { retryAccessibilityProps } = await import("../dashboard-offline-notice.tsx");

const OFFLINE = "kumiko-screen-offline";
const RETRY = "kumiko-screen-retry";
// The figure and not the whole page: the time on the page has digits too.
const FIGURE = "dashboard-stat-open";
const STATUS = "dashboard-home-status";

const twoStats: Panel = {
  kind: "stat-group",
  id: "kpis",
  stats: [statOf("open", "Open"), statOf("late", "Late")],
};
const BOTH_QUERIES = ["ops:query:late", "ops:query:open"];

type Setup = Parameters<typeof openDashboard>[1];
function openHome(data: unknown, panel: Panel = twoStats, setup: Setup = {}) {
  const network = networkAnswering(data);
  const page = openDashboard([panel], {
    embedded: true,
    providers: { dispatcher: network.dispatcher, retainedAnswers: 5, nativePrimitives: true },
    ...setup,
  });
  const askedOnce = () => [...new Set(network.asked)].sort();
  return { network, page, askedOnce };
}

/** The start page once answered with 5; its queries so far are forgotten. */
async function openAnsweredHome() {
  const home = openHome({ count: 5 });
  await shows(FIGURE, "5");
  absent(OFFLINE);
  home.network.asked.length = 0;
  return home;
}

describe("the start page without network", () => {
  test("one offline line with the time of the last answer, retry loads all again", async () => {
    const { network, page, askedOnce } = await openAnsweredHome();
    network.fail(NETWORK_ERROR);
    page.reopen();
    const line = await found(OFFLINE);
    expect(line.textContent).toMatch(/No connection, as of \d{2}:\d{2}/);
    expect(screen.getAllByTestId(OFFLINE)).toHaveLength(1);
    expect(screen.getAllByTestId(RETRY)).toHaveLength(1);
    absent("kumiko-screen-error");
    expect(textOf(FIGURE)).toContain("5");

    network.asked.length = 0;
    network.succeed({ count: 7 });
    fireEvent.click(screen.getByTestId(RETRY));
    await waitFor(() => absent(OFFLINE));
    expect(askedOnce()).toEqual(BOTH_QUERIES);
    expect(textOf(FIGURE)).toContain("7");
  });

  test("shows no line while every query answers", async () => {
    const { network, page } = await openAnsweredHome();
    network.succeed({ count: 6 });
    page.reopen();
    await shows(FIGURE, "6");
    absent(OFFLINE);
    expect(screen.queryByTestId("kumiko-screen-error")).toBeNull();
  });

  test("shows no such line when nothing was answered before", async () => {
    const network = networkAnswering(undefined);
    network.fail(NETWORK_ERROR);
    openDashboard([twoStats], {
      embedded: true,
      providers: { dispatcher: network.dispatcher, retainedAnswers: 5, nativePrimitives: true },
    });
    await waitFor(() => expect(network.asked.length).toBeGreaterThan(0));
    await act(async () => {});
    absent(OFFLINE);
  });

  test("a server error is no offline case", async () => {
    const { network, page } = await openAnsweredHome();
    network.fail(SERVER_ERROR);
    page.reopen();
    await waitFor(() => expect(network.asked.length).toBeGreaterThan(0));
    await act(async () => {});
    absent(OFFLINE);
  });

  test("pulling it down loads every query again, until the network is back", async () => {
    const { network, page, askedOnce } = await openAnsweredHome();
    network.fail(NETWORK_ERROR);
    page.pull();
    await found(OFFLINE);
    expect(askedOnce()).toEqual(BOTH_QUERIES);
    expect(screen.getAllByTestId(OFFLINE)).toHaveLength(1);
    expect(textOf(FIGURE)).toContain("5");

    network.succeed({ count: 8 });
    page.pull();
    await waitFor(() => absent(OFFLINE));
    expect(textOf(FIGURE)).toContain("8");
  });

  test("coming back from the background loads it once more", async () => {
    const { network, page } = await openAnsweredHome();
    act(() => page.visibility.set("hidden"));
    expect(network.asked).toHaveLength(0);
    network.fail(NETWORK_ERROR);
    act(() => page.visibility.set("visible"));
    await found(OFFLINE);
    expect(network.asked.toSorted()).toEqual(BOTH_QUERIES);
  });

  describe("in the iPhone system look", () => {
    onPlatform("ios");

    test("a grey line instead of the banner, without a button", async () => {
      const { network, page } = await openAnsweredHome();
      network.fail(NETWORK_ERROR);
      page.reopen();
      const line = await found(OFFLINE);
      expect(line.textContent).toMatch(/No connection, as of \d{2}:\d{2}/);
      absent(RETRY);
      expect(textOf(FIGURE)).toContain("5");
    });

    test("screen readers get the retry as an action", () => {
      const onRetry = mock(() => {});
      const props = retryAccessibilityProps("Retry", onRetry);
      expect(props.accessibilityActions).toEqual([{ name: "retry", label: "Retry" }]);
      props.onAccessibilityAction?.({ nativeEvent: { actionName: "other" } } as never);
      expect(onRetry).not.toHaveBeenCalled();
      props.onAccessibilityAction?.({ nativeEvent: { actionName: "retry" } } as never);
      expect(onRetry).toHaveBeenCalledTimes(1);
    });
  });
});

describe("the status card tells the truth", () => {
  afterEach(() => mock.restore());

  const oneStat = (extra: object = {}): Panel => ({
    kind: "stat-group",
    id: "kpis",
    stats: [{ ...statOf("open", "Open"), ...extra }],
  });
  const nestedStat = oneStat({ resultField: "count" });

  /** Sets the clock to 08:12 plus these hours. */
  function clockFromMorning() {
    const clock = spyOn(Date, "now");
    const passHours = (hours: number) => clock.mockReturnValue(Date.UTC(2026, 0, 5, 8 + hours, 12));
    passHours(0);
    return passHours;
  }

  test("a pull shows the time of the new answer although the figures are the same", async () => {
    const passHours = clockFromMorning();
    const { page } = openHome({ count: 5 }, oneStat());
    const before = (await found(STATUS)).textContent;
    passHours(3);
    page.pull();
    await waitFor(() => expect(textOf(STATUS)).not.toBe(before));
    const afterPull = textOf(STATUS);

    // The card tells when the answer came, not when the screen last drew.
    passHours(5);
    page.redraw();
    expect(textOf(STATUS)).toBe(afterPull);
  });

  test("its time keeps running with the polling although the answer stays the same", async () => {
    const passHours = clockFromMorning();
    const { page } = openHome({ count: 5 }, oneStat(), {
      definition: { refresh: { seconds: 5 } },
    });
    const before = (await found(STATUS)).textContent;
    // Coming back to the page polls once, without a loading flag and with the same answer.
    passHours(3);
    act(() => page.visibility.set("visible"));
    await waitFor(() => expect(textOf(STATUS)).not.toBe(before));
  });

  test("a tile whose field is missing in the answer leaves the card away", async () => {
    const { network } = openHome({ other: 1, count: null }, nestedStat);
    await waitFor(() => expect(network.asked.length).toBeGreaterThan(0));
    await act(async () => {});
    absent(STATUS);
  });

  test("a tile that loses its figure takes it away; without network it stays", async () => {
    const { network, page } = openHome({ count: { count: 0 } }, nestedStat);
    await found(STATUS);
    network.fail(NETWORK_ERROR);
    page.pull();
    await found(OFFLINE);
    screen.getByTestId(STATUS);
    network.succeed({ count: null });
    page.pull();
    await waitFor(() => absent(STATUS));
  });
});
