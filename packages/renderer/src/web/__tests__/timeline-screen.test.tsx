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
import {
  createMockDispatcher,
  render,
  renderWithSidebar,
  screen,
  waitFor,
  within,
} from "./test-utils.tsx";

const FEATURE = "plan";
const YEAR = new Date().getFullYear();

function BrowserNav({ children }: { readonly children: ReactNode }): ReactNode {
  const nav = useBrowserNavApi({ hasWorkspaces: false });
  return <NavProvider value={nav}>{children}</NavProvider>;
}

const definition: TimelineScreenDefinition = {
  id: "schedule",
  type: "timeline",
  defaultView: "year",
  lanes: [
    { id: "seasons", label: "Seasons", query: "plan:query:seasons" },
    { id: "events", label: "Events", query: "plan:query:events" },
  ],
};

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

function renderTimeline(
  rowsByQuery: Readonly<Record<string, readonly Row[]>>,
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
): {
  readonly payloads: Record<string, unknown>[];
  readonly payloadsByQuery: Map<string, unknown>;
} {
  const payloads: Record<string, unknown>[] = [];
  const payloadsByQuery = new Map<string, unknown>();
  const dispatcher = createMockDispatcher({
    query: async (type: string, payload: unknown) => {
      payloads.push(isRecord(payload) ? payload : {});
      payloadsByQuery.set(type, payload);
      if (options.pendingQueries?.includes(type)) return new Promise<never>(() => {});
      if (options.pendingWhen?.(type, isRecord(payload) ? payload : {})) {
        return new Promise<never>(() => {});
      }
      if (options.failingQueries?.includes(type)) {
        return {
          isSuccess: false,
          error: { code: "BOOM", httpStatus: 500, i18nKey: "errors.boom", message: "boom" },
        };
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

describe("timeline screen", () => {
  test("overlapping entries of one lane get a second row", async () => {
    renderTimeline({
      "plan:query:seasons": [
        { id: "a", start: `${YEAR}-02-01`, end: `${YEAR}-04-30`, title: "A", kind: "bar" },
        { id: "b", start: `${YEAR}-03-01`, end: `${YEAR}-05-31`, title: "B", kind: "bar" },
      ],
    });
    await screen.findByTitle("A");
    const rowOfA = screen.getByTitle("A").parentElement;
    expect(rowOfA).not.toBe(screen.getByTitle("B").parentElement);
  });

  test("two entries with the same id both show, without a duplicate key warning", async () => {
    const errors = spyOn(console, "error").mockImplementation(() => {});
    try {
      renderTimeline({
        "plan:query:seasons": [
          { id: "dup", start: `${YEAR}-02-01`, end: `${YEAR}-02-10`, title: "First", kind: "bar" },
          { id: "dup", start: `${YEAR}-02-01`, end: `${YEAR}-02-10`, title: "Second", kind: "bar" },
        ],
      });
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
      renderTimeline({
        "plan:query:seasons": [
          { id: "ok", start: `${YEAR}-02-01`, end: `${YEAR}-02-10`, title: "Fine", kind: "bar" },
          { id: "bad", start: "nope", title: "Broken", kind: "bar" },
        ],
      });
      await screen.findByText("Fine");
      expect(screen.queryByText("Broken")).toBeNull();
      const banner = await screen.findByText("This lane answered in an unexpected shape.");
      expect(banner.textContent).toBe("This lane answered in an unexpected shape.");
    } finally {
      warn.mockRestore();
    }
  });

  test("the year view shows twelve month columns and does not scroll sideways", async () => {
    renderTimeline({});
    const monthLabels = Array.from({ length: 12 }, (_, month) =>
      new Intl.DateTimeFormat("en", { month: "short", timeZone: "UTC" }).format(
        Date.UTC(YEAR, month, 1),
      ),
    );
    for (const label of monthLabels) await screen.findByText(label);
    expect(document.body.innerHTML).not.toContain("overflow-x");
  });

  test("a lane query receives the visible window as ISO dates", async () => {
    const { payloads } = renderTimeline({});
    await waitFor(() => expect(payloads.length).toBeGreaterThanOrEqual(2));
    expect(payloads[0]).toMatchObject({ from: `${YEAR}-01-01`, to: `${YEAR}-12-31` });
  });

  test("clicking an entry with a screen navigates with its id", async () => {
    renderTimeline({
      "plan:query:events": [
        {
          id: "ev-7",
          start: `${YEAR}-06-01`,
          end: `${YEAR}-06-20`,
          title: "Gala",
          kind: "bar",
          screen: "event-detail",
        },
      ],
    });
    await userEvent.click(await screen.findByRole("button", { name: "Gala" }));
    expect(window.location.pathname + window.location.search).toContain("event-detail");
    expect(decodeURIComponent(window.location.search + window.location.pathname)).toContain("ev-7");
  });

  test("a bar opens its screen with its own entityId and params, not the composite row id", async () => {
    renderTimeline({
      "plan:query:events": [
        {
          id: "staffel:ev-9",
          start: `${YEAR}-06-01`,
          end: `${YEAR}-06-20`,
          title: "Finale",
          kind: "bar",
          screen: "event-detail",
          entityId: "ev-9",
          params: { tab: "episodes" },
        },
      ],
    });
    await userEvent.click(await screen.findByRole("button", { name: "Finale" }));
    const location = decodeURIComponent(window.location.pathname + window.location.search);
    expect(location).toContain("event-detail");
    expect(location).toContain("ev-9");
    expect(location).not.toContain("staffel:");
    expect(new URLSearchParams(window.location.search).get("tab")).toBe("episodes");
  });

  test("a gap with a clientAction runs it with its payload and shows no toast", async () => {
    const handler = mock(async (_payload: Readonly<Record<string, unknown>>) => ({
      ok: true as const,
    }));
    renderTimeline(
      {
        "plan:query:events": [
          {
            id: "gap-1",
            start: `${YEAR}-06-01`,
            end: `${YEAR}-06-20`,
            title: "Free slot",
            kind: "gap",
            screen: "event-detail",
            clientAction: { action: "plan:suggest", payload: { day: "x" } },
          },
        ],
      },
      definition,
      { clientActions: { "plan:suggest": handler } },
    );
    await userEvent.click(await screen.findByRole("button", { name: "Free slot" }));
    await waitFor(() => expect(handler).toHaveBeenCalledTimes(1));
    expect(handler.mock.calls[0]?.[0]).toEqual({ day: "x" });
    expect(screen.queryByRole("status")).toBeNull();
    expect(window.location.search).not.toContain("event-detail");
  });

  test("a gap without a target is not a button", async () => {
    renderTimeline({
      "plan:query:events": [
        {
          id: "gap-2",
          start: `${YEAR}-06-01`,
          end: `${YEAR}-06-20`,
          title: "Idle",
          kind: "gap",
        },
      ],
    });
    await screen.findByTitle("Idle");
    expect(screen.queryByRole("button", { name: "Idle" })).toBeNull();
  });

  test("picking a filter option adds its payload key to the lane query and 'all' removes it", async () => {
    const { payloads } = renderTimeline(
      {},
      {
        ...definition,
        filter: {
          payloadKey: "market",
          label: "Market",
          options: [{ value: "de", label: "Germany" }],
        },
      },
    );
    const germany = await screen.findByRole("button", { name: "Germany" });
    await waitFor(() => expect(payloads.length).toBeGreaterThanOrEqual(2));
    expect(payloads.every((payload) => !("market" in payload))).toBe(true);
    expect(screen.getByRole("button", { name: "All" }).getAttribute("aria-pressed")).toBe("true");

    await userEvent.click(germany);
    await waitFor(() => expect(payloads.at(-1)).toMatchObject({ market: "de" }));
    expect(germany.getAttribute("aria-pressed")).toBe("true");

    const callsBeforeAll = payloads.length;
    await userEvent.click(screen.getByRole("button", { name: "All" }));
    await waitFor(() => expect(payloads.length).toBeGreaterThan(callsBeforeAll));
    expect("market" in (payloads.at(-1) ?? {})).toBe(false);
  });

  test("a filter with allLabel names its clearing chip with that label", async () => {
    renderTimeline(
      {},
      {
        ...definition,
        filter: {
          payloadKey: "market",
          label: "Market",
          allLabel: "All markets",
          options: [{ value: "de", label: "Germany" }],
        },
      },
    );
    const allMarkets = await screen.findByRole("button", { name: "All markets" });
    expect(allMarkets.getAttribute("aria-pressed")).toBe("true");
    expect(screen.queryByRole("button", { name: "All" })).toBeNull();
  });

  test("a lane answer that breaks the contract shows the invalid banner", async () => {
    const warn = spyOn(console, "warn").mockImplementation(() => {});
    const dispatcher = createMockDispatcher({
      query: async () => ({ isSuccess: true, data: { rows: [{ broken: true }] } }),
    });
    const schema: FeatureSchema = { featureName: FEATURE, entities: {}, screens: [definition] };
    render(
      <BrowserNav>
        <DispatcherProvider dispatcher={dispatcher}>
          <TimelineBodyProvider value={WebTimelineBody}>
            <KumikoScreen schema={schema} qn={`${FEATURE}:screen:${definition.id}`} />
          </TimelineBodyProvider>
        </DispatcherProvider>
      </BrowserNav>,
    );
    const banners = await screen.findAllByText("This lane answered in an unexpected shape.");
    expect(banners).toHaveLength(definition.lanes.length);
    warn.mockRestore();
  });

  test("a panel shows its query value and the query got the window and the filter", async () => {
    const { payloadsByQuery } = renderTimeline(
      {},
      {
        ...definition,
        filter: {
          payloadKey: "market",
          label: "Market",
          options: [{ value: "de", label: "Germany" }],
        },
        panels: [
          {
            kind: "stat-group",
            id: "kpis",
            stats: [
              {
                kind: "stat",
                id: "gaps",
                label: "Gaps",
                query: "plan:query:gaps",
                valueField: "count",
              },
            ],
          },
        ],
      },
      { answers: { "plan:query:gaps": { count: "42" } } },
    );
    await screen.findByText("42");
    expect(payloadsByQuery.get("plan:query:gaps")).toMatchObject({
      from: `${YEAR}-01-01`,
      to: `${YEAR}-12-31`,
    });

    await userEvent.click(await screen.findByRole("button", { name: "Germany" }));
    await waitFor(() =>
      expect(payloadsByQuery.get("plan:query:gaps")).toMatchObject({ market: "de" }),
    );
  });

  test("an action button runs its clientAction with the payload picked from the actionsRecordQuery answer", async () => {
    const handler = mock(async (_payload: Readonly<Record<string, unknown>>) => ({
      ok: true as const,
    }));
    const { payloadsByQuery } = renderTimeline(
      {},
      {
        ...definition,
        actionsRecordQuery: "plan:query:next-gap",
        actions: [
          {
            kind: "clientAction",
            id: "suggest",
            label: "Suggest",
            action: "plan:suggest",
            payload: { map: { prompt: "askPrompt" } },
          },
        ],
      },
      {
        answers: { "plan:query:next-gap": { askPrompt: "Fill 2027-03-01" } },
        clientActions: { "plan:suggest": handler },
      },
    );
    const button = await screen.findByRole("button", { name: "Suggest" });
    await waitFor(() => expect(button.hasAttribute("disabled")).toBe(false));
    expect(payloadsByQuery.get("plan:query:next-gap")).toMatchObject({
      from: `${YEAR}-01-01`,
      to: `${YEAR}-12-31`,
    });
    await userEvent.click(button);
    await waitFor(() => expect(handler).toHaveBeenCalledTimes(1));
    expect(handler.mock.calls[0]?.[0]).toEqual({ prompt: "Fill 2027-03-01" });
  });

  const rowDependentActions: TimelineScreenDefinition = {
    ...definition,
    actionsRecordQuery: "plan:query:next-gap",
    actions: [
      {
        kind: "clientAction",
        id: "suggest",
        label: "Suggest",
        action: "plan:suggest",
        payload: { map: { prompt: "askPrompt" } },
      },
      { kind: "navigate", id: "open-plan", label: "Open plan", screen: "plan-detail" },
    ],
  };

  const gatedWriteActions: TimelineScreenDefinition = {
    ...definition,
    actionsRecordQuery: "plan:query:next-gap",
    actions: [
      { kind: "navigate", id: "open-plan", label: "Open plan", screen: "plan-detail" },
      {
        kind: "writeHandler",
        id: "publish",
        label: "Publish",
        handler: "plan:write:publish",
        disabled: false,
      },
    ],
  };

  test("a writeHandler with a disabled condition is locked while the row loads", async () => {
    renderTimeline({}, gatedWriteActions, { pendingQueries: ["plan:query:next-gap"] });
    const publish = await screen.findByRole("button", { name: "Publish" });
    expect(publish.hasAttribute("disabled")).toBe(true);
    expect(screen.getByRole("button", { name: "Open plan" }).hasAttribute("disabled")).toBe(false);
  });

  test("while the actions row loads, only actions that read it are locked", async () => {
    renderTimeline({}, rowDependentActions, { pendingQueries: ["plan:query:next-gap"] });
    const suggest = await screen.findByRole("button", { name: "Suggest" });
    expect(suggest.hasAttribute("disabled")).toBe(true);
    expect(screen.getByRole("button", { name: "Open plan" }).hasAttribute("disabled")).toBe(false);
  });

  test("after a window change the actions stay locked until the row of the new window arrives", async () => {
    let firstFrom: string | undefined;
    renderTimeline({}, rowDependentActions, {
      answers: { "plan:query:next-gap": { askPrompt: "Fill" } },
      pendingWhen: (type, payload) => {
        if (type !== "plan:query:next-gap") return false;
        firstFrom ??= String(payload["from"]);
        return payload["from"] !== firstFrom;
      },
    });
    const suggest = await screen.findByRole("button", { name: "Suggest" });
    await waitFor(() => expect(suggest.hasAttribute("disabled")).toBe(false));

    await userEvent.click(screen.getByRole("button", { name: /^Next/ }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Suggest" }).hasAttribute("disabled")).toBe(true),
    );
  });

  test("when the actions row query fails, the navigate action stays clickable", async () => {
    renderTimeline({}, rowDependentActions, { failingQueries: ["plan:query:next-gap"] });
    const open = await screen.findByRole("button", { name: "Open plan" });
    await waitFor(() => expect(open.hasAttribute("disabled")).toBe(false));
    await userEvent.click(open);
    expect(window.location.pathname + window.location.search).toContain("plan-detail");
  });

  test("a lane chip hides its lane and shows it again", async () => {
    renderTimeline({});
    await screen.findByRole("region", { name: "Events" });
    await userEvent.click(screen.getByRole("button", { name: "Events" }));
    expect(screen.queryByRole("region", { name: "Seasons" })).toBeNull();
    screen.getByRole("region", { name: "Events" });
    await userEvent.click(screen.getByRole("button", { name: "Seasons" }));
    await screen.findByRole("region", { name: "Seasons" });
    // Every lane shows again, which is the "All lanes" state: the next pick narrows once more.
    expect(screen.getByRole("button", { name: "All lanes" }).getAttribute("aria-pressed")).toBe(
      "true",
    );
    await userEvent.click(screen.getByRole("button", { name: "Events" }));
    expect(screen.queryByRole("region", { name: "Seasons" })).toBeNull();
  });

  test("'All lanes' is the only pressed chip while every lane shows; picking a lane narrows to it and 'All lanes' resets", async () => {
    renderTimeline({});
    const all = await screen.findByRole("button", { name: "All lanes" });
    const events = screen.getByRole("button", { name: "Events" });
    const seasons = screen.getByRole("button", { name: "Seasons" });
    expect(all.getAttribute("aria-pressed")).toBe("true");
    expect(events.getAttribute("aria-pressed")).toBe("false");
    expect(seasons.getAttribute("aria-pressed")).toBe("false");

    await userEvent.click(events);
    expect(all.getAttribute("aria-pressed")).toBe("false");
    expect(events.getAttribute("aria-pressed")).toBe("true");
    expect(seasons.getAttribute("aria-pressed")).toBe("false");

    await userEvent.click(all);
    await screen.findByRole("region", { name: "Seasons" });
    expect(all.getAttribute("aria-pressed")).toBe("true");
    expect(events.getAttribute("aria-pressed")).toBe("false");
  });

  test("the shell header carries the navigation, the view switch and every action in one place", async () => {
    renderTimeline(
      {},
      {
        ...definition,
        actions: [
          { kind: "clientAction", id: "one", label: "One", action: "plan:one" },
          { kind: "clientAction", id: "two", label: "Two", action: "plan:two" },
          { kind: "clientAction", id: "three", label: "Three", action: "plan:three" },
        ],
      },
      { shell: true },
    );
    const header = await screen.findByRole("banner");
    for (const name of [
      `Previous ${YEAR - 1}`,
      "Today",
      `Next ${YEAR + 1}`,
      "One",
      "Two",
      "Three",
    ]) {
      await within(header).findByRole("button", { name });
    }
    within(header).getByRole("group", { name: "View" });
    expect(within(header).queryByRole("button", { name: "More" })).toBeNull();
    const body = screen.getByRole("region", { name: "Events" }).parentElement;
    expect(body === null ? null : within(body).queryByRole("button", { name: "Today" })).toBeNull();
  });

  test("the quarter is a rolling window: 17 weeks from the Monday before this week, stepped by 13 weeks", async () => {
    const { payloads } = renderTimeline({}, { ...definition, defaultView: "quarter" });
    await waitFor(() => expect(payloads.length).toBeGreaterThanOrEqual(2));
    const first = payloads[0] as { from: string; to: string };
    const fromMs = Date.parse(`${first.from}T00:00:00Z`);
    expect(new Date(fromMs).getUTCDay()).toBe(1);
    expect((Date.parse(`${first.to}T00:00:00Z`) - fromMs) / 86_400_000).toBe(17 * 7 - 1);
    await screen.findByText("Week");

    await userEvent.click(screen.getByRole("button", { name: "Next" }));
    await waitFor(() => {
      const last = payloads.at(-1) as { from: string };
      expect((Date.parse(`${last.from}T00:00:00Z`) - fromMs) / 86_400_000).toBe(13 * 7);
    });
  });

  test("picking the active view again keeps the shown window", async () => {
    const { payloads } = renderTimeline({}, { ...definition, defaultView: "quarter" });
    await waitFor(() => expect(payloads.length).toBeGreaterThanOrEqual(2));
    const first = payloads[0] as { from: string; to: string };
    const quarterButton = await screen.findByRole("button", { name: "Quarter" });
    await userEvent.click(quarterButton);
    await userEvent.click(quarterButton);
    expect(new Set(payloads.map((payload) => payload["from"]))).toEqual(new Set([first.from]));
  });

  test("the year view's arrows name the neighbouring years", async () => {
    renderTimeline({});
    const previous = await screen.findByRole("button", { name: `Previous ${YEAR - 1}` });
    expect(previous.textContent).toBe(String(YEAR - 1));
    expect(screen.getByRole("button", { name: `Next ${YEAR + 1}` }).textContent).toBe(
      String(YEAR + 1),
    );
  });

  test("two thin bars close together do not share a row, because each reserves room for its label", async () => {
    renderTimeline({
      "plan:query:events": [
        { id: "a", start: `${YEAR}-06-01`, end: `${YEAR}-06-03`, title: "First", kind: "bar" },
        { id: "b", start: `${YEAR}-06-10`, end: `${YEAR}-06-12`, title: "Second", kind: "bar" },
        { id: "c", start: `${YEAR}-09-01`, end: `${YEAR}-09-03`, title: "Third", kind: "bar" },
      ],
    });
    const first = await screen.findByTitle("First");
    expect(first.parentElement).not.toBe(screen.getByTitle("Second").parentElement);
    expect(first.parentElement).toBe(screen.getByTitle("Third").parentElement);
  });

  test("a bar too narrow for its title shows the label beside it, a wide one carries it", async () => {
    renderTimeline({
      "plan:query:events": [
        { id: "thin", start: `${YEAR}-06-01`, end: `${YEAR}-06-03`, title: "Thin", kind: "bar" },
        { id: "wide", start: `${YEAR}-02-01`, end: `${YEAR}-04-30`, title: "Wide", kind: "bar" },
        { id: "edge", start: `${YEAR}-12-28`, end: `${YEAR}-12-30`, title: "Edge", kind: "bar" },
      ],
    });
    const thin = await screen.findByTitle("Thin");
    expect(thin.getAttribute("data-label")).toBe("right");
    expect(within(thin).getByText("Thin").textContent).toBe("Thin");
    expect(screen.getByTitle("Wide").getAttribute("data-label")).toBe("inside");
    expect(screen.getByTitle("Edge").getAttribute("data-label")).toBe("left");
  });

  test("a flag shows its label with the subtitle and flips left at the right edge", async () => {
    renderTimeline({
      "plan:query:events": [
        { id: "a", start: `${YEAR}-03-10`, title: "Easter", subtitle: "Sun", kind: "flag" },
        { id: "b", start: `${YEAR}-12-30`, title: "Eve", kind: "flag" },
      ],
    });
    const easter = await screen.findByTitle("Easter — Sun");
    expect(easter.textContent).toBe("EasterSun");
    expect(easter.getAttribute("data-label")).toBe("right");
    expect(screen.getByTitle("Eve").getAttribute("data-label")).toBe("left");
  });

  test("a lane with an icon shows it before its name", async () => {
    renderTimeline(
      {},
      {
        ...definition,
        lanes: [
          { id: "seasons", label: "Seasons", query: "plan:query:seasons", icon: "film" },
          { id: "events", label: "Events", query: "plan:query:events" },
        ],
      },
    );
    const withIcon = await screen.findByRole("region", { name: "Seasons" });
    expect(withIcon.querySelector("h3 svg")).not.toBeNull();
    expect(screen.getByRole("region", { name: "Events" }).querySelector("h3 svg")).toBeNull();
  });

  test("a panel whose visibleWhen gate does not hold is left out, one that holds shows", async () => {
    const panel = (id: string, eq: boolean) => ({
      kind: "stat-group" as const,
      id,
      label: `Panel ${id}`,
      visibleWhen: { query: "plan:query:gate", field: "ready", eq },
      stats: [
        {
          kind: "stat" as const,
          id: `${id}-stat`,
          label: `Stat ${id}`,
          query: "plan:query:gaps",
          valueField: "count",
        },
      ],
    });
    renderTimeline(
      {},
      { ...definition, panels: [panel("shown", true), panel("hidden", false)] },
      {
        answers: {
          "plan:query:gate": { ready: true },
          "plan:query:gaps": { count: "42" },
        },
      },
    );
    await screen.findByText("Stat shown");
    expect(screen.queryByText("Stat hidden")).toBeNull();
  });

  test("panels stand below the lanes", async () => {
    renderTimeline(
      {},
      {
        ...definition,
        panels: [
          {
            kind: "stat-group",
            id: "kpis",
            stats: [
              {
                kind: "stat",
                id: "gaps",
                label: "Gaps",
                query: "plan:query:gaps",
                valueField: "count",
              },
            ],
          },
        ],
      },
      { answers: { "plan:query:gaps": { count: "42" } } },
    );
    const value = await screen.findByText("42");
    const lanes = screen.getByRole("region", { name: "Events" });
    expect(lanes.compareDocumentPosition(value) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe("timeline screen: lane views, action icon, measured labels", () => {
  test("a lane limited to the quarter view and its chip are absent in the year view", async () => {
    renderTimeline(
      {},
      {
        ...definition,
        lanes: [
          { id: "seasons", label: "Seasons", query: "plan:query:seasons" },
          { id: "store", label: "Store", query: "plan:query:store", views: ["quarter", "month"] },
        ],
      },
    );
    await screen.findByRole("region", { name: "Seasons" });
    expect(screen.queryByRole("region", { name: "Store" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Store" })).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: "Quarter" }));
    await screen.findByRole("region", { name: "Store" });
    screen.getByRole("button", { name: "Store" });
  });

  test("lanes stay visible when the view switch leaves only hidden ones", async () => {
    renderTimeline(
      {},
      {
        ...definition,
        lanes: [
          { id: "seasons", label: "Seasons", query: "plan:query:seasons" },
          { id: "store", label: "Store", query: "plan:query:store", views: ["quarter", "month"] },
        ],
      },
    );
    await userEvent.click(await screen.findByRole("button", { name: "Quarter" }));
    await userEvent.click(await screen.findByRole("button", { name: "Store" }));
    await userEvent.click(screen.getByRole("button", { name: "Year" }));
    await screen.findByRole("region", { name: "Seasons" });
    expect(screen.queryByRole("region", { name: "Store" })).toBeNull();
  });

  test("a header action shows its icon", async () => {
    renderTimeline(
      {},
      {
        ...definition,
        actions: [
          {
            kind: "clientAction",
            id: "suggest",
            label: "Suggest",
            action: "plan:suggest",
            icon: "sparkles",
          },
        ],
      },
      { shell: true },
    );
    const button = await screen.findByRole("button", { name: "Suggest" });
    expect(button.querySelector("svg")).not.toBeNull();
  });

  describe("with a laid-out track", () => {
    const TRACK_PX = 1000;
    const CHAR_PX = 6;
    const originalObserver = globalThis.ResizeObserver;
    const originalGetContext = HTMLCanvasElement.prototype.getContext;

    beforeEach(() => {
      globalThis.ResizeObserver = class {
        constructor(private readonly callback: ResizeObserverCallback) {}
        observe(target: Element): void {
          const entry = { target, contentRect: { width: TRACK_PX } } as ResizeObserverEntry;
          this.callback([entry], this as unknown as ResizeObserver);
        }
        unobserve(): void {}
        disconnect(): void {}
      };
      HTMLCanvasElement.prototype.getContext = (() => ({
        font: "",
        measureText: (text: string) => ({ width: text.length * CHAR_PX }),
      })) as unknown as typeof HTMLCanvasElement.prototype.getContext;
    });

    afterEach(() => {
      globalThis.ResizeObserver = originalObserver;
      HTMLCanvasElement.prototype.getContext = originalGetContext;
    });

    test("pins whose measured labels fit between them share a row, where the fixed share would stack them", async () => {
      renderTimeline({
        "plan:query:events": [
          { id: "a", start: `${YEAR}-03-01`, title: "Pin", kind: "flag" },
          { id: "b", start: `${YEAR}-04-03`, title: "Pin B", kind: "flag" },
        ],
      });
      const first = await screen.findByTitle("Pin");
      expect(first.parentElement).toBe(screen.getByTitle("Pin B").parentElement);
    });

    test("a bar carries its title only when the measured title fits, else the label stands beside it", async () => {
      const longTitle = "Weihnachten, Neujahr und der ganze Rest";
      renderTimeline({
        "plan:query:events": [
          { id: "n", start: `${YEAR}-03-01`, end: `${YEAR}-04-30`, title: longTitle, kind: "bar" },
          { id: "s", start: `${YEAR}-07-01`, end: `${YEAR}-08-30`, title: "Short", kind: "bar" },
        ],
      });
      const narrow = await screen.findByTitle(longTitle);
      expect(narrow.getAttribute("data-label")).toBe("right");
      expect(narrow.textContent).toContain(longTitle);
      expect(screen.getByTitle("Short").getAttribute("data-label")).toBe("inside");
    });
  });
});

describe("timeline screen: header priorities", () => {
  test("the header names only the month; quarter and year leave the room to the title", async () => {
    renderTimeline({}, { ...definition, defaultView: "quarter" }, { shell: true });
    const header = await screen.findByRole("banner");
    const group = within(header).getByRole("group", { name: "View" });
    expect(group.previousElementSibling?.tagName).toBe("BUTTON");

    await userEvent.click(within(group).getByRole("button", { name: "Month" }));
    await waitFor(() => expect(group.previousElementSibling?.tagName).toBe("SPAN"));
    expect(group.previousElementSibling?.textContent).toMatch(/\d{4}$/);
  });

  describe("with a laid-out track", () => {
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

    test("a bar whose title fits but whose subtitle does not puts the label beside it", async () => {
      renderTimeline({
        "plan:query:events": [
          {
            id: "yt",
            start: `${YEAR}-03-01`,
            end: `${YEAR}-03-20`,
            title: "YT",
            subtitle: "F5 bis F8 und mehr",
            kind: "bar",
          },
          {
            id: "ok",
            start: `${YEAR}-07-01`,
            end: `${YEAR}-08-30`,
            title: "OK",
            subtitle: "F1",
            kind: "bar",
          },
        ],
      });
      expect((await screen.findByTitle("YT — F5 bis F8 und mehr")).getAttribute("data-label")).toBe(
        "right",
      );
      expect(screen.getByTitle("OK — F1").getAttribute("data-label")).toBe("inside");
    });
  });
});
