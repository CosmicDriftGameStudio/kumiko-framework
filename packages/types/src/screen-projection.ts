import type { FieldCondition } from "./field-state-conditions.ts";
import type { SelectOptionTone } from "./fields.ts";
import type { AccessRule, AgentScreenHints } from "./handlers.ts";
import type { NamedFilterFacetOptions, NamedListFilterRef } from "./named-list-filters.ts";
import type { IconKey, NavIconKey } from "./nav-icon.ts";
import type { FormatSpec, PlatformComponent, ScreenNavSugar, ScreenSlots } from "./screen.ts";
import type {
  DashboardListRowLink,
  DashboardStatTone,
  ScreenVisibility,
} from "./screen-dashboard.ts";
import type {
  EditLayout,
  EntityEditAction,
  EntityEditActionPlacement,
  ListEmptyStateSpec,
  PageHelpSpec,
} from "./screen-entity-edit.ts";
import type {
  ListBadgeTone,
  ListColumnSpec,
  ListNotice,
  ListPaginationMode,
  ListRowAction,
  ListRowDecoration,
  ListSortOption,
  ListSortSpec,
  RowActionDownload,
  RowActionMode,
  RowFieldExtractor,
  ScreenFilter,
  ToolbarAction,
} from "./screen-entity-list.ts";
import type { ScreenFallback } from "./screen-fallback.ts";
import type { ListBulkAction } from "./screen-list-bulk.ts";
import type {
  ListNarrowFacets,
  ListTableOptions,
  ListToolbarActionsPlacement,
} from "./screen-list-table.ts";
import type {
  RecordBannerSpec,
  RecordBreadcrumbSpec,
  RecordProgressSpec,
  RecordStepsSpec,
  RecordSummarySpec,
} from "./screen-record-guidance.ts";

// --- projectionList ---

// Like entityList, but bound to an EXPLICIT query instead of an entity. The
// list-query is taken verbatim from `query` (a fully qualified QN like
// "ledger:query:schedule:list") — NOT derived from the screen's own feature —
// so a screen can render any read-projection, including one owned by a
// different feature (the entityList feature-local resolution can't). Columns
// carry their own labels (no entity to derive field-labels from); there is no
// auto create-navigation (a projection isn't an editable entity list). Row
// interaction is explicit via `rowActions`. The query must return the same
// paged envelope as an entity list-query: `{ rows, nextCursor, total? }`.
// User-toggleable facet dropdown on a projectionList screen.
// entityList derives the same UI from `filterable: true` entity fields plus
// the `<feature>:entity:<entity>:field:<field>:option:<value>` i18n
// convention. Labels here (`label`, `options[].label`, `trueLabel`/
// `falseLabel`) are i18n keys resolved via `translate()` with passthrough
// for unknown keys — not raw display strings. Sent to the server
// as `{field, op:"in", value}` in `payload.filters`, ANDed with `filter`.
// Exception: "dateRange" sends its bounds as the two top-level payload keys
// named in `params`, not as a `filters` entry.
export type ListFacetSpec =
  | {
      readonly field: string;
      readonly type: "select";
      readonly label: string;
      /** Below `sm` the facet opens behind the filter icon next to the search field. */
      readonly narrowPlacement?: "behind-filter";
      /** How the facet is drawn: a dropdown (default), a row of single-choice chips with an "All" chip, or a segment toggle at the right of the toolbar. */
      readonly display?: "select" | "chips" | "segment";
      /** i18n key replacing the default "All" chip text (chips and segment display only); `false` draws no "All" chip, so without a choice `defaultFilters` (relatedList, projectionList) or no filter applies. */
      readonly allLabel?: string | false;
      /** relatedList only: field of the enclosing detail record holding a `{ [optionValue]: ListBadgeTone }` map; a tone from it wins over the option's own `tone`. */
      readonly optionTonesField?: string;
      readonly options: readonly {
        readonly value: string;
        readonly label: string;
        /** Colour of this option's chip or segment (chips and segment display only). */
        readonly tone?: ListBadgeTone;
      }[];
    }
  | {
      readonly field: string;
      readonly type: "boolean";
      readonly label: string;
      /** Below `sm` the facet opens behind the filter icon next to the search field. */
      readonly narrowPlacement?: "behind-filter";
      readonly trueLabel: string;
      readonly falseLabel: string;
    }
  | {
      readonly field: string;
      readonly type: "reference";
      readonly label: string;
      /** Below `sm` the facet opens behind the filter icon next to the search field. */
      readonly narrowPlacement?: "behind-filter";
      /** Entity name (same feature) or `feature:entity` (cross-feature), same
       *  convention as `ListColumnSpec.refEntity`. Options load at render time. */
      readonly entity: string;
      /** Row field on the referenced entity shown as the option label
       *  (default "id"). */
      readonly labelField?: string;
    }
  | {
      /** Declarative only — the date field the range narrows. It is NOT sent
       *  to the server (the bounds go under `params`); it namespaces the
       *  facet's URL keys and tells a reading agent which column this list
       *  is time-rangeable on. */
      readonly field: string;
      readonly type: "dateRange";
      readonly label: string;
      /** Query-payload keys the chosen bounds are sent under as ISO instants.
       *  Explicit rather than a `from`/`to` convention — a query is free to
       *  name its time bounds anything, and the boot-validator checks these
       *  keys against the handler's Zod schema. */
      readonly params: { readonly from: string; readonly to: string };
    }
  | {
      /** Name of a query parameter the handler's Zod schema accepts. */
      readonly field: string;
      /** projectionList only. A parameter without options to pick from: a navigation target (`filter` of a notification target or navigate row action) sets it, the value is sent as the top-level payload key `field`, and the list shows it as a removable chip. It adds no `filters` entry. */
      readonly type: "param";
      /** i18n key or text naming the filter on the chip ("Token"). */
      readonly label: string;
    };

