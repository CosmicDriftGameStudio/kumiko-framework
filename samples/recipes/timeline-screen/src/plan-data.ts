import type { TimelineEntryKind } from "@cosmicdrift/kumiko-framework/ui-types";

export const PLAN_MARKETS = ["de", "en"] as const;
export type PlanMarket = (typeof PLAN_MARKETS)[number];

export type PlanLaneId = "seasons" | "events" | "occasions";

export type PlanRow = {
  readonly id: string;
  readonly start: string;
  readonly end?: string;
  readonly title: string;
  readonly subtitle?: string;
  readonly kind: TimelineEntryKind;
  /** Opens this screen on click, with `entityId` (default `id`) and `params` as search parameters. */
  readonly screen?: string;
  readonly entityId?: string;
  readonly params?: Readonly<Record<string, string>>;
  readonly tone?: "ok" | "warn" | "bad" | "accent" | "neutral";
};

type PlanSource = PlanRow & { readonly lane: PlanLaneId; readonly market: PlanMarket | "all" };

// Stands in for a projection; a real lane query reads its rows from the database.
const PLAN: readonly PlanSource[] = [
  {
    lane: "seasons",
    market: "all",
    id: "s1",
    start: "2027-01-04",
    end: "2027-02-28",
    title: "Season 1",
    subtitle: "8 episodes",
    kind: "bar",
    screen: "season-detail",
    entityId: "1",
    params: { tab: "episodes" },
    tone: "accent",
  },
  {
    lane: "seasons",
    market: "all",
    id: "s1-gap",
    start: "2027-03-01",
    end: "2027-03-21",
    title: "Nothing planned",
    kind: "gap",
  },
  {
    lane: "seasons",
    market: "all",
    id: "s2",
    start: "2027-03-22",
    end: "2027-05-30",
    title: "Season 2",
    subtitle: "10 episodes",
    kind: "bar",
    tone: "accent",
  },
  {
    lane: "events",
    market: "de",
    id: "e1",
    start: "2027-02-10",
    end: "2027-03-05",
    title: "Winter special",
    subtitle: "Germany",
    kind: "bar",
    tone: "ok",
  },
  {
    lane: "events",
    market: "en",
    id: "e2",
    start: "2027-02-20",
    end: "2027-03-10",
    title: "Winter special",
    subtitle: "UK",
    kind: "bar",
    tone: "ok",
  },
  {
    lane: "events",
    market: "all",
    id: "e3",
    start: "2027-02-25",
    end: "2027-03-02",
    title: "Live night",
    kind: "bar",
    tone: "warn",
  },
  {
    lane: "occasions",
    market: "de",
    id: "o1",
    start: "2027-05-09",
    title: "Mother's Day",
    kind: "flag",
  },
  {
    lane: "occasions",
    market: "all",
    id: "o2",
    start: "2027-02-14",
    title: "Valentine's Day",
    kind: "flag",
  },
];

export type PlanRange = {
  readonly from: string;
  readonly to: string;
  readonly market?: string | undefined;
};

// ISO dates compare correctly as strings.
export function planRowsForLane(lane: PlanLaneId, range: PlanRange): PlanRow[] {
  return PLAN.filter(
    (source) =>
      source.lane === lane &&
      source.start <= range.to &&
      (source.end ?? source.start) >= range.from &&
      (range.market === undefined || source.market === "all" || source.market === range.market),
  ).map(({ lane: _lane, market: _market, ...row }) => row);
}
