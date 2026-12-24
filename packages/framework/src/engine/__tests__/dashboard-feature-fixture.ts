import * as z from "zod";
import { defineFeature } from "../define-feature.ts";
import type { DashboardScreenDefinition } from "../types/screen.ts";
import { stubQuery, stubWrite, translate } from "./boot-fixtures.ts";
import { registerStubQueryHandler } from "./stub-query-handler.ts";

export type Panel = DashboardScreenDefinition["panels"][number];
export type Extra = Record<string, unknown>;

/** The translation key of a dashboard text, e.g. `text("range:7d")`. */
export const text = (key: string) => `demo:dashboard:${key}`;

export const STAT_PANEL = {
  kind: "stat",
  id: "open-incidents",
  label: "demo:dashboard:panel:open-incidents",
  query: "demo:query:incident:open-count",
  valueField: "count",
} as const;

export const LATEST = {
  id: "latest",
  label: text("panel:latest"),
  query: "demo:query:incident:latest",
} as const;

const TRANSLATED = `panel:open-incidents panel:latest col:name group:net-worth group:net-worth-sub
  filter:region range:7d range:30d range:1y range:max scope:badge scope:notice chart:subtitle
  chart:empty chart:empty-hint action:send marker:payoff unit:ms`;

// One cast for all panels, because many cases feed the validator deliberately invalid shapes.
export const panelOf = (fields: object): Panel => fields as Panel;
export const stat = (extra: Extra = {}) => panelOf({ ...STAT_PANEL, ...extra });
export const list = (extra: Extra = {}) =>
  panelOf({ kind: "list", ...LATEST, columns: ["name"], ...extra });
export const chart = (kind: string, extra: Extra = {}) =>
  panelOf({ kind: "chart", ...LATEST, chart: kind, ...extra });
export const statGroup = (extra: Extra = {}) =>
  panelOf({ kind: "stat-group", id: "kpis", stats: [STAT_PANEL], ...extra });

export function dashboardFeature(
  panels: DashboardScreenDefinition["panels"],
  extra: Partial<DashboardScreenDefinition> = {},
) {
  return defineFeature("demo", (r) => {
    registerStubQueryHandler(r, "folder:list");
    r.queryHandler(stubQuery("incident:open-count"));
    r.queryHandler(stubQuery("incident:latest"));
    const outputSchema = z.object({ state: z.string() });
    r.queryHandler(stubQuery("portfolio:state", { outputSchema }));
    r.writeHandler(stubWrite("recheck"));
    r.screen({ id: "overview", type: "dashboard", panels, ...extra });
    translate(r, "screen:overview.title", ...TRANSLATED.split(/\s+/).map(text));
  });
}