export type ProjectionListScreenDefinition = {
  readonly id: string;
  readonly type: "projectionList";
  /** Default true: the screen fills the shell content height, its body scrolls
   *  inside and the pager / action bar stays pinned. `false` restores page
   *  scroll (table grows with its rows, pager below the last row, form footer
   *  in the flow). */
  readonly fillHeight?: boolean;
  readonly nav?: ScreenNavSugar;
  readonly detailFor?: string;
  readonly description?: string;
  /** Full-width note above the table. */
  readonly notice?: ListNotice;
  /** i18n key of a muted line drawn under the table; `{total}` is the hit count. */
  readonly footnote?: string;
  readonly agent?: AgentScreenHints;
  /** Screen has no nav entry by design (opened via link or navved by the
   *  app); exempts it from the nav-area boot check. */
  readonly dormant?: boolean;
  /** UI-only gate, also on direct URL access; handlers still enforce access. Unmet or failed renders `fallback`. */
  readonly visibleWhen?: ScreenVisibility;
  /** Same-feature short id or cross-feature QN `<feature>:screen:<id>` shown when `visibleWhen` is unmet (default: standard notice). */
  readonly fallback?: ScreenFallback;
  readonly query: string;
  readonly columns: readonly ListColumnSpec[];
  /** Row field holding a SelectOptionTone; the row is toned like relatedList `rowTone`, other values leave it untoned. */
  readonly rowToneField?: string;
  /** Row field (boolean): a row with a true value is drawn entirely in the muted text colour. */
  readonly mutedRowField?: string;
  /** Computed row fields from an app query, merged into the query rows; see `ListRowDecoration`. */
  readonly rowDecoration?: ListRowDecoration;
  readonly rowRenderer?: PlatformComponent;
  readonly rowActions?: readonly ListRowAction[];
  /** A tap or click anywhere on a row opens the screen the row names in `screenField` (qualified screen name), parametrized by the row's `paramsField` object like a column's `linkScreenField`. A row without a screen does nothing. Beats the app-wide `onRowClick`; not combined with a rowAction marked `rowClick: true`. */
  readonly rowLink?: Pick<
    Extract<DashboardListRowLink, { screenField: string }>,
    "screenField" | "paramsField"
  >;
  /** Layout of the row-action column — see `RowActionMode`. */
  readonly rowActionMode?: RowActionMode;
  /** Bulk actions over checkbox-selected rows, each pointing at a writeHandler row action. Adds a checkbox column and a selection bar; without it the list has no checkboxes. */
  readonly bulkActions?: readonly ListBulkAction[];
  readonly toolbarActions?: readonly ToolbarAction[];
  /** "toolbar": from `md` up the `toolbarActions` end the filter row, after the "Sorted by" select, instead of standing in the page header. Below `md` they stay in the header. Default "header": only `style: "primary"` actions without confirm stand in the page header. Set "header" explicitly and every action without confirm stands there, with its own style. Needs `toolbarActions`. */
  readonly toolbarActionsPlacement?: ListToolbarActionsPlacement;
  /** From `sm` up, a "Sorted by" select in the filter row (same options as the narrow sort control); column headers stay sortable. Needs `sortOptions`. */
  readonly toolbarSort?: true;
  /** "pills": below `sm` the select facets render as rounded pill triggers with a stronger border; from `sm` up unchanged. */
  readonly narrowFacets?: ListNarrowFacets;
  readonly pagination?: ListPaginationMode;
  readonly pageSize?: number;
  /** Opt-in table behaviour: remembered state, reset, column picker, density. */
  readonly table?: ListTableOptions;
  readonly defaultSort?: ListSortSpec;
  /** Choices of the "Sorted by" select in the toolbar (and the narrow-width sort control) instead of one entry per column; every field must be sortable. */
  readonly sortOptions?: readonly ListSortOption[];
  /** Replaces the default empty-list title/hint; the create button stays when the list can create. */
  readonly emptyState?: ListEmptyStateSpec;
  /** i18n key for the primary create button label (default `kumiko.actions.create`). */
  readonly createLabel?: string;
  /** Icon of the create button, default "plus". */
  readonly createIcon?: IconKey;
  /** i18n key of the plural noun for the list size in the phone sort line ('{count}' pluralised, e.g. "contract"/"contracts"). Default `<feature>:entity:<entity>:noun`, which a projectionList has no entity for. */
  readonly itemNounKey?: string;
  /** i18n key for the search field placeholder (default `kumiko.list.search-placeholder`). */
  readonly searchPlaceholder?: string;
  readonly searchable?: boolean;
  /** Derived by buildAppSchema from the query handler's Zod schema (`sort`
   *  param present). Same type serves author and wire schema (no separate
   *  client-facing screen type exists), so this stays structurally
   *  writable — validateProjectionListScreens rejects any hand-authored
   *  value at boot. */
  readonly sortable?: boolean;
  /** Derived by buildAppSchema from the query handler's Zod schema (`cursor`
   *  or `offset` param present). See `sortable` doc for why this is
   *  boot-enforced rather than type-enforced. */
  readonly paginated?: boolean;
  /** Server-side filter, fixed on the screen — see `ScreenFilter` doc above
   *  (entityList). Field existence can't be checked without an entity; the
   *  boot-validator only checks structure (`op:"in"` ⇒ array value). */
  readonly filter?: ScreenFilter;
  /** User-toggleable facet dropdowns — see `ListFacetSpec` doc. `field`
   *  must be a declared column, except for `type: "reference"`: it filters
   *  by id through the bound query's `filters` and needs a registered
   *  `entity` instead. The bound query handler must accept `filters` in its
   *  Zod schema — the boot-validator checks both. A
   *  "dateRange" facet instead needs its two `params` keys in that schema;
   *  it sends no `filters` entry. */
  readonly facets?: readonly ListFacetSpec[];
  /** Initial facet selection per facet `field`: option values or a boolean. Same semantics as `EntityListScreenDefinition.defaultFilters`: applies only while the URL carries no value for that field, "no filter" is remembered in the URL, a reset returns to it, and it is not applied while a named filter is active. */
  readonly defaultFilters?: Readonly<Record<string, readonly string[] | boolean>>;
  /** Named work-queue rules the bound query understands: its Zod schema must have a
   *  `namedFilter` key (boot-checked) and is sent the selected id in every list and count query. */
  readonly namedFilters?: readonly NamedListFilterRef[];
  /** Presentation of `namedFilters` in the toolbar; needs `namedFilters`. */
  readonly namedFilterFacet?: NamedFilterFacetOptions;
  /** Id from `namedFilters` that is active while the URL names none, so the list opens filtered and its chip shows as selected. The user switches to another chip; the default itself cannot be switched off. */
  readonly defaultNamedFilter?: string;
  readonly slots?: ScreenSlots;
  readonly access?: AccessRule;
};

