import type { SelectOptionTone } from "./fields.ts";
import type { NavIconKey } from "./nav-icon.ts";
import type { PlatformComponent, ScreenFrame, ScreenSlots } from "./screen.ts";
import type {
  ListBadgeTone,
  ListColumnSpec,
  RowAction,
  ToolbarAction,
} from "./screen-entity-list.ts";

// --- dashboard ---

// Declarative panel grid — metrics, trends and short lists without
// custom JSX. Each panel pulls its data from its own query
// (fully-qualified QN, cross-feature allowed like projectionList).
// Plain strings arrive display-ready and are shown unchanged; translatable text
// is sent as DashboardI18nText and resolved by the renderer. Numbers are
// formatted by the renderer with the user locale.

/** Text a query handler can send untranslated: the renderer translates it. */
export type DashboardI18nText = {
  readonly i18nKey: string;
  readonly i18nParams?: Readonly<Record<string, DashboardTextParam>>;
};

/** Minor units (like Money fields), formatted with the user locale. */
export type DashboardMoneyParam = {
  readonly kind: "money";
  readonly amountMinor: number;
  readonly currency: string;
};

/** Epoch ms, rendered as a medium date in the user time zone. */
export type DashboardDateParam = {
  readonly kind: "date";
  readonly atMs: number;
};

/** Epoch ms, rendered relative to now ("5 minutes ago", "in 30 seconds") in the
 *  user locale; the text keeps ticking while it is on screen. */
export type DashboardRelativeTimeParam = {
  readonly kind: "relativeTime";
  readonly atMs: number;
};

/** Nested DashboardI18nText params resolve first (e.g. a duration "{years} {months}"
 *  with one plural key each); numbers stay raw so plural rules can read `count`. */
export type DashboardTextParam =
  | string
  | number
  | DashboardI18nText
  | DashboardMoneyParam
  | DashboardDateParam
  | DashboardRelativeTimeParam;

/** Plain string is displayed as-is; DashboardI18nText is translated by the renderer. */
export type DashboardText = string | DashboardI18nText;

/** Chart/stat values are minor units, formatted with the user locale. */
export type DashboardCurrencyFormat = {
  readonly kind: "currency";
  readonly currency: string;
  /** Defaults to the currency's own decimals. */
  readonly fractionDigits?: number;
};

/** The stat value is an epoch ms timestamp, shown relative to now and kept current. */
export type DashboardRelativeTimeFormat = {
  readonly kind: "relativeTime";
};

/** Stat panels take both formats; chart panels only the currency one. */
export type DashboardValueFormat = DashboardCurrencyFormat | DashboardRelativeTimeFormat;

// Shared by every panel that runs a query.
export type DashboardPanelQueryOptions = {
  /** Static, author-set query parameters merged on top of the screen's
   *  dynamic filterParams — lets a panel pin a value (e.g. a status facet)
   *  the screen-wide filter doesn't cover, without needing its own query.
   *  The panel wins over the screen filter and the time range. */
  readonly params?: Readonly<Record<string, unknown>>;
  /** The screen `filter` value is NOT merged into this panel's query (a tenant
   *  picker must not hit sources without a tenant column). The screen
   *  `timeRange` still is. */
  readonly ignoreScreenFilter?: boolean;
  /** Reads `answer[resultField]` instead of the whole answer. Panels with the same `query` and the same merged params share one request, so one screen query can feed several panels. */
  readonly resultField?: string;
};

// Gate of a top-level query panel (stat, stat-group, chart, list, feed,
// progress-list). Unlike screen panels, the gate query receives the screen
// filter (dropped with the panel's `ignoreScreenFilter`) and the time range,
// so a gate can follow a folder picker. Hidden while the gate loads.
export type DashboardPanelGate = {
  readonly visibleWhen?: DashboardPanelVisibility;
};

/** Phone layout switch shared by every panel kind. */
export type DashboardPanelNarrow = {
  /** Leaves the panel out below the `sm` breakpoint (phone). `"web"` does so on a narrow web window only; the native start page still shows the panel. `"native"` does so on the phone app only, reports no gap there, and the browser keeps the panel; for content the app replaces with its own native form. On a stat-group child it drops that stat from the group on a phone; not every child may hide. */
  readonly hideOnNarrow?: true | "web" | "native";
  /** Leaves the panel out in the native app at every width and runs no query there; the browser still shows it, also on a phone. For content the app must not or need not show, such as a plan notice with a price or a setup checklist. On a stat-group child it drops that stat from the group. */
  readonly hideInNativeApp?: true;
  /** Position below `sm`, like CSS `order`: panels are laid out by ascending value, a panel without one counts as 0, equal values keep the declared order. Integer ≥ 0. Desktop keeps the declared order. */
  readonly narrowOrder?: number;
  /** "side" puts the panel in the narrow right column of a `layout: "main-side"` dashboard, "top" in a full-width block above both columns; panels without it fill the main column. Not valid on a stat-group child or without that layout. */
  readonly column?: DashboardPanelColumn;
};

/** "top" spans both columns above the main and side column, in declared order. */
export type DashboardPanelColumn = "side" | "top";

/** "main-side": from `lg` up the main column (2/3) stacks every panel without `column`, the side column (1/3) every `column: "side"` panel, each with its own heights; `column: "top"` panels span both columns above them; below `lg` they stack, below `sm` by `narrowOrder`. Default: one 12-column grid. Panel `span` is ignored in this layout. */
export type DashboardLayout = "main-side";

