import { describe, expect, test } from "bun:test";
import type { TimelineScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { isRecord } from "../../headless/is-record.ts";
import {
  DispatcherProvider,
  type FeatureSchema,
  KumikoScreen,
  NavProvider,
  TimelineBodyProvider,
} from "../../index.ts";
import { useBrowserNavApi } from "../app/nav.tsx";
import { WebTimelineBody } from "../app/timeline-body.tsx";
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
): { readonly payloads: Record<string, unknown>[] } {
  const payloads: Record<string, unknown>[] = [];
  const dispatcher = createMockDispatcher({
    query: async (type: string, payload: unknown) => {
      payloads.push(isRecord(payload) ? payload : {});
      return { isSuccess: true, data: { rows: rowsByQuery[type] ?? [] } };
    },
  });
  const schema: FeatureSchema = { featureName: FEATURE, entities: {}, screens: [screenDefinition] };
  render(
    <BrowserNav>
      <DispatcherProvider dispatcher={dispatcher}>
        <TimelineBodyProvider value={WebTimelineBody}>
          <KumikoScreen schema={schema} qn={`${FEATURE}:screen:${screenDefinition.id}`} />
        </TimelineBodyProvider>
      </DispatcherProvider>
    </BrowserNav>,
  );
  return { payloads };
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