// --- projectionDetail ---

// Read-only counterpart to projectionList — a single-row inspector bound to
// an EXPLICIT query instead of an entity (`entityEdit` requires `r.entity`,
// which a direct-write/projection read-model like `jobs`/`sessions` doesn't
// have). There is no write path: the renderer forces every field
// readOnly structurally (not just by convention — see
// renderer/projection-detail-shim.ts), so no `<entity>:write:...:update`
// command is ever constructed. `idParam` names the query-payload key the
// route's row-id is passed under; defaults to "id", but a query handler
// owned by a different feature may already use a domain-specific param name
// (e.g. jobs' `detailQuery` expects `runId`) — this lets the primitive bind
// to it without forcing a handler rename. Extension sections aren't
// supported (no entity for them to persist against); the boot-validator
// rejects them. `relatedList` sections ARE supported — they run their own
// query against the displayed record's id, independent of the entity gap
// above.
export type RecordHeaderSubtitlePart =
  | string
  | {
      readonly field: string;
      readonly navigate?: MetricNavigate;
      /** Formats the raw field value (e.g. `timestamp`); an empty value is still dropped. */
      readonly format?: FormatSpec;
      /** i18n key of a text before the value ("Owner "); it stays plain text, a `navigate` link covers only the value. Dropped with an empty value. */
      readonly prefix?: string;
    };