// Grid width of stat-group/chart/list/feed/progress-list panels. Default:
// stat-groups, charts and lists span the full row, feed and progress-list half of it.
// "third" and "two-thirds" divide the row into twelfths on wide screens; on sm (two columns) "third" is half a row, "two-thirds" a full one, below sm every panel is one column.
export type DashboardPanelSpan = "half" | "full" | "third" | "two-thirds";

// Empty state of chart/list/feed/progress-list panels (i18n keys).
export type DashboardPanelEmptyState = {
  readonly span?: DashboardPanelSpan;
  readonly emptyLabel?: string;
  /** Second line under `emptyLabel`. */
  readonly emptyHint?: string;
};

// Query result contract: flat record; `valueField` points at the
// value (string is display-ready, number is locale-formatted, DashboardI18nText
// is translated), `subField` optionally at a sub line (string | DashboardI18nText), `toneField` optionally at
// "default" | "positive" | "ok" | "warn" | "negative".
// `visibleWhen` only on a top-level stat; the boot validator rejects it on a
// stat-group child (gate the whole group instead).
export const DASHBOARD_STAT_TONES = ["default", "positive", "ok", "warn", "negative"] as const;
export type DashboardStatTone = (typeof DASHBOARD_STAT_TONES)[number];

export type DashboardStatPanel = DashboardPanelQueryOptions &
  DashboardPanelGate &
  DashboardPanelNarrow & {
    readonly kind: "stat";
    /** Stable id: kebab-case, unique within the panel set. */
    readonly id: string;
    /** Display text (i18n key). */
    readonly label: string;
    readonly query: string;
    readonly valueField: string;
    /** Field of the query answer holding the label text, e.g. "Contracts ending by 31.01.2027"; it replaces the static `label` while it holds a non-empty string. The static `label` stays the fallback and the loading/error title. */
    readonly labelField?: string;
    /** i18n key shown instead of the label in the one-line phone strip of a titled stat-group ("2 requests"). Only used for stats inside a stat-group. */
    readonly narrowLabel?: string;
    /** i18n key replacing `label` below the `sm` breakpoint wherever the stat draws its label (a dynamic `labelField` text still wins). */
    readonly labelNarrow?: string;
    readonly subField?: string;
    /** Field of the query answer holding a `DashboardStatTone` ("default" | "positive" | "ok" | "warn" | "negative"), like `toneField`; colors the `subField` line. Without it, or with another value, the sub line stays muted. */
    readonly subToneField?: string;
    readonly toneField?: string;
    /** Formats a numeric value as currency (minor units) or, with `relativeTime`, as
     *  a ticking "5 minutes ago" from epoch ms; ignored for string values. The sparkline is not formatted. */
    readonly valueFormat?: DashboardValueFormat;
    /** Fixed tone when `toneField` is unset or yields none; not applied while the value is 0. A tone other than "default" colors the value and, on a card, draws a 3px edge in that color at the left (e.g. "negative" = red). */
    readonly tone?: DashboardStatTone;
    /** Record field holding `{ atMs, value | null }[]` (MetricResult.points),
     *  drawn as a sparkline next to the value. */
    readonly sparklineField?: string;
    /** Delta chip (e.g. "↓23 %") next to the label. It renders only when BOTH
     *  fields are set AND the query handler returns them; otherwise the tile
     *  looks as it does without a delta. `deltaToneField` falls back to
     *  `toneField`/"default" when unset. */
    readonly deltaField?: string;
    readonly deltaDirectionField?: string;
    readonly deltaToneField?: string;
    /** Static icon next to the label. Unlike value/sub/delta it does not vary
     *  per query result; it is an author decision like the panel itself.
     *  Resolved through the same extensionSectionComponents registry as custom
     *  panels; the registered component usually ignores
     *  entityName/entityId/filterParams (a plain icon has no entity context). */
    readonly icon?: PlatformComponent;
    /** Neutral icon key for native shells, next to `icon`; the web ignores it. */
    readonly iconKey?: NavIconKey;
    /** Static CSS color value (e.g. "var(--color-debt)") for the icon chip,
     *  passed straight to the tile without a registry lookup. Applies ONLY when
     *  `icon` is set (StatCard renders the chip only together with an icon);
     *  without an icon the value is silently dropped. Without `accentColor` the
     *  chip follows the tone, including a `toneField` value delivered per result.
     *  An accent that should change with the result (e.g. by sign) goes through
     *  `toneField`; leave `accentColor` unset then. */
    readonly accentColor?: string;
    /** Makes the tile a link to a list screen (qualified screen id). Count tiles use the
     *  list's own query with `params.namedFilter`; the boot validator pins that the tile and
     *  the target list select the same rows. The click sets `<screenId>.filter`. */
    readonly navigate?: {
      readonly screen: string;
      readonly namedFilter?: string;
      /** Search params for the target list, e.g. { tab: "failed" }; merged with the namedFilter param. */
      readonly params?: Readonly<Record<string, string>>;
    };
  };

export type DashboardChartKind = "timeseries" | "stacked-bars" | "segment-bars" | "stacked-area";
export const DASHBOARD_CHART_TONES = ["positive", "negative", "active", "neutral"] as const;
export type DashboardChartTone = (typeof DASHBOARD_CHART_TONES)[number];

/** Look of the markers whose `kind` matches: a dashed guide line through the
 *  plot plus a colored pin. `color` (raw CSS color) wins over `tone`. */
