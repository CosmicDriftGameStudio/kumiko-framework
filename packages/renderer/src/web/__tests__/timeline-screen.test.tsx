import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from "bun:test";
import type { TimelineScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { isRecord } from "../../headless/is-record.ts";
import {
  type ClientActionHandler,
  ClientActionsProvider,
  DispatcherProvider,
  type FeatureSchema,
  KumikoScreen,
  NavProvider,
  TimelineBodyProvider,
} from "../../index.ts";
import { useBrowserNavApi } from "../app/nav.tsx";
import { WebTimelineBody } from "../app/timeline-body.tsx";
import { ToastActionNotifier } from "../app/toast-action-notifier.tsx";
import { PageHeaderSlotProvider } from "../layout/page-header-slot.tsx";
import { ShellHeader } from "../layout/shell-header.tsx";
import { ToastProvider } from "../primitives/toast.tsx";
import * as testUtils from "./test-utils.tsx";

const { createMockDispatcher, render, renderWithSidebar, screen, waitFor, within } = testUtils;
const FEATURE = "plan";
const YEAR = new Date().getFullYear();
const on = (monthDay: string) => `${YEAR}-${monthDay}`;
const WHOLE_YEAR = { from: on("01-01"), to: on("12-31") };
const INVALID = "This lane answered in an unexpected shape.";

function BrowserNav({ children }: { readonly children: ReactNode }): ReactNode {
  const nav = useBrowserNavApi({ hasWorkspaces: false });
  return <NavProvider value={nav}>{children}</NavProvider>;
}

const seasonsLane = { id: "seasons", label: "Seasons", query: "plan:query:seasons" };
const eventsLane = { id: "events", label: "Events", query: "plan:query:events" };
const definition: TimelineScreenDefinition = {
  id: "schedule",
  type: "timeline",
  defaultView: "year",
  lanes: [seasonsLane, eventsLane],
};
const quarterView: TimelineScreenDefinition = { ...definition, defaultView: "quarter" };
const marketFilter = {
  payloadKey: "market",
  label: "Market",
  options: [{ value: "de", label: "Germany" }],
};
const gapsStat = {
  kind: "stat" as const,
  id: "gaps",
  label: "Gaps",
  query: "plan:query:gaps",
  valueField: "count",
};
const gapsPanel = { kind: "stat-group" as const, id: "kpis", stats: [gapsStat] };
const gapsAnswer = { "plan:query:gaps": { count: "42" } };

type Row = {
  id: string;
  start: string;
  end?: string;
  title: string;
  subtitle?: string;
  kind: "bar" | "gap" | "flag";
  screen?: string;
  entityId?: string;
  params?: Record<string, string>;
  clientAction?: { action: string; payload?: Record<string, unknown> };
};
type RowExtra = Partial<Omit<Row, "id" | "start" | "title">>;

const flag = (id: string, start: string, title: string, extra: RowExtra = {}): Row => ({
  id,
  start: on(start),
  title,
  kind: "flag",
  ...extra,
});
const bar = (id: string, start: string, end: string, title: string, extra: RowExtra = {}): Row =>
  flag(id, start, title, { end: on(end), kind: "bar", ...extra });
const events = (...rows: Row[]) => ({ "plan:query:events": rows });

function renderTimeline(
  rowsByQuery: Readonly<Record<string, readonly Row[]>> = {},
  screenDefinition: TimelineScreenDefinition = definition,
  options: {
    readonly answers?: Readonly<Record<string, unknown>>;
    readonly failingQueries?: readonly string[];
    readonly pendingQueries?: readonly string[];
    /** Queries whose payload matches never answer; the others answer normally. */
    readonly pendingWhen?: (type: string, payload: Record<string, unknown>) => boolean;
    readonly clientActions?: Readonly<Record<string, ClientActionHandler>>;
    /** Renders below the app shell page-header slot like the real app. */
    readonly shell?: boolean;
  } = {},
) {
  const payloads: Record<string, unknown>[] = [];
  const payloadsByQuery = new Map<string, unknown>();
  const dispatcher = createMockDispatcher({
    query: async (type: string, payload: unknown) => {
      const record = isRecord(payload) ? payload : {};
      payloads.push(record);
      payloadsByQuery.set(type, payload);
      if (options.pendingQueries?.includes(type) || options.pendingWhen?.(type, record)) {
        return new Promise<never>(() => {});
      }
      if (options.failingQueries?.includes(type)) {
        const error = { code: "BOOM", httpStatus: 500, i18nKey: "errors.boom", message: "boom" };
        return { isSuccess: false, error };
      }
      const answer = options.answers?.[type];
      return { isSuccess: true, data: answer ?? { rows: rowsByQuery[type] ?? [] } };
    },
  });
  const schema: FeatureSchema = { featureName: FEATURE, entities: {}, screens: [screenDefinition] };
  const kumikoScreen = (
    <KumikoScreen schema={schema} qn={`${FEATURE}:screen:${screenDefinition.id}`} />
  );
  const mount = options.shell === true ? renderWithSidebar : render;
  mount(
    <BrowserNav>
      <ToastProvider>
        <ToastActionNotifier>
          <ClientActionsProvider value={options.clientActions ?? {}}>
            <DispatcherProvider dispatcher={dispatcher}>
              <TimelineBodyProvider value={WebTimelineBody}>
                {options.shell === true ? (
                  <PageHeaderSlotProvider>
                    <ShellHeader schema={{ features: [schema] }} />
                    {kumikoScreen}
                  </PageHeaderSlotProvider>
                ) : (
                  kumikoScreen
                )}
              </TimelineBodyProvider>
            </DispatcherProvider>
          </ClientActionsProvider>
        </ToastActionNotifier>
      </ToastProvider>
    </BrowserNav>,
  );
  return { payloads, payloadsByQuery };
}

const okHandler = () =>
  mock(async (_payload: Readonly<Record<string, unknown>>) => ({ ok: true as const }));
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const findButton = (name: string) => screen.findByRole("button", { name });
const region = (name: string) => screen.queryByRole("region", { name });
const findRegion = (name: string) => screen.findByRole("region", { name });
const disabled = (element: HTMLElement) => element.hasAttribute("disabled");
const pressed = (element: HTMLElement) => element.getAttribute("aria-pressed");
const labelSide = (element: HTMLElement) => element.getAttribute("data-label");
const rowOf = (title: string) => screen.getByTitle(title).parentElement;
const location = () => decodeURIComponent(window.location.pathname + window.location.search);
const twoRequests = (payloads: readonly unknown[]) =>
  waitFor(() => expect(payloads.length).toBeGreaterThanOrEqual(2));

function useLaidOutTrack(): void {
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
}

describe("timeline screen", () => {
  test("overlapping entries of one lane get a second row", async () => {
    const overlapping = [bar("a", "02-01", "04-30", "A"), bar("b", "03-01", "05-31", "B")];
    renderTimeline({ "plan:query:seasons": overlapping });
    await screen.findByTitle("A");
    expect(rowOf("A")).not.toBe(rowOf("B"));
  });

  test("two entries with the same id both show, without a duplicate key warning", async () => {
    const errors = spyOn(console, "error").mockImplementation(() => {});
    try {
      const twins = ["First", "Second"].map((title) => bar("dup", "02-01", "02-10", title));
      renderTimeline({ "plan:query:seasons": twins });
      await screen.findByText("First");
      await screen.findByText("Second");
      expect(errors.mock.calls.some((call) => String(call[0]).includes("same key"))).toBe(false);
    } finally {
      errors.mockRestore();
    }
  });

  test("a row that breaks the contract is dropped with a banner, the valid rows stay", async () => {
    const warn = spyOn(console, "warn").mockImplementation(() => {});
    try {
      const broken: Row = { id: "bad", start: "nope", title: "Broken", kind: "bar" };
      renderTimeline({ "plan:query:seasons": [bar("ok", "02-01", "02-10", "Fine"), broken] });
      await screen.findByText("Fine");
      expect(screen.queryByText("Broken")).toBeNull();
      expect((await screen.findByText(INVALID)).textContent).toBe(INVALID);
    } finally {
      warn.mockRestore();
    }
  });

  test("a lane answer that breaks the contract shows the invalid banner", async () => {
    const warn = spyOn(console, "warn").mockImplementation(() => {});
    const broken = { rows: [{ broken: true }] };
    const answers = { "plan:query:seasons": broken, "plan:query:events": broken };
    try {
      renderTimeline({}, definition, { answers });
      expect(await screen.findAllByText(INVALID)).toHaveLength(definition.lanes.length);
    } finally {
      warn.mockRestore();
    }
  });

  test("the year view shows twelve month columns and does not scroll sideways", async () => {
    renderTimeline();
    const format = new Intl.DateTimeFormat("en", { month: "short", timeZone: "UTC" });
    for (let month = 0; month < 12; month++) {
      await screen.findByText(format.format(Date.UTC(YEAR, month, 1)));
    }
    expect(document.body.innerHTML).not.toContain("overflow-x");
  });

  test("a lane query receives the visible window as ISO dates", async () => {
    const { payloads } = renderTimeline();
    await twoRequests(payloads);
    expect(payloads[0]).toMatchObject(WHOLE_YEAR);
  });

  test("clicking an entry with a screen navigates with its id", async () => {
    renderTimeline(events(bar("ev-7", "06-01", "06-20", "Gala", { screen: "event-detail" })));
    await userEvent.click(await findButton("Gala"));
    expect(window.location.pathname + window.location.search).toContain("event-detail");
    expect(location()).toContain("ev-7");
  });

  test("a bar opens its screen with its own entityId and params, not the row id", async () => {
    const target = { screen: "event-detail", entityId: "ev-9", params: { tab: "episodes" } };
    renderTimeline(events(bar("staffel:ev-9", "06-01", "06-20", "Finale", target)));
    await userEvent.click(await findButton("Finale"));
    expect(location()).toContain("event-detail");
    expect(location()).toContain("ev-9");
    expect(location()).not.toContain("staffel:");
    expect(new URLSearchParams(window.location.search).get("tab")).toBe("episodes");
  });

  test("a gap with a clientAction runs it with its payload and shows no toast", async () => {
    const handler = okHandler();
    const gap = bar("gap-1", "06-01", "06-20", "Free slot", {
      kind: "gap",
      screen: "event-detail",
      clientAction: { action: "plan:suggest", payload: { day: "x" } },
    });
    renderTimeline(events(gap), definition, { clientActions: { "plan:suggest": handler } });
    await userEvent.click(await findButton("Free slot"));
    await waitFor(() => expect(handler).toHaveBeenCalledTimes(1));
    expect(handler.mock.calls[0]?.[0]).toEqual({ day: "x" });
    expect(screen.queryByRole("status")).toBeNull();
    expect(window.location.search).not.toContain("event-detail");
  });

  test("a gap without a target is not a button", async () => {
    renderTimeline(events(bar("gap-2", "06-01", "06-20", "Idle", { kind: "gap" })));
    await screen.findByTitle("Idle");
    expect(screen.queryByRole("button", { name: "Idle" })).toBeNull();
  });

  test("a filter option adds its payload key to the lane query, 'All' removes it", async () => {
    const { payloads } = renderTimeline({}, { ...definition, filter: marketFilter });
    const germany = await findButton("Germany");
    await twoRequests(payloads);
    expect(payloads.every((payload) => !("market" in payload))).toBe(true);
    expect(pressed(button("All"))).toBe("true");

    await userEvent.click(germany);
    await waitFor(() => expect(payloads.at(-1)).toMatchObject({ market: "de" }));
    expect(pressed(germany)).toBe("true");

    const callsBeforeAll = payloads.length;
    await userEvent.click(button("All"));
    await waitFor(() => expect(payloads.length).toBeGreaterThan(callsBeforeAll));
    expect("market" in (payloads.at(-1) ?? {})).toBe(false);
  });

  test("a filter with allLabel names its clearing chip with that label", async () => {
    renderTimeline({}, { ...definition, filter: { ...marketFilter, allLabel: "All markets" } });
    expect(pressed(await findButton("All markets"))).toBe("true");
    expect(screen.queryByRole("button", { name: "All" })).toBeNull();
  });

  test("a panel shows its query value and the query got the window and the filter", async () => {
    const { payloadsByQuery } = renderTimeline(
      {},
      { ...definition, filter: marketFilter, panels: [gapsPanel] },
      { answers: gapsAnswer },
    );
    await screen.findByText("42");
    expect(payloadsByQuery.get("plan:query:gaps")).toMatchObject(WHOLE_YEAR);

    await userEvent.click(await findButton("Germany"));
    await waitFor(() =>
      expect(payloadsByQuery.get("plan:query:gaps")).toMatchObject({ market: "de" }),
    );
  });

  const suggestAction = {
    kind: "clientAction" as const,
    id: "suggest",
    label: "Suggest",
    action: "plan:suggest",
    payload: { map: { prompt: "askPrompt" } },
  };
  const openPlanAction = {
    kind: "navigate" as const,
    id: "open-plan",
    label: "Open plan",
    screen: "plan-detail",
  };
  const publishAction = {
    kind: "writeHandler" as const,
    id: "publish",
    label: "Publish",
    handler: "plan:write:publish",
    disabled: false,
  };
  const rowDependentActions: TimelineScreenDefinition = {
    ...definition,
    actionsRecordQuery: "plan:query:next-gap",
    actions: [suggestAction, openPlanAction],
  };

  test("an action button runs its clientAction with the payload from actionsRecordQuery", async () => {
    const handler = okHandler();
    const { payloadsByQuery } = renderTimeline(
      {},
      { ...rowDependentActions, actions: [suggestAction] },
      {
        answers: { "plan:query:next-gap": { askPrompt: "Fill 2027-03-01" } },
        clientActions: { "plan:suggest": handler },
      },
    );
    const suggest = await findButton("Suggest");
    await waitFor(() => expect(disabled(suggest)).toBe(false));
    expect(payloadsByQuery.get("plan:query:next-gap")).toMatchObject(WHOLE_YEAR);
    await userEvent.click(suggest);
    await waitFor(() => expect(handler).toHaveBeenCalledTimes(1));
    expect(handler.mock.calls[0]?.[0]).toEqual({ prompt: "Fill 2027-03-01" });
  });

  test.each([
    ["a writeHandler with a disabled condition", [openPlanAction, publishAction], "Publish"],
    ["an action that reads the row", [suggestAction, openPlanAction], "Suggest"],
  ])("while the actions row loads, only %s is locked", async (_case, actions, locked) => {
    renderTimeline(
      {},
      { ...rowDependentActions, actions },
      { pendingQueries: ["plan:query:next-gap"] },
    );
    expect(disabled(await findButton(locked))).toBe(true);
    expect(disabled(button("Open plan"))).toBe(false);
  });

  test("after a window change the actions stay locked until the new row arrives", async () => {
    let firstFrom: string | undefined;
    renderTimeline({}, rowDependentActions, {
      answers: { "plan:query:next-gap": { askPrompt: "Fill" } },
      pendingWhen: (type, payload) => {
        if (type !== "plan:query:next-gap") return false;
        firstFrom ??= String(payload["from"]);
        return payload["from"] !== firstFrom;
      },
    });
    const suggest = await findButton("Suggest");
    await waitFor(() => expect(disabled(suggest)).toBe(false));

    await userEvent.click(button(/^Next/));
    await waitFor(() => expect(disabled(button("Suggest"))).toBe(true));
  });

  test("when the actions row query fails, the navigate action stays clickable", async () => {
    renderTimeline({}, rowDependentActions, { failingQueries: ["plan:query:next-gap"] });
    const open = await findButton("Open plan");
    await waitFor(() => expect(disabled(open)).toBe(false));
    await userEvent.click(open);
    expect(window.location.pathname + window.location.search).toContain("plan-detail");
  });

  test("a lane chip hides its lane and shows it again", async () => {
    renderTimeline();
    await findRegion("Events");
    await userEvent.click(button("Events"));
    expect(region("Seasons")).toBeNull();
    screen.getByRole("region", { name: "Events" });
    await userEvent.click(button("Seasons"));
    await findRegion("Seasons");
    // Every lane shows again, which is the "All lanes" state: the next pick narrows once more.
    expect(pressed(button("All lanes"))).toBe("true");
    await userEvent.click(button("Events"));
    expect(region("Seasons")).toBeNull();
  });

  test("'All lanes' is pressed while every lane shows, a lane pick narrows, it resets", async () => {
    renderTimeline();
    const all = await findButton("All lanes");
    const chips = [all, button("Events"), button("Seasons")];
    expect(chips.map(pressed)).toEqual(["true", "false", "false"]);

    await userEvent.click(button("Events"));
    expect(chips.map(pressed)).toEqual(["false", "true", "false"]);

    await userEvent.click(all);
    await findRegion("Seasons");
    expect(pressed(all)).toBe("true");
    expect(pressed(button("Events"))).toBe("false");
  });

  test("the shell header carries navigation, view switch and every action in one place", async () => {
    const actions = ["One", "Two", "Three"].map((label) => ({
      kind: "clientAction" as const,
      id: label.toLowerCase(),
      label,
      action: `plan:${label.toLowerCase()}`,
    }));
    renderTimeline({}, { ...definition, actions }, { shell: true });
    const header = await screen.findByRole("banner");
    const navigation = [`Previous ${YEAR - 1}`, "Today", `Next ${YEAR + 1}`];
    for (const name of [...navigation, "One", "Two", "Three"]) {
      await within(header).findByRole("button", { name });
    }
    within(header).getByRole("group", { name: "View" });
    expect(within(header).queryByRole("button", { name: "More" })).toBeNull();
    const body = screen.getByRole("region", { name: "Events" }).parentElement;
    expect(body === null ? null : within(body).queryByRole("button", { name: "Today" })).toBeNull();
  });

  const daysBetween = (fromMs: number, isoDate: string | undefined) =>
    (Date.parse(`${isoDate}T00:00:00Z`) - fromMs) / 86_400_000;

  test("the quarter rolls: 17 weeks from last week's Monday, stepped by 13 weeks", async () => {
    const { payloads } = renderTimeline({}, quarterView);
    await twoRequests(payloads);
    const first = payloads[0] as { from: string; to: string };
    const fromMs = Date.parse(`${first.from}T00:00:00Z`);
    expect(new Date(fromMs).getUTCDay()).toBe(1);
    expect(daysBetween(fromMs, first.to)).toBe(17 * 7 - 1);
    await screen.findByText("Week");

    await userEvent.click(button("Next"));
    await waitFor(() => {
      const last = payloads.at(-1) as { from: string };
      expect(daysBetween(fromMs, last.from)).toBe(13 * 7);
    });
  });

  test("picking the active view again keeps the shown window", async () => {
    const { payloads } = renderTimeline({}, quarterView);
    await twoRequests(payloads);
    const firstFrom = payloads[0]?.["from"];
    const quarterButton = await findButton("Quarter");
    await userEvent.click(quarterButton);
    await userEvent.click(quarterButton);
    expect(new Set(payloads.map((payload) => payload["from"]))).toEqual(new Set([firstFrom]));
  });

  test("the year view's arrows name the neighbouring years", async () => {
    renderTimeline();
    expect((await findButton(`Previous ${YEAR - 1}`)).textContent).toBe(String(YEAR - 1));
    expect(button(`Next ${YEAR + 1}`).textContent).toBe(String(YEAR + 1));
  });

  test("two thin bars close together do not share a row, each reserves its label room", async () => {
    renderTimeline(
      events(
        bar("a", "06-01", "06-03", "First"),
        bar("b", "06-10", "06-12", "Second"),
        bar("c", "09-01", "09-03", "Third"),
      ),
    );
    await screen.findByTitle("First");
    expect(rowOf("First")).not.toBe(rowOf("Second"));
    expect(rowOf("First")).toBe(rowOf("Third"));
  });

  test("a bar too narrow for its title shows the label beside it, a wide one carries it", async () => {
    renderTimeline(
      events(
        bar("thin", "06-01", "06-03", "Thin"),
        bar("wide", "02-01", "04-30", "Wide"),
        bar("edge", "12-28", "12-30", "Edge"),
      ),
    );
    const thin = await screen.findByTitle("Thin");
    expect(labelSide(thin)).toBe("right");
    expect(within(thin).getByText("Thin").textContent).toBe("Thin");
    expect(labelSide(screen.getByTitle("Wide"))).toBe("inside");
    expect(labelSide(screen.getByTitle("Edge"))).toBe("left");
  });

  test("a flag shows its label with the subtitle and flips left at the right edge", async () => {
    const easterFlag = flag("a", "03-10", "Easter", { subtitle: "Sun" });
    renderTimeline(events(easterFlag, flag("b", "12-30", "Eve")));
    const easter = await screen.findByTitle("Easter — Sun");
    expect(easter.textContent).toBe("EasterSun");
    expect(labelSide(easter)).toBe("right");
    expect(labelSide(screen.getByTitle("Eve"))).toBe("left");
  });

  test("a lane with an icon shows it before its name", async () => {
    renderTimeline({}, { ...definition, lanes: [{ ...seasonsLane, icon: "film" }, eventsLane] });
    expect((await findRegion("Seasons")).querySelector("h3 svg")).not.toBeNull();
    expect(screen.getByRole("region", { name: "Events" }).querySelector("h3 svg")).toBeNull();
  });

  test("a panel whose visibleWhen gate does not hold is left out, one that holds shows", async () => {
    const panel = (id: string, eq: boolean) => ({
      kind: "stat-group" as const,
      id,
      label: `Panel ${id}`,
      visibleWhen: { query: "plan:query:gate", field: "ready", eq },
      stats: [{ ...gapsStat, id: `${id}-stat`, label: `Stat ${id}` }],
    });
    renderTimeline(
      {},
      { ...definition, panels: [panel("shown", true), panel("hidden", false)] },
      { answers: { "plan:query:gate": { ready: true }, ...gapsAnswer } },
    );
    await screen.findByText("Stat shown");
    expect(screen.queryByText("Stat hidden")).toBeNull();
  });

  test("panels stand below the lanes", async () => {
    renderTimeline({}, { ...definition, panels: [gapsPanel] }, { answers: gapsAnswer });
    const value = await screen.findByText("42");
    const lanes = screen.getByRole("region", { name: "Events" });
    expect(lanes.compareDocumentPosition(value) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe("timeline screen: lane views, action icon, measured labels", () => {
  const storeLane = { id: "store", label: "Store", query: "plan:query:store" };
  const withStoreLane: TimelineScreenDefinition = {
    ...definition,
    lanes: [seasonsLane, { ...storeLane, views: ["quarter", "month"] }],
  };

  test("a lane limited to the quarter view and its chip are absent in the year view", async () => {
    renderTimeline({}, withStoreLane);
    await findRegion("Seasons");
    expect(region("Store")).toBeNull();
    expect(screen.queryByRole("button", { name: "Store" })).toBeNull();

    await userEvent.click(button("Quarter"));
    await findRegion("Store");
    button("Store");
  });

  test("lanes stay visible when the view switch leaves only hidden ones", async () => {
    renderTimeline({}, withStoreLane);
    await userEvent.click(await findButton("Quarter"));
    await userEvent.click(await findButton("Store"));
    await userEvent.click(button("Year"));
    await findRegion("Seasons");
    expect(region("Store")).toBeNull();
  });

  test("a header action shows its icon", async () => {
    const actions: TimelineScreenDefinition["actions"] = [
      {
        kind: "clientAction",
        id: "suggest",
        label: "Suggest",
        action: "plan:suggest",
        icon: "sparkles",
      },
    ];
    renderTimeline({}, { ...definition, actions }, { shell: true });
    expect((await findButton("Suggest")).querySelector("svg")).not.toBeNull();
  });

  describe("with a laid-out track", () => {
    useLaidOutTrack();

    test("pins whose measured labels fit between them share a row", async () => {
      renderTimeline(events(flag("a", "03-01", "Pin"), flag("b", "04-03", "Pin B")));
      await screen.findByTitle("Pin");
      expect(rowOf("Pin")).toBe(rowOf("Pin B"));
    });

    test("a bar carries its title only when the measured title fits, else beside it", async () => {
      const longTitle = "Weihnachten, Neujahr und der ganze Rest";
      renderTimeline(
        events(bar("n", "03-01", "04-30", longTitle), bar("s", "07-01", "08-30", "Short")),
      );
      const narrow = await screen.findByTitle(longTitle);
      expect(labelSide(narrow)).toBe("right");
      expect(narrow.textContent).toContain(longTitle);
      expect(labelSide(screen.getByTitle("Short"))).toBe("inside");
    });
  });
});

describe("timeline screen: header priorities", () => {
  test("the header names only the month; quarter and year leave the room to the title", async () => {
    renderTimeline({}, quarterView, { shell: true });
    const header = await screen.findByRole("banner");
    const group = within(header).getByRole("group", { name: "View" });
    expect(group.previousElementSibling?.tagName).toBe("BUTTON");

    await userEvent.click(within(group).getByRole("button", { name: "Month" }));
    await waitFor(() => expect(group.previousElementSibling?.tagName).toBe("SPAN"));
    expect(group.previousElementSibling?.textContent).toMatch(/\d{4}$/);
  });

  describe("with a laid-out track", () => {
    useLaidOutTrack();

    test("a bar whose title fits but whose subtitle does not puts the label beside it", async () => {
      renderTimeline(
        events(
          bar("yt", "03-01", "03-20", "YT", { subtitle: "F5 bis F8 und mehr" }),
          bar("ok", "07-01", "08-30", "OK", { subtitle: "F1" }),
        ),
      );
      expect(labelSide(await screen.findByTitle("YT — F5 bis F8 und mehr"))).toBe("right");
      expect(labelSide(screen.getByTitle("OK — F1"))).toBe("inside");
    });
  });
});