export type RecordHeaderSpec = {
  readonly title: string;
  /** Field holding a short title for the desktop top bar ("Orders › SO-10482 ● processing"); the body keeps the full `title` as the h1. Default: the title. */
  readonly shortTitle?: string;
  /** Field name, or several parts (field name or `{ field, navigate }`)
   *  joined by a separator; parts with an empty value are dropped. */
  readonly subtitle?: string | readonly RecordHeaderSubtitlePart[];
  /** Field holding a plain-text subtitle shown instead of `subtitle` below `sm` (e.g. "Main St 12, Berlin · 3 rooms"). */
  readonly narrowSubtitle?: string;
  /** i18n key of a short title for the phone top bar ("Approval") instead of the record title. */
  readonly narrowTitle?: string;
  readonly status?: string;
  /** Record field of a second badge after the `status` badge; text and tone resolve like `status` (same `statusTones`). */
  readonly secondaryStatus?: string;
  /** Formats the `secondaryStatus` badge text like `statusFormat` does for `status`, so the app needs no extra translated field. Without it, the field's layout renderer is used when it is `enumOption` or `i18nText`. */
  readonly secondaryStatusFormat?: FormatSpec;
  /** Formats the badge text (typically `enumOption` with a `keyPrefix`); tones still resolve on the raw value. Needs `status`. Without it, the `status` field's layout renderer is used when it is `enumOption` or `i18nText`. */
  readonly statusFormat?: FormatSpec;
  /** Record field holding an absolute http(s) URL. When present and the
   *  field's value is such a URL, the subtitle renders as an external link
   *  (`target="_blank"`) instead of plain text. Only valid with the string
   *  form of `subtitle`. */
  readonly subtitleHref?: string;
  /** Record field whose value selects the `statusTones` entry, for a badge text that
   *  carries more than the state (e.g. "Terminated on 31.03.2027"). Defaults to `status`. */
  readonly statusToneField?: string;
  /** Badge tone per `statusToneField` value (default: the `status` value); unlisted values fall back to the value heuristic. `violet` is the list badge palette's violet. */
  readonly statusTones?: { readonly [statusValue: string]: SelectOptionTone | "violet" };
};

// Same shape as `RowActionNavigate`'s screen/entity choice, minus the fields
// a metric click has no use for (id, confirm, style).
export type MetricNavigate = {
  readonly screen?: string;
  readonly entity?: string;
  readonly entityId?: string;
  readonly params?: RowFieldExtractor;
  /** Section id of the tab to activate at the destination. Alone (no
   *  `screen`/`entity`), it activates that tab on the current record
   *  instead of navigating away. */
  readonly tab?: string;
};

// `label` is an i18n key and required: there is no fallback to the raw column name.
export type MetricSpec = {
  readonly field: string;
  readonly label: string;
  /** Record field of the detail query holding the label text, e.g. "Rent from 01.12."; it replaces the static `label` while it holds a non-empty string. The static `label` stays the fallback. */
  readonly labelField?: string;
  readonly navigate?: MetricNavigate;
  /** Leaves the metric out below `sm`. */
  readonly hideOnNarrow?: true;
  /** Tile color as on dashboard stat panels; not applied while the value is 0. */
  readonly tone?: DashboardStatTone;
  /** Record field of the detail query holding a SelectOptionTone; a valid value overrides `tone`, also at value 0. Empty or unknown values fall back to `tone`. */
  readonly toneField?: string;
  /** Record field of the detail query shown as a small line under the value; the value stays the number. Same name as `DashboardStatPanel.subField`. */
  readonly subField?: string;
  /** Record field shown instead of `subField` below `sm` ("of 2,850 €" instead of "0 of 2,850.00 €"). */
  readonly subFieldNarrow?: string;
  /** Icon chip of the tile; only drawn with `metricsStyle: "tiles"`. */
  readonly icon?: NavIconKey;
  /** Formats the displayed value (e.g. `date`, `enumOption`); the tone still resolves on the raw value. */
  readonly format?: FormatSpec;
  /** Shows the metric only while the loaded record matches; same `{ field, eq | ne | in | notIn }` syntax as a section's `visibleWhen`. `field` must be an output field of the detail query. */
  readonly visibleWhen?: Exclude<FieldCondition, boolean>;
  /** Section ids of the tabs the metric shows on, so tab-specific figures do not crowd unrelated tabs. Like a header action's `showOnTabs`, it stays hidden while no tab is active. Needs `layout.mode: "tabs"`; ids must exist. */
  readonly showOnTabs?: readonly string[];
};