export type DashboardChartMarkerKind = {
  readonly tone?: DashboardChartTone;
  readonly color?: string;
  /** i18n key; with `markerLegend: "legend"` the chart legend lists the markers of this kind under it. */
  readonly label?: string;
};

/** One option of a stacked-area or timeseries range switch. Without `months`/`days`
 *  the option shows every bucket. Stacked-area: `months` is a window of that many
 *  months anchored at `todayMs` (or the last bucket). Timeseries: `days` is a window
 *  of that many days ending at the last point. Stacked-bars: `days` keeps the last
 *  that many days of buckets, counted back from the newest bucket. Not both; `months`
 *  is stacked-area only. `label` is an i18n key. */
export type DashboardChartRangeOption = {
  readonly value: string;
  readonly label: string;
  readonly months?: number;
  readonly days?: number;
};

export type DashboardChartRanges = {
  readonly options: readonly DashboardChartRangeOption[];
  readonly default: string;
};

// Query result contracts (field names like MetricResult); series/segment/row
// labels go through t():
//   timeseries    { points: { atMs, value | null }[], windowStartMs, windowEndMs,
//                   markers?: { atMs, label: DashboardText }[],
//                   lines?: { key, label, points, legendValue? }[] } — value=null draws a
//                   dip; markers = numbered pins on the x axis plus a
//                   numbered legend below. `lines` replaces `points`: one plain line per
//                   entry on a shared y scale, each in its own chart color, with a legend
//                   of label and optional display-ready `legendValue`.
//   stacked-bars  { series: { key, label, points: { atMs, value | null }[] }[],
//                   windowStartMs, windowEndMs } — vertically stacked per bucket;
//                   the last bucket is labeled "today" when it contains windowEndMs.
//                   If `series` is empty but `points` is present, `points` is drawn
//                   as a single series (plain bar chart).
//   segment-bars  { rows: { key, label, value, segments: { key, label, value }[] }[] }
//                   — one horizontally stacked bar per row.
//   stacked-area  { series, windowStartMs, windowEndMs, todayMs?,
//                   markers?: { atMs, label: DashboardText, kind? }[],
//                   lines?: { key, label, points, dashed? }[] } —
//                   stacked bands; right of `todayMs` is the forecast
//                   (lighter fill) with a vertical "today" line. `lines` are
//                   drawn unstacked on the same y scale over the bands
//                   (value=null leaves a gap).
export const DASHBOARD_CHART_THRESHOLD_TONES = ["bad", "warn", "neutral"] as const;
export type DashboardChartThresholdTone = (typeof DASHBOARD_CHART_THRESHOLD_TONES)[number];

/** Horizontal limit line across the plot; `label` is an i18n key shown at the left end of the line, `tone` defaults to "neutral". */
export type DashboardChartThreshold = {
  readonly value: number;
  readonly label?: string;
  readonly tone?: DashboardChartThresholdTone;
};

/** Chart look and data contract shared by the dashboard chart panel and the projectionDetail chart section. */
export type DashboardChartSpec = {
  readonly chart: DashboardChartKind;
  /** Series/segment/line key -> tone; unmapped keys fall back to a palette. */
  readonly seriesTones?: Readonly<Record<string, DashboardChartTone>>;
  /** Series/segment/line key -> raw CSS color (e.g. "var(--color-debt)"); wins over `seriesTones`. */
  readonly seriesColors?: Readonly<Record<string, string>>;
  /** Only for chart "segment-bars": every segment in this one tone, for dynamic segment keys that `seriesTones` cannot name. Not combinable with `seriesTones` or `seriesColors`. */
  readonly singleTone?: DashboardChartTone;
  /** Formats values as currency (minor units): y ticks, legend totals and tooltips on
   *  stacked-bars/segment-bars/stacked-area, only the y ticks on timeseries. */
  readonly valueFormat?: DashboardCurrencyFormat;
  /** i18n key of a unit label. Only for chart "timeseries": shown once above the y ticks instead of on every tick. */
  readonly unit?: string;
  /** Only for chart "stacked-area": fixed width per bucket, plot scrolls horizontally. */
  readonly scrollable?: boolean;
  /** Only for chart "stacked-area": marker `kind` -> look. Markers without a
   *  declared kind keep the neutral numbered pin. */
  readonly markerKinds?: Readonly<Record<string, DashboardChartMarkerKind>>;
  /** Only for chart "stacked-area": false hides the per-series sums in the
   *  legend (they mean nothing for balances). Default true. */
  readonly legendTotals?: boolean;
  /** Only for chart "stacked-area" and "timeseries": range switch in the panel header. */
  readonly ranges?: DashboardChartRanges;
  /** Only for chart "stacked-area": scrubber under the plot to drag the visible window; starts at today. */
  readonly brush?: boolean;
  /** Only for chart "stacked-area": date format of axis and marker labels.
   *  Default automatic: day and month below 18 visible months, month and year above. */
  readonly dateFormat?: "day" | "month";
  /** Only for chart "stacked-area": window the uncontrolled chart starts in.
   *  "from-today" starts at today even when `ranges.default` is set. Default "default-range". */
  readonly initialWindow?: "default-range" | "from-today";
  /** Only for chart "stacked-area": "legend" drops the numbered marker list; pins become
   *  plain dots with a tooltip and the legend lists marker kinds (see `markerKinds[].label`). Default "list". */
  readonly markerLegend?: "list" | "legend";
  /** Only for chart "stacked-area": true writes each marker label vertically next to its guide line on wide panels; narrow panels keep the pins. Default false. */
  readonly markerLabels?: boolean;
  /** Only for chart "stacked-bars": writes the compact total (e.g. "21k", "21 mil") in the user locale above each bar. Default false. */
  readonly barValueLabels?: boolean;
  /** Only for chart "stacked-bars": the last bar keeps its full color, the others are drawn lighter in the same tone. Default false. */
  readonly highlightLast?: boolean;
  /** Only for chart "stacked-bars": drops the y-axis tick labels. Default false. */
  readonly hideYAxis?: boolean;
  /** Only for chart "stacked-bars" and "segment-bars": drops the legend, including its totals. Default false. */
  readonly hideLegend?: boolean;
  /** Only for chart "stacked-bars": labels every bar instead of about eight evenly spaced ones. Default false. */
  readonly labelEveryBucket?: boolean;
  /** Only for chart "stacked-bars": "date" labels the last bar with its date instead of "Today". Default "today". */
  readonly lastBucketLabel?: DashboardChartLastBucketLabel;
  /** Only for chart "segment-bars": "rows" draws one line per row, label left, bar in the middle, value right-aligned. Default: label and value above the bar. */
  readonly layout?: DashboardChartLayout;
  /** Only for chart "timeseries": dashed horizontal limit lines in the tone's theme color, each with an optional label at its left end; the y axis always reaches the highest one with some room above. */
  readonly thresholds?: readonly DashboardChartThreshold[];
  /** Only for chart "timeseries": fixed top of the y axis, e.g. 100 for a percentage, so the axis reads 0 to 100 instead of following the data and thresholds. Replaces the headroom a threshold would add; a value above it is clipped at the top edge. */
  readonly yMax?: number;
  /** Only for chart "timeseries": plot height in px. Default 64, a sparkline; a wide panel that is the page's main chart wants about 150. */
  readonly plotHeight?: number;
  /** Only for chart "timeseries" and "stacked-bars": i18n key of a small caption above the y axis, e.g. what the numbers count. Default none. */
  readonly yAxisLabel?: string;
};

