import { describe, expect, mock, test } from "bun:test";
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
import { ToastProvider } from "../primitives/toast.tsx";
import { createMockDispatcher, render, screen, waitFor } from "./test-utils.tsx";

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
  kind: "bar" | "gap" | "flag";
  screen?: string;
};

function renderTimeline(
  rowsByQuery: Readonly<Record<string, readonly Row[]>>,
  screenDefinition: TimelineScreenDefinition = definition,
  options: {
    readonly answers?: Readonly<Record<string, unknown>>;
    readonly failingQueries?: readonly string[];
    readonly pendingQueries?: readonly string[];
    readonly clientActions?: Readonly<Record<string, ClientActionHandler>>;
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
  render(
    <BrowserNav>
      <ToastProvider>
        <ToastActionNotifier>
          <ClientActionsProvider value={options.clientActions ?? {}}>
            <DispatcherProvider dispatcher={dispatcher}>
              <TimelineBodyProvider value={WebTimelineBody}>
                <KumikoScreen schema={schema} qn={`${FEATURE}:screen:${screenDefinition.id}`} />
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
    const trigger = await screen.findByTestId("combobox-timeline-filter-schedule");
    await waitFor(() => expect(payloads.length).toBeGreaterThanOrEqual(2));
    expect(payloads.every((payload) => !("market" in payload))).toBe(true);

    await userEvent.click(trigger);
    await userEvent.click(await screen.findByTestId("combobox-timeline-filter-schedule-option-de"));
    await waitFor(() => expect(payloads.at(-1)).toMatchObject({ market: "de" }));

    const callsBeforeAll = payloads.length;
    await userEvent.click(trigger);
    await userEvent.click(await screen.findByTestId("combobox-timeline-filter-schedule-option-"));
    await waitFor(() => expect(payloads.length).toBeGreaterThan(callsBeforeAll));
    expect("market" in (payloads.at(-1) ?? {})).toBe(false);
  });

  test("a lane answer that breaks the contract shows the invalid banner", async () => {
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

    await userEvent.click(await screen.findByTestId("combobox-timeline-filter-schedule"));
    await userEvent.click(await screen.findByTestId("combobox-timeline-filter-schedule-option-de"));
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
    expect(screen.queryByRole("region", { name: "Events" })).toBeNull();
    screen.getByRole("region", { name: "Seasons" });
    await userEvent.click(screen.getByRole("button", { name: "Events" }));
    await screen.findByRole("region", { name: "Events" });
  });
});
