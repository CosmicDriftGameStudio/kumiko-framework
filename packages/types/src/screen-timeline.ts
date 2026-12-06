import type { SelectOptionTone } from "./fields.ts";
import type { AccessRule, AgentScreenHints } from "./handlers.ts";
import type { NavIconKey } from "./nav-icon.ts";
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
  /** Icon before the lane name; same vocabulary as nav icons. */
  readonly icon?: NavIconKey;
  /** Views this lane shows in; the lane and its chip are absent in the others. Default: all. */
  readonly views?: readonly TimelineView[];
  /** Qualified query name `<feature>:query:<short>`. Gets `{ from, to, [filter.payloadKey]? }` (ISO dates) and answers `{ rows: { id, start, end?, title, subtitle?, kind, tone?, screen?, entityId?, params?, clientAction? }[] }`. A click runs `clientAction: { action, payload? }` (registered client action, no success toast) or, without one, opens `screen` with `entityId` (default: the row `id`) and `params` as search parameters; `clientAction` wins when both are set. */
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
  /** i18n key of the chip that clears the filter; default `kumiko.timeline.filter.all`. */
  readonly allLabel?: string;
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
  /** Stat groups as cards side by side below the lanes; their queries get the lanes' payload of the shown window: from, to and the filter value. */
  readonly panels?: readonly DashboardStatGroupPanel[];
  /** Buttons at the right of the screen header, next to the navigation and the view switch (writeHandler, navigate, clientAction; no drawer, no rowClick); they run on an empty row unless `actionsRecordQuery` answers one. */
  readonly actions?: readonly RowAction[];
  /** Qualified query name; gets the lanes' payload (from, to and the filter value) and its answer is the row `actions` read their payload, params and gates from. Actions stay disabled while it loads. */
  readonly actionsRecordQuery?: string;
  readonly slots?: ScreenSlots;
  readonly access?: AccessRule;
};