export type DashboardChartPanel = DashboardPanelQueryOptions &
  DashboardPanelEmptyState &
  DashboardPanelGate &
  DashboardPanelNarrow &
  DashboardChartSpec & {
    readonly kind: "chart";
    readonly id: string;
    readonly label: string;
    readonly query: string;
    /** i18n key under the title, e.g. "7 days, by creation day". */
    readonly subtitle?: string;
  };

export const DASHBOARD_CHART_LAST_BUCKET_LABELS = ["today", "date"] as const;
export type DashboardChartLastBucketLabel = (typeof DASHBOARD_CHART_LAST_BUCKET_LABELS)[number];
export type DashboardChartLayout = "rows";

// Short list on the dashboard — query contract like projectionList
// (`{ rows, nextCursor, total? }`), rendered without pager/toolbar.
export type DashboardListPanel = DashboardPanelQueryOptions &
  DashboardPanelEmptyState &
  DashboardPanelGate &
  DashboardPanelNarrow & {
    readonly kind: "list";
    readonly id: string;
    readonly label: string;
    /** Fills the translated `label` from the query answer, as for a progress-list: maps a label placeholder to a top-level answer field, e.g. `{ done: "done", total: "total" }` for "{done} of {total}". Until the answer arrives the placeholders are empty. */
    readonly labelParams?: Readonly<Record<string, string>>;
    readonly query: string;
    readonly columns: readonly ListColumnSpec[];
    /** Row field holding a SelectOptionTone; tints the row and is the default tone of `hint` columns. */
    readonly rowToneField?: string;
    /** How `rowToneField` marks a table row from `sm` up: "bar" (default) draws a stripe at the left edge, "dot" a small dot in front of the first cell. Cards below `sm` always get the stripe. */
    readonly rowToneMarker?: DashboardListRowToneMarker;
    /** Icon left of the one-line phone variant (`narrow.layout: "line"`); not drawn from `sm` up. Resolved like `DashboardStatGroupPanel.icon`. */
    readonly icon?: PlatformComponent;
    /** Neutral icon key for the same place as `icon`; used when `icon` is not set, and the only icon a native shell draws (left of the panel heading). */
    readonly iconKey?: NavIconKey;
    /** `false` leaves the column header row to screen readers only, stacks the cells on the phone, sets the first column bold and gives full-width panels equal column widths; default true. */
    readonly showHeader?: boolean;
    /** Buttons at the end of each row, same shape as list `rowActions`. */
    readonly rowActions?: readonly RowAction[];
    /** The panel starts closed: only its heading with the row count, opened by a button. With `labelParams` the label places the count itself. */
    readonly collapsedByDefault?: true;
    /** i18n key, a muted note drawn below the table (like `ListFootnote` on lists). */
    readonly footnote?: string;
    /** i18n key, a line under `label`; with `showTotal` it stands before the count. */
    readonly subtitle?: string;
    /** "below" puts the subtitle in a line under the title; "aside" puts it as muted text right of the title in the same line. Omitted keeps the current panel head (right of the title). */
    readonly subtitlePlacement?: "below" | "aside";
    /** Count pill right of the title: the number in `field` of the query answer, shown only while above 0. `tone` defaults to "negative". */
    readonly countBadge?: DashboardListCountBadge;
    /** Adds "n of m" to the subtitle from the rows shown and the query's `total`. An object sets the text: `text` is an i18n key with `{shown}` and `{total}` ("the {shown} most urgent of {total} items"), `narrowText` replaces it below `sm`. */
    readonly showTotal?: true | DashboardListShowTotal;
    /** Link under the table to the full list; with a known `total` above the rows shown, "k more" stands before it. */
    readonly footerLink?: DashboardListFooterLink;
    /** Phone layout below `sm`; the table stays from `sm` up. */
    readonly narrow?: DashboardListNarrow;
    /** Makes each table row a link to a screen; a small icon at the right edge marks it. The cards below `sm` get no extra icon. */
    readonly rowLink?: DashboardListRowLink;
  };

