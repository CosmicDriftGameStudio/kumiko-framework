// Timeline Screen Sample
// Shows: a `timeline` screen with three lanes, each backed by its own query. A lane query
// receives { from, to, market? } (ISO dates) and answers { rows } with bar, gap and flag entries.

import { defineFeature, defineQueryHandler } from "@cosmicdrift/kumiko-framework/engine";
import { z } from "zod";
import { PLAN_MARKETS, type PlanLaneId, planRowsForLane } from "./plan-data";

export const SEASON_LANE_QUERY = "broadcast:query:plan:seasons";
export const EVENT_LANE_QUERY = "broadcast:query:plan:events";
export const OCCASION_LANE_QUERY = "broadcast:query:plan:occasions";

const laneInput = z.object({
  from: z.iso.date(),
  to: z.iso.date(),
  market: z.enum(PLAN_MARKETS).optional(),
});

function laneQuery(lane: PlanLaneId) {
  return defineQueryHandler({
    name: `plan:${lane}`,
    schema: laneInput,
    handler: async (query) => ({ rows: planRowsForLane(lane, query.payload) }),
    access: { roles: ["Admin", "User"] },
  });
}

export const broadcastFeature = defineFeature("broadcast", (r) => {
  r.queryHandler(laneQuery("seasons"));
  r.queryHandler(laneQuery("events"));
  r.queryHandler(laneQuery("occasions"));

  r.translations({
    keys: {
      "screen:schedule.title": { en: "Schedule" },
      "broadcast.lane.seasons": { en: "Seasons" },
      "broadcast.lane.events": { en: "Events" },
      "broadcast.lane.occasions": { en: "Occasions" },
      "broadcast.filter.market": { en: "Market" },
      "broadcast.market.de": { en: "Germany" },
      "broadcast.market.en": { en: "United Kingdom" },
    },
  });

  r.queryHandler(
    defineQueryHandler({
      name: "season:detail",
      schema: z.object({ id: z.string() }),
      handler: async (query) => ({ id: query.payload.id, title: `Season ${query.payload.id}` }),
      access: { roles: ["Admin", "User"] },
    }),
  );

  r.screen({
    id: "season-detail",
    // Reached from the schedule entries only.
    dormant: true,
    type: "projectionDetail",
    query: "broadcast:query:season:detail",
    layout: {
      mode: "tabs",
      sections: [
        { id: "overview", title: "Overview", fields: ["title"] },
        { id: "episodes", title: "Episodes", fields: ["title"] },
      ],
    },
    access: { roles: ["Admin", "User"] },
  });

  r.screen({
    id: "schedule",
    type: "timeline",
    nav: { label: "screen:schedule.title" },
    defaultView: "quarter",
    lanes: [
      { id: "seasons", label: "broadcast.lane.seasons", query: SEASON_LANE_QUERY, tone: "accent" },
      { id: "events", label: "broadcast.lane.events", query: EVENT_LANE_QUERY, tone: "ok" },
      { id: "occasions", label: "broadcast.lane.occasions", query: OCCASION_LANE_QUERY },
    ],
    filter: {
      payloadKey: "market",
      label: "broadcast.filter.market",
      options: PLAN_MARKETS.map((market) => ({
        value: market,
        label: `broadcast.market.${market}`,
      })),
    },
  });
});
