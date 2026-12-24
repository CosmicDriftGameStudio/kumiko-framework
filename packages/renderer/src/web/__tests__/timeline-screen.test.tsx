import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from "bun:test";
import type { TimelineScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import type { ReactNode } from "react";
import { isRecord } from "../../headless/is-record.ts";
import {
  type ClientActionHandler,
  ClientActionsProvider,
  NavProvider,
  TimelineBodyProvider,
} from "../../index.ts";
import { useBrowserNavApi } from "../app/nav.tsx";
import { WebTimelineBody } from "../app/timeline-body.tsx";
import { ToastActionNotifier } from "../app/toast-action-notifier.tsx";
import { ToastProvider } from "../primitives/toast.tsx";
import { failure, liveEvents } from "./_kumiko-screen-helpers.tsx";
import {
  act,
  click,
  inShell,
  type MountScreenOptions,
  mountScreen,
  precedes,
  screen,
  waitFor,
  within,
} from "./test-utils.tsx";

const YEAR = new Date().getFullYear();
const on = (monthDay: string) => `${YEAR}-${monthDay}`;
const WHOLE_YEAR = { from: on("01-01"), to: on("12-31") };
const EVENTS = "app:query:events";
const SEASONS = "app:query:seasons";
const GAPS = "app:query:gaps";
const NEXT_GAP = "app:query:next-gap";

const eventsLane = { id: "events", label: "Events", query: EVENTS };
const seasonsLane = { id: "seasons", label: "Seasons", query: SEASONS };
const gapsStat = {
  kind: "stat" as const,
  id: "gaps",
  label: "Gaps",
  query: GAPS,
  valueField: "count",
};
const gapsPanel = { kind: "stat-group" as const, id: "kpis", stats: [gapsStat] };
const gapsAnswer = { [GAPS]: { count: "42" } };

type Entry = Readonly<Record<string, unknown>>;
const flag = (start: string, title: string, extra: Entry = {}): Entry => ({
  id: title,
  start: on(start),
  title,
  kind: "flag",
  ...extra,
});
const bar = (start: string, end: string, title: string, extra: Entry = {}) =>
  flag(start, title, { end: on(end), kind: "bar", ...extra });

function BrowserNav({ children }: { readonly children: ReactNode }): ReactNode {
  const nav = useBrowserNavApi({ hasWorkspaces: false });
  return <NavProvider value={nav}>{children}</NavProvider>;
}

type Options = MountScreenOptions & {
  /** Entries of the lane Events. */
  readonly entries?: readonly Entry[];
  readonly clientActions?: Readonly<Record<string, ClientActionHandler>>;
};

/** The year view with the lanes Seasons and Events, on the browser's own navigation. */
function openTimeline(extra: Partial<TimelineScreenDefinition> = {}, options: Options = {}) {
  const { entries = [], clientActions = {}, answers, frame = (view) => view, ...rest } = options;
  const { queries } = mountScreen(
    {
      id: "schedule",
      type: "timeline",
      defaultView: "year",
      lanes: [seasonsLane, eventsLane],
      ...extra,
    },
    {
      ...rest,
      answers: { [EVENTS]: entries, ...answers },
      frame: (view, schema) => (
        <BrowserNav>
          <ToastProvider>
            <ToastActionNotifier>
              <ClientActionsProvider value={clientActions}>
                <TimelineBodyProvider value={WebTimelineBody}>
                  {frame(view, schema)}
                </TimelineBodyProvider>
              </ClientActionsProvider>
            </ToastActionNotifier>
          </ToastProvider>
        </BrowserNav>
      ),
    },
  );
  /** Payloads sent so far, of one query or of all. */
  const payloads = (query?: string) =>
    queries
      .filter(({ type }) => query === undefined || type === query)
      .map(({ payload }) => (isRecord(payload) ? payload : {}));
  return { payloads };
}

const openEntries = async (...entries: readonly Entry[]) => {
  const view = openTimeline({}, { entries });
  await waitFor(() => expect(titled()).toHaveLength(entries.length));
  return view;
};

const okHandler = () =>
  mock(async (_payload: Readonly<Record<string, unknown>>) => ({ ok: true as const }));
const neverAnswers = () => new Promise<never>(() => {});
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const findButton = (name: string) => screen.findByRole("button", { name });
const press = async (name: string) => click(await findButton(name));
/** Names of the shown lanes; the toasts are a region too. */
const lanes = () =>
  screen
    .queryAllByRole("region")
    .map((region) => region.getAttribute("aria-label"))
    .filter((name) => name !== "Notifications (F8)");
const lane = (name: string) => screen.getByRole("region", { name });
const disabled = (element: HTMLElement) => element.hasAttribute("disabled");
const pressed = (name: string) => button(name).getAttribute("aria-pressed") === "true";
const location = () => decodeURIComponent(window.location.pathname + window.location.search);
const titled = () => [...document.querySelectorAll("[data-label]")];
/** Where each shown entry carries its label, by title. */
const labelSides = () =>
  Object.fromEntries(
    titled().map((entry) => [entry.getAttribute("title"), entry.getAttribute("data-label")]),
  );
const shareRow = (first: string, second: string) =>
  screen.getByTitle(first).parentElement === screen.getByTitle(second).parentElement;

describe("timeline entries", () => {
  test.each([
    ["overlap", bar("02-01", "04-30", "A"), bar("03-01", "05-31", "B"), false],
    // Each bar reserves the room of the label beside it.
    ["are thin and close together", bar("06-01", "06-03", "A"), bar("06-10", "06-12", "B"), false],
    ["stand far apart", bar("06-01", "06-03", "A"), bar("09-01", "09-03", "B"), true],
  ])("two bars that %s", async (_name, first, second, sharesRow) => {
    await openEntries(first, second);
    expect(shareRow("A", "B")).toBe(sharesRow);
  });

  test("two entries with the same id both show, without a duplicate key warning", async () => {
    const errors = spyOn(console, "error").mockImplementation(() => {});
    try {
      const twins = ["First", "Second"].map((title) => bar("02-01", "02-10", title, { id: "dup" }));
      await openEntries(...twins);
      expect(Object.keys(labelSides())).toEqual(["First", "Second"]);
      expect(errors.mock.calls.filter((call) => String(call[0]).includes("same key"))).toEqual([]);
    } finally {
      errors.mockRestore();
    }
  });

  test("the label stands inside a wide bar, beside a thin one, left of it at the edge", async () => {
    await openEntries(
      bar("06-01", "06-03", "Thin"),
      bar("02-01", "04-30", "Wide"),
      bar("12-28", "12-30", "Edge"),
    );
    expect(labelSides()).toEqual({ Thin: "right", Wide: "inside", Edge: "left" });
    expect(within(screen.getByTitle("Thin")).getByText("Thin").textContent).toBe("Thin");
  });

  test("a flag shows its label with the subtitle and flips left at the right edge", async () => {
    await openEntries(flag("03-10", "Easter", { subtitle: "Sun" }), flag("12-30", "Eve"));
    expect(labelSides()).toEqual({ "Easter — Sun": "right", Eve: "left" });
    expect(screen.getByTitle("Easter — Sun").textContent).toBe("EasterSun");
  });

  test("clicking an entry with a screen navigates with its id", async () => {
    await openEntries(bar("06-01", "06-20", "Gala", { id: "ev-7", screen: "event-detail" }));
    await press("Gala");
    expect(location()).toMatch(/event-detail.*ev-7/);
  });

  test("a bar opens its screen with its own entityId and params, not the row id", async () => {
    const target = { screen: "event-detail", entityId: "ev-9", params: { tab: "episodes" } };
    await openEntries(bar("06-01", "06-20", "Finale", { id: "staffel:ev-9", ...target }));
    await press("Finale");
    expect(location()).toMatch(/event-detail.*ev-9/);
    expect(location()).not.toContain("staffel:");
    expect(new URLSearchParams(window.location.search).get("tab")).toBe("episodes");
  });

  test("a gap with a clientAction runs it with its payload and shows no toast", async () => {
    const handler = okHandler();
    const clientAction = { action: "app:suggest", payload: { day: "x" } };
    const extra = { kind: "gap", screen: "event-detail", clientAction };
    const entries = [bar("06-01", "06-20", "Free slot", extra)];
    openTimeline({}, { entries, clientActions: { "app:suggest": handler } });
    await press("Free slot");
    await waitFor(() => expect(handler).toHaveBeenCalledTimes(1));
    expect(handler.mock.calls[0]?.[0]).toEqual({ day: "x" });
    expect(screen.queryByRole("status")).toBeNull();
    expect(location()).not.toContain("event-detail");
  });

  test("a gap without a target is not a button", async () => {
    await openEntries(bar("06-01", "06-20", "Idle", { kind: "gap" }));
    expect(screen.queryByRole("button", { name: "Idle" })).toBeNull();
  });

  describe("on a laid-out track, where titles are measured", () => {
    const originalObserver = globalThis.ResizeObserver;
    const originalGetContext = HTMLCanvasElement.prototype.getContext;
    beforeEach(() => {
      globalThis.ResizeObserver = class {
        constructor(private readonly callback: ResizeObserverCallback) {}
        observe(target: Element): void {
          const entry = { target, contentRect: { width: 1000 } } as ResizeObserverEntry;
          this.callback([entry], this as unknown as ResizeObserver);
        }
        unobserve(): void {}
        disconnect(): void {}
      };
      HTMLCanvasElement.prototype.getContext = (() => ({
        font: "",
        measureText: (text: string) => ({ width: text.length * 6 }),
      })) as unknown as typeof HTMLCanvasElement.prototype.getContext;
    });
    afterEach(() => {
      globalThis.ResizeObserver = originalObserver;
      HTMLCanvasElement.prototype.getContext = originalGetContext;
    });

    test("pins whose labels fit between them share a row", async () => {
      await openEntries(flag("03-01", "Pin"), flag("04-03", "Pin B"));
      expect(shareRow("Pin", "Pin B")).toBe(true);
    });

    test("a bar carries its label only when title and subtitle fit, else beside it", async () => {
      const long = "Weihnachten, Neujahr und der ganze Rest";
      await openEntries(
        bar("03-01", "04-30", long),
        bar("07-01", "08-30", "Short", { subtitle: "F1" }),
        bar("09-10", "09-29", "YT", { subtitle: "F5 bis F8 und mehr" }),
      );
      expect(labelSides()).toEqual({
        [long]: "right",
        "Short — F1": "inside",
        "YT — F5 bis F8 und mehr": "right",
      });
      expect(screen.getByTitle(long).textContent).toContain(long);
    });
  });
});

describe("timeline lanes", () => {
  describe("answers that break the contract", () => {
    const INVALID = "This lane answered in an unexpected shape.";
    beforeEach(() => {
      spyOn(console, "warn").mockImplementation(() => {});
    });
    afterEach(() => mock.restore());

    test("a broken row is dropped with a banner, the valid rows stay", async () => {
      const broken = { id: "bad", start: "nope", title: "Broken", kind: "bar" };
      openTimeline({}, { entries: [bar("02-01", "02-10", "Fine"), broken] });
      await screen.findByText("Fine");
      expect(await screen.findAllByText(INVALID)).toHaveLength(1);
      expect(screen.queryByText("Broken")).toBeNull();
    });

    test("every lane with a broken answer shows the banner", async () => {
      const broken = { rows: [{ broken: true }] };
      openTimeline({}, { answers: { [SEASONS]: broken, [EVENTS]: broken } });
      expect(await screen.findAllByText(INVALID)).toHaveLength(2);
    });
  });

  // The lane query name has no entity segment, so only the declaration can make it live.
  test("an entry added by someone else appears after the live signal", async () => {
    let entries = [bar("02-01", "03-01", "Spring")];
    const { frame, emit } = liveEvents();
    openTimeline(
      {},
      {
        answers: { [EVENTS]: () => ({ rows: entries }) },
        feature: { queryLiveEntities: { [EVENTS]: ["season"] } },
        frame,
      },
    );
    await screen.findByTitle("Spring");
    entries = [...entries, bar("06-01", "07-01", "Summer")];
    act(() => emit("season"));
    expect((await screen.findByTitle("Summer")).textContent).toContain("Summer");
  });

  test("a lane pick narrows, 'All lanes' is pressed while every lane shows", async () => {
    openTimeline();
    await findButton("All lanes");
    const chips = () => ["All lanes", "Events", "Seasons"].filter(pressed);
    expect(chips()).toEqual(["All lanes"]);
    await press("Events");
    expect([chips(), lanes()]).toEqual([["Events"], ["Events"]]);
    // Picking the last missing lane shows every lane again, so the next pick narrows once more.
    await press("Seasons");
    expect([chips(), lanes()]).toEqual([["All lanes"], ["Seasons", "Events"]]);
    await press("Events");
    expect([chips(), lanes()]).toEqual([["Events"], ["Events"]]);
    await press("All lanes");
    expect([chips(), lanes()]).toEqual([["All lanes"], ["Seasons", "Events"]]);
  });

  const storeLane = { id: "store", label: "Store", query: "app:query:store" };
  const withStoreLane = {
    lanes: [seasonsLane, { ...storeLane, views: ["quarter", "month"] }],
  } satisfies Partial<TimelineScreenDefinition>;

  test("a lane limited to other views and its chip are absent, and appear with them", async () => {
    openTimeline(withStoreLane);
    await findButton("Seasons");
    expect(lanes()).toEqual(["Seasons"]);
    expect(screen.queryByRole("button", { name: "Store" })).toBeNull();
    await press("Quarter");
    expect(lanes()).toEqual(["Seasons", "Store"]);
    expect(pressed("Store")).toBe(false);
  });

  test("lanes stay visible when the view switch leaves only hidden ones", async () => {
    openTimeline(withStoreLane);
    await press("Quarter");
    await press("Store");
    expect(lanes()).toEqual(["Store"]);
    await press("Year");
    expect(lanes()).toEqual(["Seasons"]);
  });

  test("a lane with an icon shows it before its name", async () => {
    openTimeline({ lanes: [{ ...seasonsLane, icon: "film" }, eventsLane] });
    await findButton("Seasons");
    expect(lane("Seasons").querySelector("h3 svg")).not.toBeNull();
    expect(lane("Events").querySelector("h3 svg")).toBeNull();
  });
});

describe("timeline window", () => {
  test("the year view asks for the year and shows twelve months without scrolling", async () => {
    const { payloads } = openTimeline();
    const format = new Intl.DateTimeFormat("en", { month: "short", timeZone: "UTC" });
    const months = Array.from({ length: 12 }, (_, month) =>
      format.format(Date.UTC(YEAR, month, 1)),
    );
    for (const month of months) await screen.findByText(month);
    expect(document.body.innerHTML).not.toContain("overflow-x");
    expect(payloads(EVENTS)).toEqual([expect.objectContaining(WHOLE_YEAR)]);
    expect(button(`Previous ${YEAR - 1}`).textContent).toBe(String(YEAR - 1));
    expect(button(`Next ${YEAR + 1}`).textContent).toBe(String(YEAR + 1));
  });

  const day = (isoDate: unknown) => Date.parse(`${isoDate}T00:00:00Z`) / 86_400_000;

  test("the quarter rolls: 17 weeks from last week's Monday, stepped by 13 weeks", async () => {
    const { payloads } = openTimeline({ defaultView: "quarter" });
    await screen.findByText("Week");
    const first = payloads(EVENTS)[0];
    const from = day(first?.["from"]);
    expect(new Date(from * 86_400_000).getUTCDay()).toBe(1);
    expect(day(first?.["to"]) - from).toBe(17 * 7 - 1);
    await press("Next");
    await waitFor(() => expect(day(payloads(EVENTS).at(-1)?.["from"]) - from).toBe(13 * 7));
  });

  test("picking the active view again keeps the shown window", async () => {
    const { payloads } = openTimeline({ defaultView: "quarter" });
    await press("Quarter");
    await press("Quarter");
    const windows = new Set(payloads(EVENTS).map((payload) => payload["from"]));
    expect(windows.size).toBe(1);
  });
});

describe("timeline filter and panels", () => {
  const filter = {
    payloadKey: "market",
    label: "Market",
    options: [{ value: "de", label: "Germany" }],
  };
  const panels = [gapsPanel];

  test("a filter option goes to lanes and panels with the window, 'All' removes it", async () => {
    const { payloads } = openTimeline({ filter, panels }, { answers: gapsAnswer });
    const markets = () => [EVENTS, SEASONS, GAPS].map((query) => payloads(query).at(-1));
    const both = (payload: Entry) => [payload, payload, payload].map(expect.objectContaining);
    await screen.findByText("42");
    expect(markets()).toEqual(both(WHOLE_YEAR));
    expect(payloads().filter((payload) => "market" in payload)).toEqual([]);
    expect(pressed("All")).toBe(true);

    await press("Germany");
    await waitFor(() => expect(markets()).toEqual(both({ ...WHOLE_YEAR, market: "de" })));
    expect(pressed("Germany")).toBe(true);

    const before = payloads(EVENTS).length;
    await press("All");
    await waitFor(() => expect(payloads(EVENTS).length).toBeGreaterThan(before));
    expect(Object.keys(payloads(EVENTS).at(-1) ?? {})).not.toContain("market");
  });

  test("a filter with allLabel names its clearing chip with that label", async () => {
    openTimeline({ filter: { ...filter, allLabel: "All markets" } });
    await findButton("All markets");
    expect(pressed("All markets")).toBe(true);
    expect(screen.queryByRole("button", { name: "All" })).toBeNull();
  });

  test("panels stand below the lanes, one whose visibleWhen does not hold is left out", async () => {
    const panel = (id: string, eq: boolean) => ({
      ...gapsPanel,
      id,
      visibleWhen: { query: "app:query:gate", field: "ready", eq },
      stats: [{ ...gapsStat, id: `${id}-stat`, label: `Stat ${id}` }],
    });
    const gated = [panel("shown", true), panel("hidden", false)];
    openTimeline(
      { panels: gated },
      { answers: { "app:query:gate": { ready: true }, ...gapsAnswer } },
    );
    const stat = await screen.findByText("Stat shown");
    expect(screen.queryByText("Stat hidden")).toBeNull();
    expect(precedes(lane("Events"), stat)).toBe(true);
  });
});

describe("timeline header actions", () => {
  const suggest = {
    kind: "clientAction",
    id: "suggest",
    label: "Suggest",
    action: "app:suggest",
    payload: { map: { prompt: "askPrompt" } },
  } as const;
  const openPlan = {
    kind: "navigate",
    id: "open-plan",
    label: "Open plan",
    screen: "plan-detail",
  } as const;
  const publish = {
    kind: "writeHandler",
    id: "publish",
    label: "Publish",
    handler: "app:write:publish",
    disabled: false,
  } as const;
  const actions = [suggest, openPlan];
  const actionsRecordQuery = NEXT_GAP;

  test("an action runs its clientAction with the payload from actionsRecordQuery", async () => {
    const handler = okHandler();
    const { payloads } = openTimeline(
      { actionsRecordQuery, actions },
      {
        answers: { [NEXT_GAP]: { askPrompt: "Fill 2027-03-01" } },
        clientActions: { "app:suggest": handler },
      },
    );
    await waitFor(() => expect(disabled(button("Suggest"))).toBe(false));
    expect(payloads(NEXT_GAP)[0]).toMatchObject(WHOLE_YEAR);
    await press("Suggest");
    await waitFor(() => expect(handler).toHaveBeenCalledTimes(1));
    expect(handler.mock.calls[0]?.[0]).toEqual({ prompt: "Fill 2027-03-01" });
  });

  test("while the actions row loads, only actions that need it are locked", async () => {
    openTimeline(
      { actionsRecordQuery, actions: [suggest, openPlan, publish] },
      { answers: { [NEXT_GAP]: neverAnswers } },
    );
    await findButton("Suggest");
    const names = ["Suggest", "Open plan", "Publish"];
    expect(names.filter((name) => disabled(button(name)))).toEqual(["Suggest", "Publish"]);
  });

  test("after a window change the actions stay locked until the new row arrives", async () => {
    const answer = (payload: Entry) =>
      payload["from"] === WHOLE_YEAR.from ? { askPrompt: "Fill" } : neverAnswers();
    openTimeline({ actionsRecordQuery, actions }, { answers: { [NEXT_GAP]: answer } });
    await waitFor(() => expect(disabled(button("Suggest"))).toBe(false));
    await press(`Next ${YEAR + 1}`);
    await waitFor(() => expect(disabled(button("Suggest"))).toBe(true));
  });

  test("when the actions row query fails, the navigate action stays clickable", async () => {
    openTimeline({ actionsRecordQuery, actions }, { answers: { [NEXT_GAP]: failure() } });
    await waitFor(() => expect(disabled(button("Open plan"))).toBe(false));
    await press("Open plan");
    expect(location()).toContain("plan-detail");
  });

  test("the shell header carries navigation, view switch and every action in one place", async () => {
    const many = ["One", "Two", "Three"].map((label) => ({ ...suggest, id: label, label }));
    const withIcon = { ...suggest, icon: "sparkles" } as const;
    openTimeline({ actions: [...many, withIcon] }, inShell);
    const header = within(await screen.findByRole("banner"));
    const navigation = [`Previous ${YEAR - 1}`, "Today", `Next ${YEAR + 1}`];
    for (const name of [...navigation, "One", "Two", "Three"]) {
      await header.findByRole("button", { name });
    }
    expect(header.getByRole("button", { name: "Suggest" }).querySelector("svg")).not.toBeNull();
    header.getByRole("group", { name: "View" });
    expect(header.queryByRole("button", { name: "More" })).toBeNull();
    expect(screen.getAllByRole("button", { name: "Today" })).toHaveLength(1);
  });

  test("the header names only the month; quarter and year leave the room to the title", async () => {
    openTimeline({ defaultView: "quarter" }, inShell);
    const header = within(await screen.findByRole("banner"));
    const beforeViews = () => header.getByRole("group", { name: "View" }).previousElementSibling;
    expect(beforeViews()?.tagName).toBe("BUTTON");
    await press("Month");
    await waitFor(() => expect(beforeViews()?.tagName).toBe("SPAN"));
    expect(beforeViews()?.textContent).toMatch(/\d{4}$/);
  });
});