export type DashboardListCountBadge = {
  readonly field: string;
  readonly tone?: ListBadgeTone;
};

/** "bar": stripe at the left edge of the row. "dot": small tone dot in front of the first cell. */
export type DashboardListRowToneMarker = "bar" | "dot";

/** Row link of a list panel: one fixed target screen (`screen`) or, when the rows point to different places, the screen named by each row (`screenField`). */
export type DashboardListRowLink = {
  /** "arrow" (default) draws ↗ for a jump to another place, "chevron" draws › for opening the row. */
  readonly icon?: "arrow" | "chevron";
} & (
  | {
      /** Target screen, `feature:screen:name` or the short id in the same feature. */
      readonly screen: string;
      /** Row field holding the params object of the target (`entityId` opens that record, other keys become search params). */
      readonly paramField?: string;
      /** "popup" opens the row as a popup over the dashboard (a projectionDetail of this feature, needs paramField); the link itself (new tab, copy) stays the page. */
      readonly presentation?: "page" | "popup";
      readonly screenField?: never;
      readonly paramsField?: never;
    }
  | {
      /** Row field holding the qualified screen name of the target; a row without one is no link. */
      readonly screenField: string;
      /** Row field holding the params object of the target, like `paramField`. */
      readonly paramsField?: string;
      readonly screen?: never;
      readonly paramField?: never;
      readonly presentation?: never;
    }
);

/** Texts of the "n of m" count in a list panel's subtitle; without `text` the default i18n text stands. */
export type DashboardListShowTotal = {
  /** i18n key, placeholders `{shown}` and `{total}`. */
  readonly text?: string;
  /** i18n key used instead of `text` below `sm`. */
  readonly narrowText?: string;
};

/** "cards": one card per row (tone stripe; badge column and `hint.detailField` on top, the hint sentence bold, button column bottom right,
 *  `showOnNarrowOnly` columns bottom left; the button column bottom right). "line": a single clickable line "<label> · <value of the first row> · k more" to `footerLink`, which it needs;
 *  k is the total of the list (the query's `total`, else the rows loaded) minus one.
 *  Default "cards". `limit` shows only the first n rows; subtitle count and footer follow it. */
export type DashboardListNarrow = {
  readonly limit?: number;
  readonly layout?: "cards" | "line";
  /** Query output field whose value of the first row stands behind the label in the "line" layout; it need not be a column of the panel. Default: the first text column. */
  readonly field?: string;
  /** i18n key replacing "k more" in the "line" layout; `{count}` is the total minus the first row. */
  readonly moreText?: string;
  /** Row field replacing the card title (the hint sentence) in the "cards" layout, e.g. a shorter sentence for the phone. Needs a hint column. */
  readonly titleField?: string;
};

/** Link to a screen from a panel; `label` is an i18n key, `namedFilter` only for list screens. */
export type DashboardListFooterLink = {
  /** i18n key of the link text. Without it the footer shows only the `moreText` count as muted text, no link; `screen` still has to resolve. */
  readonly label?: string;
  /** i18n key of the text before the link when more rows exist than shown; `{count}` is the rest. Default "k more". */
  readonly moreText?: string;
  /** i18n key used instead of `moreText` below `sm`. */
  readonly narrowMoreText?: string;
  /** Draw the link only below `sm`, where it is the target of the "line" layout; from `sm` up the panel shows no footer link. */
  readonly narrowOnly?: boolean;
  readonly screen: string;
  readonly namedFilter?: string;
  readonly params?: Readonly<Record<string, string>>;
};

/** Link at the right edge of a stat-group panel; `label` is an i18n key. */
export type DashboardStatGroupLink = {
  readonly label: string;
  readonly screen: string;
  readonly params?: Readonly<Record<string, string>>;
};

export type DashboardStatGroupLayout = "cards" | "strip";

// Section of several stat panels (e.g. "Net Worth": Assets/Debts/Net). One
// nesting level, no group-of-groups: each child stays a full
// DashboardStatPanel with its own query/id/label. With `label` it sits under a
// section title; without `label` it renders as a flat KPI strip (dividers, no card).
// The gate query of a group always receives the screen filter.
export type DashboardStatGroupPanel = DashboardPanelGate &
  DashboardPanelNarrow & {
    readonly kind: "stat-group";
    readonly id: string;
    readonly label?: string;
    /** i18n key, a line under `label`; the boot validator requires `label`. */
    readonly subtitle?: string;
    readonly span?: DashboardPanelSpan;
    /** `false` draws the stats as separate cards side by side without the outer panel frame, title, subtitle or link. Needs `layout: "cards"` and none of `label`, `subtitle`, `link`. */
    readonly framed?: false;
    /** Default: "strip" without `label`, "cards" with. "strip" with a `label` puts label and subtitle
     *  left, then one box per stat (number large, label bold, sub line small) and the link at the right edge; under sm it collapses to
     *  one line "<title> · <n> <narrowLabel ?? label> · …" with a chevron, clickable to the `link`. */
    readonly layout?: DashboardStatGroupLayout;
    /** Icon left of the one-line phone strip (below `sm`); not drawn on wider screens. Resolved like `DashboardStatPanel.icon`. */
    readonly icon?: PlatformComponent;
    /** Neutral icon key for the same place as `icon`; used when `icon` is not set, and the only icon a native shell draws (left of the group heading). */
    readonly iconKey?: NavIconKey;
    /** Link at the right edge of the panel (label + chevron). */
    readonly link?: DashboardStatGroupLink;
    /** Phone look of the one-line strip; needs a label and layout "strip". */
    readonly narrow?: DashboardStatGroupNarrow;
    /** Tiles per row from `md` up, only with `layout: "cards"`; one column below `sm`. Default: follows the number of tiles. */
    readonly columns?: 2 | 3 | 4;
    readonly stats: readonly DashboardStatPanel[];
  };

