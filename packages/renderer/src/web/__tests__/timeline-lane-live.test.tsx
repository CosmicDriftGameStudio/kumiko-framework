// A lane gains an entry by itself when its declared live entity signals a change.

import { describe, test } from "bun:test";
import { timelineWindow } from "../../app/timeline-range.ts";
import {
  AppFeaturesProvider,
  DispatcherProvider,
  type FeatureSchema,
  type LiveEventSubscriber,
  LiveEventsProvider,
} from "../../index.ts";
import { TimelineLaneRow } from "../app/timeline-lane.tsx";
import { act, createMockDispatcher, render, screen, waitFor } from "./test-utils.tsx";

const YEAR = new Date().getFullYear();
const LANE_QUERY = "plan:query:seasons";

// The lane query name has no entity segment, so only the declaration can make it live.
const features: readonly FeatureSchema[] = [
  {
    featureName: "plan",
    entities: {},
    screens: [],
    queryLiveEntities: { [LANE_QUERY]: ["season"] },
  },
];

describe("TimelineLaneRow live", () => {
  test("an entry added by someone else appears after the signal", async () => {
    let rows = [
      { id: "a", start: `${YEAR}-02-01`, end: `${YEAR}-03-01`, title: "Spring", kind: "bar" },
    ];
    const listeners = new Set<() => void>();
    const subscribe: LiveEventSubscriber = (entity, listener) => {
      if (entity !== "season") return () => {};
      const fire = (): void =>
        listener({
          type: entity,
          data: {
            aggregateType: entity,
            eventType: "season.created",
            createdAt: "2026-08-21T12:30:00.000Z",
          },
        });
      listeners.add(fire);
      return () => listeners.delete(fire);
    };
    const dispatcher = createMockDispatcher({
      query: async () => ({ isSuccess: true, data: { rows } }),
    });
    render(
      <LiveEventsProvider value={subscribe}>
        <AppFeaturesProvider features={features}>
          <DispatcherProvider dispatcher={dispatcher}>
            <TimelineLaneRow
              lane={{ id: "seasons", label: "Seasons", query: LANE_QUERY }}
              label="Seasons"
              range={timelineWindow("year", Date.UTC(YEAR, 5, 1))}
              todayMs={Date.UTC(YEAR, 5, 1)}
              filterParams={{}}
              onOpen={() => {}}
            />
          </DispatcherProvider>
        </AppFeaturesProvider>
      </LiveEventsProvider>,
    );
    await screen.findByTitle("Spring");

    rows = [
      ...rows,
      { id: "b", start: `${YEAR}-06-01`, end: `${YEAR}-07-01`, title: "Summer", kind: "bar" },
    ];
    act(() => {
      for (const fire of listeners) fire();
    });

    await waitFor(() => screen.getByTitle("Summer"));
  });
});