/** An entry of `ProjectionDetailScreenDefinition.actions`: any record action, or a `download` that only a detail header can show. */
export type ProjectionDetailAction =
  | EntityEditAction
  | (RowActionDownload & { readonly placement?: EntityEditActionPlacement });

export type ProjectionDetailScreenDefinition = {
  readonly id: string;
  readonly type: "projectionDetail";
  /** Default true: the screen fills the shell content height, its body scrolls
   *  inside and the pager / action bar stays pinned. `false` restores page
   *  scroll (table grows with its rows, pager below the last row, form footer
   *  in the flow). */
  readonly fillHeight?: boolean;
  readonly nav?: ScreenNavSugar;
  readonly detailFor?: string;
  readonly description?: string;
  readonly agent?: AgentScreenHints;
  /** Screen has no nav entry by design (opened via link or navved by the
   *  app); exempts it from the nav-area boot check. */
  readonly dormant?: boolean;
  /** UI-only gate, also on direct URL access; handlers still enforce access. Unmet or failed renders `fallback`. */
  readonly visibleWhen?: ScreenVisibility;
  /** Same-feature short id or cross-feature QN `<feature>:screen:<id>` shown when `visibleWhen` is unmet (default: standard notice). */
  readonly fallback?: ScreenFallback;
  readonly query: string;
  /** Query output field whose value titles the page header (breadcrumb) when no `header` is set. */
  readonly recordTitleField?: string;
  /** Focused shell while the record is open: the app header actions leave the shell header, and on phones a top bar with the record title, a back arrow to the parent list and the page-header overflow menu replaces it. Default off. */
  readonly focus?: boolean;
  /** Query-payload key for the row-id. Default "id". */
  readonly idParam?: string;
  /** The server determines the shown row from the caller's session/context
   *  instead of a row id in the path — a self-service screen ("my profile",
   *  "my data") that has no row to link to (unlike `EntityEditScreenDefinition.
   *  singleton`, which still resolves via `<entity>:list` limit 1; here the
   *  query itself owns the row selection, e.g. `user:query:user:me`). The
   *  query is called WITHOUT the `idParam` key — there is no id to send, so
   *  the boot-validator rejects declaring `idParam` alongside this flag
   *  instead of letting one silently win. Stricter than an id-addressed
   *  screen, not looser: the server picks the row, so no client-supplied id
   *  can reach the query — a stray id on the path is ignored, never
   *  forwarded. */
  readonly singleton?: boolean;
  /** The record and its relatedList sections refetch when an entity the query names in
   *  `liveEntities` (or its own, from `<feature>:query:<entity>:<verb>`) changes. Default true;
   *  `false` keeps the first answer until the screen is opened again. */
  readonly live?: boolean;
  readonly layout: EditLayout;
  /** Optional per-field label i18n key (field name → key), analogous to
   *  entityEdit.fieldLabels. The pseudo entity `__projection-detail__` has
   *  no natural field namespace — a missing entry falls back to the
   *  convention `<feature>:entity:__projection-detail__:field:<name>`. */
  readonly fieldLabels?: Readonly<Record<string, string>>;
  /** Record header above the layout — title/subtitle/status name columns
   *  in the query row (not literals). Rendered only when set. */
  readonly header?: RecordHeaderSpec;
  /** Metric band above the layout — column names in the query row, each with its own i18n `label`.
   *  Rendered only when set. */
  readonly metrics?: readonly MetricSpec[];
  /** "tiles" draws the metrics as the dashboard KPI tiles (StatCard) instead of the plain band. */
  readonly metricsStyle?: "band" | "tiles";
  /** On screens under md, `narrow: "after-guidance"` moves the metrics below the summary, banner and steps, ahead of the tabs; `"before-steps"` puts them below the summary and banner, ahead of the next step. Works with the page header and the head card; only the metric tiles move, the subtitle and status line stay under the title. */
  readonly metricsPlacement?: {
    readonly narrow?: "after-guidance" | "before-steps";
    /** `"after-guidance"` also on md and wider: the band leaves the header and sits below the summary, banner and steps, ahead of the tabs, so a banner is read before the figures. */
    readonly wide?: "after-guidance";
  };
  /** Record field holding one line of text shown instead of the metrics below `sm`. The metrics stay on larger screens; an empty value keeps them on phones too. */
  readonly mobileSummary?: string;
  /** `false` leaves out the "On this page" navigation of a stacked (non-tabs) layout. */
  readonly pageNavigation?: false;
  /** A tab holding fields sections and a relatedList with `photoGrid` shows the fields left and the photos right from `lg` up. */
  readonly photosBeside?: true;
  /** Path above the header (query column holding items). */
  readonly breadcrumb?: RecordBreadcrumbSpec;
  /** One emphasized sentence below the header. */
  readonly summary?: RecordSummarySpec;
  /** Notice below the summary. Its `actions` are evaluated against the notice like a list row (`visible`, `params`, `payload` read the notice); a writeHandler without `payload` sends the shown record's id; `rowClick` and `showOnTabs` are rejected. */
  readonly banner?: RecordBannerSpec;
  /** "Next steps" panel. Its `actions` are evaluated against the step like a list row (`visible`, `params`, `payload` read the step); a writeHandler without `payload` sends the shown record's id; `rowClick` and `showOnTabs` are rejected. */
  readonly steps?: RecordStepsSpec;
  /** Process chains the record is part of, drawn as step bars between the banner and the steps panel. Reads `RecordProgress[]` from the query row; an empty array shows no block. */
  readonly progress?: RecordProgressSpec;
  /** Parent list screen (short id) for a "back" navigation. */
  readonly listScreenId?: string;
  readonly slots?: ScreenSlots;
  readonly access?: AccessRule;
  /** General help of the page, plus the help sections of its relatedList sections; a status section needs `entity` here. */
  readonly pageHelp?: PageHelpSpec;
  /** Header action buttons. Reuses `RowAction` — the screen's single
   *  displayed record stands in for the "row", so `pick`/`map`, `visible`,
   *  `confirm`/`confirmLabel` and `style` keep their meaning unchanged.
   *  `rowClick` has no target here (there is no row to click) and is
   *  rejected by the boot-validator. `placement: "menu"` puts the action
   *  into the header "…" menu instead of a button (without a header menu it
   *  falls back to inline). */
  readonly actions?: readonly ProjectionDetailAction[];
  /** Id of the action that stays the visible header button when the actions
   *  collapse into a menu (and the one that keeps the phone icon slot when it
   *  has an icon and no confirm). An `actions` id or `"edit"` (the default edit
   *  action); default precedence is `edit`, then `style: "primary"`, then the
   *  first action. */
  readonly primaryAction?: string;
  /** Action ids that stay visible buttons next to the primary action when the rest
   *  collapses into the menu. Same id rules as `primaryAction`; the phone header keeps
   *  its single icon button. */
  readonly inlineActions?: readonly string[];
  /** Ids of `actions` shown in the pinned footer bar instead of the header, in declaration order.
   *  Style "primary" marks the main button. An id must not also be `primaryAction` or in `inlineActions`. */
  readonly footerActions?: readonly string[];
  /** i18n key of a note on the left of the footer bar ("Changes go out with the release"); hidden below `sm`. Needs `footerActions`. */
  readonly footerHint?: string;
  /** Tab that opens first when the URL names none: the first rule whose condition holds on the record wins, else the first visible tab. Needs `layout.mode: "tabs"`; every tab stays visible. */
  readonly initialTab?: readonly ProjectionDetailInitialTab[];
  /** How head fields render. Default "text" — plain text instead of a
   *  disabled Input, since every field on this screen type is forced
   *  readOnly anyway (there is no write path, see the shim doc above).
   *  Set "form" to opt back into the disabled-Input look. */
  readonly valueDisplay?: "form" | "text";
};

/** One `initialTab` rule: `tab` is a section id of the layout. */
export type ProjectionDetailInitialTab = {
  readonly when: Exclude<FieldCondition, boolean>;
  readonly tab: string;
};