export type DashboardStatGroupNarrow = {
  /** Tints the one-line phone strip (background and border) in this tone, e.g. "accent" for a promo-blue inbox line. */
  readonly tone?: SelectOptionTone;
};

// Non-tabular short list (e.g. "upcoming appointments"). Query result
// contract: `{ rows: { primary: DashboardText; trailing?: DashboardText }[] }`.
export type DashboardFeedPanel = DashboardPanelQueryOptions &
  DashboardPanelEmptyState &
  DashboardPanelGate &
  DashboardPanelNarrow & {
    readonly kind: "feed";
    readonly id: string;
    readonly label: string;
    readonly query: string;
    /** Shows the count in the panel head, right-aligned like a list panel's `showTotal`: `{total}` is the query's `total`, else the rows returned. `text` is an i18n key with `{shown}` and `{total}`; without it "{shown} of {total}". */
    readonly showTotal?: true | Pick<DashboardListShowTotal, "text">;
  };

export type DashboardProgressTone = "default" | "danger";

// List of label/value/progress bar (e.g. repayment progress per loan or usage per cap).
// Query result contract, one of two row shapes (`sub` and `tone` work in both):
//   fraction mode  { label: DashboardText; value: DashboardText; fraction: number;
//                    sub?: DashboardText; tone?: DashboardProgressTone }
//   used/limit mode { label: DashboardText; used: number; limit: number | null;
//                    sub?: DashboardText; tone?: DashboardProgressTone }
// `fraction` is clamped to 0..1; `sub` is a small line below the bar (e.g. "42 % repaid").
// In used/limit mode the renderer shows "<used> / <limit>" and fills the bar with
// used / limit (limit 0 fills it completely). `limit: null` shows "<used> / unlimited"
// and no bar. `tone` "danger" colors bar and value; used/limit rows default to "danger"
// once `used >= limit`, fraction rows never get a tone automatically.
export type DashboardProgressListPanel = DashboardPanelQueryOptions &
  DashboardPanelEmptyState &
  DashboardPanelGate &
  DashboardPanelNarrow & {
    readonly kind: "progress-list";
    readonly id: string;
    readonly label: string;
    /** Fills the translated `label` from the query answer: maps a label placeholder to a top-level answer field, e.g. `{ month: "monthName" }` for "Quota {month}" with `{ rows, monthName: "November" }`. Until the answer arrives the placeholders are empty. */
    readonly labelParams?: Readonly<Record<string, string>>;
    /** Top-level answer field holding a text shown muted at the right end of the panel head, e.g. the period ("November"). */
    readonly subtitleField?: string;
    readonly query: string;
  };

/** Folds panels of one dashboard into a single line: a head panel (the one with `actionLabel`)
 *  shows name, `statusBadge` and that button, and its content opens below on demand. Panels that
 *  share `row` without an `actionLabel` appear only while the row is open. One row is open at a time.
 *  Renderers that predate the option draw every panel open. */
export type DashboardPanelRow = {
  readonly row: string;
  readonly actionLabel?: string;
  /** i18n key of one sentence the native row shows under its title and state. */
  readonly hint?: string;
  /** i18n key naming this way when the native row offers several; else the screen's title. */
  readonly wayLabel?: string;
};

// Mounted app component that manages its own data/title (like a custom
// screen, only as a panel — stays at its array position instead of moving
// to a separate slot). No `query`, no `label`: the renderer resolves
// `component` through the same extensionSectionComponents registry as
// entityEdit extension sections and list-header slots.
export type DashboardCustomPanel = DashboardPanelNarrow & {
  readonly kind: "custom";
  readonly id: string;
  readonly collapsed?: Pick<DashboardPanelRow, "row">;
  readonly component: PlatformComponent;
  /** Grid width like the other panels; default is the full row. */
  readonly span?: DashboardPanelSpan;
  /** Static author values laid over the screen's filterParams, like
   *  `DashboardPanelQueryOptions.params`; the panel wins on a name clash. */
  readonly params?: Readonly<Record<string, unknown>>;
  /** Draws the panel only while the gate query answers `field == eq`, like on the other panel kinds. Fail-closed: hidden while loading or on error. */
  readonly visibleWhen?: DashboardPanelVisibility;
};

/** A header button without a record: navigates to a screen or opens an actionForm in a drawer, optionally locked like a toolbar action (`disabled` plus `disabledReason`). */
export type DashboardNavigateAction = Extract<
  ToolbarAction,
  { readonly kind: "navigate" | "drawer" }
>;

