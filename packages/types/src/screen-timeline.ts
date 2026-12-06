import type { SelectOptionTone } from "./fields.ts";
import type { AccessRule, AgentScreenHints } from "./handlers.ts";
import type { ScreenNavSugar, ScreenSlots } from "./screen.ts";
import type { DashboardStatGroupPanel, ScreenVisibility } from "./screen-dashboard.ts";
import type { RowAction } from "./screen-entity-list.ts";
import type { ScreenFallback } from "./screen-fallback.ts";

export const TIMELINE_VIEWS = ["month", "quarter", "year"] as const;
export type TimelineView = (typeof TIMELINE_VIEWS)[number];

/** bar: start to end. gap: dashed, a hole in the plan. flag: a point in time (no `end`). */
export const TIMELINE_ENTRY_KINDS = ["bar", "gap", "flag"] as const;
export type TimelineEntryKind = (typeof TIMELINE_ENTRY_KINDS)[number];

export type TimelineLane = {
  readonly id: string;
  /** i18n key of the lane name. */
  readonly label: string;
  /** Qualified query name `<feature>:query:<short>`. Gets `{ from, to, [filter.payloadKey]? }` (ISO dates) and answers `{ rows: { id, start, end?, title, subtitle?, kind, tone?, screen? }[] }`. */
  readonly query: string;
  /** Default tone of the lane's entries; an entry's own `tone` wins. */
  readonly tone?: SelectOptionTone;
};

export type TimelineFilter = {
  /** Key under which the selected value joins every lane query payload. Nothing is sent while "all" is selected. */
  readonly payloadKey: string;
  /** i18n key. */
  readonly label: string;
  readonly options: readonly { readonly value: string; readonly label: string }[];
};

export type TimelineScreenDefinition = {
  readonly id: string;
  readonly type: "timeline";
  readonly nav?: ScreenNavSugar;
  readonly detailFor?: string;
  readonly description?: string;
  readonly agent?: AgentScreenHints;
  /** Screen has no nav entry by design; exempts it from the nav-area boot check. */
  readonly dormant?: boolean;
  readonly visibleWhen?: ScreenVisibility;
  readonly fallback?: ScreenFallback;
  readonly lanes: readonly TimelineLane[];
  /** Default: "quarter". */
  readonly defaultView?: TimelineView;
  readonly filter?: TimelineFilter;
  /** Stat groups in a row above the lanes, under the navigation; their queries get the lanes' payload of the shown window: from, to and the filter value. */
  readonly panels?: readonly DashboardStatGroupPanel[];
  /** Buttons at the right of the screen header (writeHandler, navigate, clientAction; no drawer, no rowClick); they run on an empty row unless `actionsRecordQuery` answers one. */
  readonly actions?: readonly RowAction[];
  /** Qualified query name; gets the lanes' payload (from, to and the filter value) and its answer is the row `actions` read their payload, params and gates from. Actions stay disabled while it loads. */
  readonly actionsRecordQuery?: string;
  readonly slots?: ScreenSlots;
  readonly access?: AccessRule;
};