/** What the dashboard shows while `query` answers no rows: a heading and its buttons, no header actions and no panels. */
export type DashboardEmptyStart = {
  /** Query (QN) answering `{ rows, total? }`, read without filter or time range. */
  readonly query: string;
  /** i18n key of the heading. */
  readonly title: string;
  /** The first one is drawn as the primary button. */
  readonly actions:
    | readonly [DashboardNavigateAction]
    | readonly [DashboardNavigateAction, DashboardNavigateAction];
};

// Text panel of static blocks, optionally replaced by a query's blocks. A string
// `text`/`items` entry is an i18n key (a missing translation falls back to the
// literal); a DashboardI18nText is translated by the renderer; only `code` is shown verbatim.
/** A text-panel list entry: plain text, or an object that adds an icon left of the text, drawn in the colour of `tone`. */
export type DashboardTextListItem =
  | DashboardText
  | {
      readonly text: DashboardText;
      readonly icon?: NavIconKey;
      readonly tone?: ListBadgeTone;
    };

export type DashboardTextBlock =
  | { readonly kind: "heading"; readonly text: DashboardText }
  | {
      readonly kind: "paragraph";
      readonly text: DashboardText;
      /** Default "muted", like body copy inside panels. "lead" is the larger serif opening sentence of a briefing. */
      readonly emphasis?: "muted" | "strong" | "lead";
    }
  | { readonly kind: "list"; readonly items: readonly DashboardTextListItem[] }
  | { readonly kind: "code"; readonly code: string }
  | { readonly kind: "hint"; readonly text: DashboardText }
  | {
      readonly kind: "link";
      /** Link label (i18n key or DashboardI18nText). */
      readonly text: DashboardText;
      /** Same-feature short id or cross-feature QN `<feature>:screen:<id>`. */
      readonly screen: string;
      /** Show the link only to users holding one of these roles. Display
       *  gate only: the target screen's own `access` stays the enforcement. */
      readonly roles?: readonly string[];
    };

export type DashboardTextPanel = DashboardPanelGate &
  DashboardPanelQueryOptions &
  DashboardPanelNarrow & {
    readonly kind: "text";
    readonly id: string;
    /** Panel title (i18n key). */
    readonly label?: string;
    /** Icon shown before the text blocks (resolved like `DashboardStatGroupPanel.icon`). */
    readonly icon?: PlatformComponent;
    readonly span?: DashboardPanelSpan;
    /** Query answering `{ blocks: DashboardTextBlock[] }`; its blocks replace the static ones.
     *  Static blocks show while it loads, on error and when it answers empty. It may add
     *  `narrowBlocks`, which the renderer shows below `sm` instead of `blocks`. */
    readonly query?: string;
    readonly blocks?: readonly DashboardTextBlock[];
    /** Shown instead of `blocks` below `sm`; a query answering `{ blocks, narrowBlocks }` replaces both. Needs `blocks`. */
    readonly narrowBlocks?: readonly DashboardTextBlock[];
  };

// Live query, so a write that flips `field` swaps panels without reload; hidden while loading.
export type DashboardPanelVisibility = {
  readonly query: string;
  readonly field: string;
  readonly eq: string | number | boolean | null;
};

// Screen-level gate. Panels keep the empty-payload DashboardPanelVisibility; a screen that
// shows one record can hand its route id to the gate query.
export type ScreenVisibility = DashboardPanelVisibility & {
  /** Payload key that receives the screen's route id (projectionDetail only). Without it
   *  the gate query runs with an empty payload. */
  readonly idParam?: string;
};

// Embedded redirect/cancelTarget navigate away from the dashboard — targets meant for tiles omit both.
export type DashboardScreenPanel = DashboardPanelNarrow & {
  readonly kind: "screen";
  readonly id: string;
  /** Same-feature short id or cross-feature QN `<feature>:screen:<id>`. */
  readonly screen: string;
  readonly label?: string;
  /** Status pill beside the heading of a `chromeless` panel; `label` is an i18n key. */
  readonly statusBadge?: {
    readonly label: string;
    readonly tone?: "ok" | "warn" | "bad" | "muted";
  };
  readonly visibleWhen?: DashboardPanelVisibility;
  /** Same-feature short id or cross-feature QN `<feature>:screen:<id>` embedded in this
   *  panel's place when `visibleWhen` is unmet or its query fails (nothing while it loads).
   *  Needs `visibleWhen`; the target must not have a `visibleWhen` of its own. */
  readonly fallback?: string;
  /** Draws the panel as a folded row that unfolds into the embedded screen. */
  readonly collapsed?: DashboardPanelRow;
  /** Render the embedded form without its own card frame and padding, aligned to
   *  the dashboard's page grid like a standalone settings screen. Default false
   *  (framed card); set for panels whose body is a settings-list form, where a
   *  card inside the page would double the inset. */
  readonly chromeless?: boolean;
};

export type DashboardPanelDefinition =
  | DashboardStatPanel
  | DashboardStatGroupPanel
  | DashboardChartPanel
  | DashboardListPanel
  | DashboardFeedPanel
  | DashboardProgressListPanel
  | DashboardTextPanel
  | DashboardCustomPanel
  | DashboardScreenPanel;

// Screen-wide picker (combobox) whose selected value is merged under `id`
// into EVERY panel query of this screen (query handlers validate the value
// themselves against the tenant view — this is UX scoping, not an access
// boundary). Exactly one of `options`/`optionsQuery` is set (the boot
// validator checks).
export type DashboardFilterDefinition = {
  readonly id: string;
  readonly label: string;
  readonly kind: "select";
  readonly placeholder?: string;
  /** i18n key for the "(all)" entry. */
  readonly allLabel?: string;
  readonly options?: readonly { readonly value: string; readonly label: string }[];
  /** Query-Result-Contract: `{ rows: { value: string; label: string }[] }`. */
  readonly optionsQuery?: string;
};

export type DashboardTimeRangeDefinition = {
  readonly id: string;
  /** `label` is an i18n key. */
  readonly options: readonly { readonly value: string; readonly label: string }[];
  readonly default: string;
  /** "header": the switch sits in the shell's page header before the header actions instead of in its own row above the panels. Without a page header, and below `sm`, it stays in that row. */
  readonly placement?: "header";
};

// i18n keys: `badge` is a pill next to the title, `notice` an info strip under the toolbar.
export type DashboardScopeDefinition = {
  readonly badge: string;
  readonly notice?: string;
};

/** Minimum polling interval of `DashboardScreenDefinition.refresh`; shorter values are rejected
 *  at boot (`seconds`) or raised at runtime (`field`). */
export const DASHBOARD_MIN_REFRESH_SECONDS = 5;

// Ties a dashboard to one record, identified by a URL search param. The id is
// merged into every panel query and visibleWhen gate query of the screen
// (screen-kind panels get none), after `filter` and `timeRange` and before a
// panel's own `params`: a panel can still pin its own value, the screen filter
// cannot override the record key.
export type DashboardRecordBinding = {
  /** URL search param carrying the record id. Without it the dashboard shows a
   *  hint instead of its panels and runs no query. */
  readonly param: string;
  /** Key of the id in each panel query payload. Default: `param`. */
  readonly payloadKey?: string;
  /** Optional query for the record row (QN). It receives `{ [payloadKey]: id }`
   *  and returns a flat row; `actions` take that row as their input and
   *  `refresh.field` and `titleField` read from it. */
  readonly query?: string;
  /** Field of the record row shown as the page title. Needs `query`. */
  readonly titleField?: string;
};

/** Polling of the record and all panel queries, never faster than
 *  DASHBOARD_MIN_REFRESH_SECONDS. `field` reads the seconds from the record row
 *  (needs `record.query`), so a monitor can be polled at its own check interval. */
export type DashboardRefresh = { readonly seconds: number } | { readonly field: string };

/** Header button that downloads a CSV: `query` gets the screen filter, time range and record params and answers `{ fileName, csv }` (same contract as the list `exportCsv` toolbar action). Not shown where files cannot be saved (native). */
export type DashboardHeaderCsvAction = Extract<ToolbarAction, { readonly kind: "exportCsv" }>;

export type DashboardHeaderSubtitle = {
  readonly query: string;
  readonly field: string;
};

export type DashboardScreenDefinition = ScreenFrame & {
  readonly type: "dashboard";
  /** Parent screen of a dashboard that has no menu entry of its own, e.g. a settings page. */
  readonly listScreenId?: string;
  /** Subtitle under the title from a query, e.g. "Accepted quotes from Lantek · November 2026". `query` (QN) gets the screen filter, time range and record params; `field` of its answer is a string or DashboardI18nText. Nothing shows while it loads, fails or answers empty. Independent of the static `description`, which still shows too. */
  readonly headerSubtitle?: DashboardHeaderSubtitle;
  readonly panels: readonly DashboardPanelDefinition[];
  /** Panel arrangement, see DashboardLayout. */
  readonly layout?: DashboardLayout;
  /** Only with `layout: "main-side"`: "wide" gives the side column 2/5 of the width (main 3/5) instead of 1/3. Default: 1/3. */
  readonly sideWidth?: "wide";
  /** Binds the dashboard to one record via a URL search param, see DashboardRecordBinding. */
  readonly record?: DashboardRecordBinding;
  /** Header actions on the bound record (writeHandler, navigate, clientAction).
   *  The row is the `record.query` row, or `{ id, [payloadKey]: id }` without a
   *  query. After a success the record and all panels refetch. Needs `record`;
   *  no drawer, redirect or rowClick. */
  readonly actions?: readonly RowAction[];
  /** Header buttons that need no `record` (navigate or drawer); a `disabled` query gate reads the screen's own queries. With `showTitle` they stand next to the heading. */
  readonly headerNavigation?: readonly DashboardNavigateAction[];
  /** CSV download buttons at the right of the header, next to `actions` and `headerNavigation`. */
  readonly headerActions?: readonly DashboardHeaderCsvAction[];
  readonly refresh?: DashboardRefresh;
  readonly filter?: DashboardFilterDefinition;
  /** Segmented control in the toolbar; the value lives in URL search param
   *  `id` and is merged into EVERY panel query (also ignoreScreenFilter ones). */
  readonly timeRange?: DashboardTimeRangeDefinition;
  /** Marks the screen as spanning more than the caller's own scope. */
  readonly scope?: DashboardScopeDefinition;
  /** Show today's date (weekday and day, no time): next to the heading with `showTitle`, else in the top bar where it is hidden below `sm`.
   *  Default true; turn off for dashboards that host forms rather than live metrics. */
  readonly showUpdatedAt?: boolean;
  /** Show the screen title (`screen:<id>.title`) as the page heading, with `headerSubtitle` directly below it. Default false. */
  readonly showTitle?: boolean;
  /** First-run state, see DashboardEmptyStart. */
  readonly emptyStart?: DashboardEmptyStart;
  readonly slots?: ScreenSlots;
};
