import type { AgentScreenHints } from "./agent-hints.ts";
import type { SelectOptionTone } from "./fields.ts";
import type { AccessRule } from "./handlers.ts";
import type { NavIconKey } from "./nav-icon.ts";
import type {
  ActionFormScreenDefinition,
  SecretMintScreenDefinition,
} from "./screen-action-form.ts";
import type {
  ConfigEditScreenDefinition,
  CustomScreenDefinition,
  SecretsEditScreenDefinition,
} from "./screen-custom-config.ts";
import type { DashboardScreenDefinition, ScreenVisibility } from "./screen-dashboard.ts";
import type { EntityEditScreenDefinition } from "./screen-entity-edit.ts";
import type { EntityListScreenDefinition } from "./screen-entity-list.ts";
import type { ScreenFallback } from "./screen-fallback.ts";
import type {
  ProjectionDetailScreenDefinition,
  ProjectionListScreenDefinition,
} from "./screen-projection.ts";
import type { TimelineScreenDefinition } from "./screen-timeline.ts";

export type { FieldIconKey } from "./field-icon.ts";

// Screen definitions describe how a feature surfaces data to the user.
// Pure data — the engine stores these verbatim and ui-core / the renderer
// packages decide what to do with them. The framework must not import
// React / react-native from here; renderer components stay opaque so
// `engine/` imports don't pull the whole UI toolchain into every bundle.
//
// Note on `id`: feature authors write the short form ("product-list"); the
// registry overwrites `id` with the qualified name ("shop:screen:product-list")
// in its stored copies. Callers of `registry.getScreen(qn)` /
// `getAllScreens()` / `getScreensByEntity(...)` always see the qualified id.
// `feature.screens[shortId]` on the unregistered FeatureDefinition keeps
// the short form.

// A per-platform component pair — used anywhere a feature attaches a
// rendered component (screens, slots, routes, field renderers, future
// r.uiComponent). Both fields are `unknown` so the engine doesn't depend
// on React types; ui-core resolves the correct platform at mount-time.
// Framework code only checks structural presence.
export type PlatformComponent = {
  readonly react?: unknown;
  /** An extension section may carry `{ hint: "<i18nKey>" }` here instead of a native component: the native app then draws the section title and the translated text as a footnote. */
  readonly native?: unknown;
};

/** The declarative `native` branch of an extension section that only shows a note on the phone. */
export type NativeHintComponent = {
  readonly hint: string;
  /** iPhone system look: the section is a value row (title left, this record field right) with the hint as its footnote. */
  readonly valueField?: string;
  /** Same, for a secret that is never shown: the value is a row of dots. */
  readonly masked?: boolean;
};

// Closed set of unit identifiers for `{ format: "unit" }` (no bare `string`
// per house convention). "m2" has no ECMA-402 sanctioned unit — Intl throws
// RangeError for "square-meter" — so renderer/headless's applyFormatSpec
// formats it as a locale-formatted number with a literal "m²" suffix. The
// rest map to a CLDR-sanctioned Intl.NumberFormat unit id and get
// locale-correct pluralization/spacing straight from Intl.
export type UnitKey = "m2" | "km" | "m" | "kg" | "percent" | "mi";

type NumberFormatOptions = {
  readonly locale?: string;
  readonly grouping?: boolean;
  /** Intl `minimumFractionDigits` / `maximumFractionDigits` (integers 0..20,
   *  min <= max). Without them Intl cuts at 3 digits, so 0.0004 renders as
   *  "0". Invalid values are ignored. */
  readonly minimumFractionDigits?: number;
  readonly maximumFractionDigits?: number;
};

// Built-in value formatters. Apps extend via module augmentation:
//   declare module "@cosmicdrift/kumiko-framework/engine/types" {
//     interface FieldFormatRegistry { myFormat: { myOption?: string } }
//   }
// renderer/web handles all built-in keys; unknown app-specific keys fall back
// to String(value).
export interface FieldFormatRegistry {
  timestamp: {
    readonly locale?: string;
    readonly dateStyle?: "full" | "long" | "medium" | "short";
    readonly timeStyle?: "full" | "long" | "medium" | "short";
    /** IANA zone id (e.g. "Europe/Berlin"). Default: the runtime's zone. */
    readonly timeZone?: string;
    /** i18n key of the text an empty value shows (e.g. "never"); without it an empty cell stays blank. */
    readonly emptyLabel?: string;
  };
  /** Epoch ms or ISO timestamp, shown as "5 min. ago" at render time (a table cell does not tick).
   *  Defaults: `style: "short"`, `withTime: true` (clock time on "yesterday" and on the absolute date; `false` leaves it out),
   *  `absoluteAfterDays: 7` (from then on the absolute date, "29 Oct 2026", replaces the relative text); under a minute reads "just now". */
  relativeTime: {
    readonly locale?: string;
    readonly style?: "long" | "short" | "narrow";
    readonly absoluteAfterDays?: number;
    readonly withTime?: boolean;
    /** IANA zone id for the clock time and the day boundary. Default: the runtime's zone. */
    readonly timeZone?: string;
  };
  date: {
    readonly locale?: string;
    readonly dateStyle?: "full" | "long" | "medium" | "short";
  };
  /** A `YYYY-MM` value (text field `format: "month"`) as month and year, "Juni 2026"; anything else stays as stored. */
  month: { readonly locale?: string };
  /** Telephone number shown as a `tel:` link in list cells, like a read-only `format: "phone"` field. */
  phone: Record<never, never>;
  /** In list cells a tone draws the label as a status pill; each tone needs its own label (`trueTone` needs `trueLabel`, `falseTone` needs `falseLabel`). */
  boolean: {
    readonly trueLabel?: string;
    readonly falseLabel?: string;
    readonly trueTone?: SelectOptionTone;
    readonly falseTone?: SelectOptionTone;
  };
  /** ISO 4217 code such as "EUR"; the value is an amount in minor units (4250 = 42.50 EUR), formatted with Intl in the UI locale. */
  currency: {
    readonly currency: string;
    readonly locale?: string;
    /** "major" reads the value as a whole-unit amount (1890.5 = 1,890.50) instead of minor units. Default "minor". */
    readonly amountIn?: "minor" | "major";
  };
  /** Money value as the executor reads it, `{ amount, currency }` with the amount in minor units (4250 = 42.50 EUR); formatted with Intl in the value's own currency and the UI locale. */
  money: { readonly locale?: string };
  priority: { readonly emptyLabel?: string; readonly prefix?: string };
  /** `grouping: false` renders without thousands-separators (e.g. a model
   *  year: "2021", not "2.021"). Default `true`. */
  number: NumberFormatOptions;
  /** Same options as `number`. */
  decimal: NumberFormatOptions;
  bigInt: { readonly locale?: string; readonly grouping?: boolean };
  // Value is percent *points* (12 → "12 %"), not a 0..1 ratio — Intl
  // style:"unit"/unit:"percent" does NOT multiply by 100 (unlike style:"percent").
  unit: {
    readonly unit: UnitKey;
    readonly locale?: string;
    readonly unitDisplay?: "long" | "short" | "narrow";
    /** Intl fraction digits (integers 0..20, min <= max); `minimumFractionDigits: 1` renders "743,0 kg". */
    readonly minimumFractionDigits?: number;
    readonly maximumFractionDigits?: number;
  };
  // Resolves an enum value through the i18n convention
  // `<feature>:entity:<entity>:field:<field>:option:<value>` — same
  // fallback-to-raw-value rule as buildOptionLabels: an untranslated key
  // renders the raw enum value instead of the literal i18n key.
  // `optionsOf: "<feature>:<entity>.<field>"` names a select or multiSelect field; boot checks
  // that it exists. `keyPrefix` is for labels outside the field-option convention.
  // `tones` draws the translated label as a status pill in list cells, the
  // way a select field with `optionTones` does on an entityList.
  enumOption:
    | {
        readonly keyPrefix: string;
        readonly optionsOf?: never;
        readonly tones?: Readonly<Partial<Record<string, SelectOptionTone>>>;
      }
    | {
        readonly optionsOf: string;
        readonly keyPrefix?: never;
        readonly tones?: Readonly<Partial<Record<string, SelectOptionTone>>>;
      };
  /** Value is a `DashboardI18nText` (`{ i18nKey, i18nParams }`) a query built
   *  server-side, or a plain i18n key, translated in the user's language. */
  i18nText: {
    /** Native list cells only: the row field that holds the key, for a column whose own value is not it. */
    readonly field?: string;
    /** Native list cells only: the row field whose text shows when the key has no translation. */
    readonly fallbackField?: string;
  };
  /** A list of names (`string[]`) drawn as one neutral pill per entry in list cells; elsewhere the entries are joined with ", ". */
  chips: Record<never, never>;
  /** JSON-safe structured value rendered as indented text. */
  json: { readonly indent?: number };
  /** List cell: FileRef id (or id array) as a thumbnail. `variant` names an
   *  image variant to request (falls back to the original if it is not served).
   *  Outside list cells the raw value is shown. */
  image: { readonly variant?: string };
  /** FileRef id (or id array) as a download link with the file name. On a
   *  read-only detail field it renders a file list with download links and an
   *  inline preview for PDFs; elsewhere the raw value is shown.
   *  `previewOpenByDefault` opens the newest (last) file's PDF preview initially.
   *  `viewInDrawer` adds a "View" action to list cells for PDFs that opens the PDF viewer in a drawer. */
  file: { readonly previewOpenByDefault?: boolean; readonly viewInDrawer?: boolean };
}

// Discriminated union derived from the registry — one variant per key.
// JSON-safe: no function members, survives buildAppSchema → GET /api/schema.
export type FormatSpec = {
  [K in keyof FieldFormatRegistry]: { readonly format: K } & FieldFormatRegistry[K];
}[keyof FieldFormatRegistry];

// Level-2 field renderer (ui-architecture.md §Renderer Customization):
//   - PlatformComponent → platform-specific component from the same feature
//   - string            → cross-feature QN reference (resolved at mount-time)
//   - FormatSpec        → declarative value formatter, JSON-safe ({ format: "timestamp" } etc.)
export type FieldRenderer = PlatformComponent | string | FormatSpec;

export type {
  FieldCondition,
  FieldConditionLeaf,
  NonBooleanFieldCondition,
} from "./field-state-conditions.ts";

// --- shared slots (Level 4 from ui-architecture.md) ---

// Part of every variant rather than of the `ScreenDefinition` union only, so a screen typed as its
// own concrete kind (`const screen: CustomScreenDefinition = {...}`) still accepts all of these.
export type ScreenFrame = {
  readonly id: string;
  readonly nav?: ScreenNavSugar;
  readonly detailFor?: string;
  readonly description?: string;
  readonly agent?: AgentScreenHints;
  /** Screen has no nav entry by design (opened via link, or navved by the app, e.g. a
   *  settings-area self-service screen); exempts it from the nav-area boot check. On a `custom`
   *  screen, `createKumikoApp`'s boot diagnostic also skips it instead of flagging every consumer
   *  that doesn't mount the client plugin. Only set it on screens the feature itself never navs:
   *  one the feature does nav still needs its client plugin mounted by every consumer. */
  readonly dormant?: boolean;
  /** UI-only gate, also on direct URL access; handlers still enforce access. Unmet or failed renders `fallback`. */
  readonly visibleWhen?: ScreenVisibility;
  /** Same-feature short id or cross-feature QN `<feature>:screen:<id>` shown when `visibleWhen` is unmet (default: standard notice). */
  readonly fallback?: ScreenFallback;
  readonly access?: AccessRule;
};

export type ScreenFillHeight = {
  /** Default true: the screen fills the shell content height, its body scrolls
   *  inside and the pager / action bar stays pinned. `false` restores page
   *  scroll (table grows with its rows, pager below the last row, form footer
   *  in the flow). */
  readonly fillHeight?: boolean;
};

export type ScreenSlots = {
  readonly header?: PlatformComponent;
  /** entityEdit / actionForm: rendered on the right of the form title, same row. */
  readonly titleAction?: PlatformComponent;
  readonly beforeForm?: PlatformComponent;
  readonly afterForm?: PlatformComponent;
  /** entityEdit / actionForm / configEdit: a column right of the form from `xl`
   *  (sticky; the form column keeps its width, at most half for `layout.width: "full"`;
   *  the section navigation is dropped). Below `xl`, and outside the padded screen form,
   *  it renders under the sections. Receives the live form values. */
  readonly sidebar?: PlatformComponent;
  readonly footer?: PlatformComponent;
  /** entityEdit wizard: marks `footer` as the sticky-footer primary action
   *  (pinned `max-sm:fixed` group on mobile) instead of the
   *  non-sticky secondary bucket it falls into by default alongside
   *  Back/Cancel. Set this when `footer` renders the screen's actual
   *  submit-type action (e.g. a custom "Publish" button standing in for, or
   *  beside, the built-in Finish/Save) — the renderer can't infer that from
   *  the slot's arbitrary rendered output, only from this declaration. */
  readonly footerPrimary?: boolean;
  readonly toolbar?: PlatformComponent;
};

// --- discriminated union ---

// Inline nav-entry sugar for `r.screen({ ..., nav: {...} })` — covers the
// common case of "one nav entry pointing at this screen". The nav entry's
// `id`/`screen` are synthesized from the screen's own id; for anything
// beyond label/icon/parent/order (access-gating, workspaces, actions),
// declare a standalone `r.nav()` entry instead.
export type ScreenNavSugar = {
  readonly label: string;
  readonly icon?: NavIconKey;
  readonly parent?: string;
  readonly order?: number;
};

// `detailFor` applies to any screen kind because any kind can be the
// detail view for an entity — including `custom`: in app repos, detail
// screens are overwhelmingly custom screens today (projectionDetail
// doesn't carry entity semantics). Value is an entity name in the same
// (unqualified, globally-unique) form as `entity` on
// `EntityListScreenDefinition` — entities are never feature-prefixed, so
// there's no separate qualification step.
export type ScreenDefinition =
  | EntityListScreenDefinition
  | ProjectionListScreenDefinition
  | ProjectionDetailScreenDefinition
  | DashboardScreenDefinition
  | TimelineScreenDefinition
  | EntityEditScreenDefinition
  | ActionFormScreenDefinition
  | ConfigEditScreenDefinition
  | SecretsEditScreenDefinition
  | SecretMintScreenDefinition
  | CustomScreenDefinition;

export type { NamedFilterFacetOptions } from "./named-list-filters.ts";
export type {
  ActionFormFooterAction,
  ActionFormLoad,
  ActionFormPreview,
  ActionFormPreviewBanner,
  ActionFormPreviewFooterRow,
  ActionFormPreviewList,
  ActionFormRedirect,
  ActionFormScreenDefinition,
  ActionFormSuccessFact,
  ActionFormSuccessItems,
  ActionFormSuccessLink,
  ActionFormValueType,
  FormFieldDerivation,
  FormFieldDerivationWithoutList,
  SecretMintConfirmStep,
  SecretMintScreenDefinition,
  SecretReveal,
  SecretRevealField,
} from "./screen-action-form.ts";
export type {
  ConfigEditAction,
  ConfigEditPreview,
  ConfigEditPreviewLine,
  ConfigEditScreenDefinition,
  CustomScreenDefinition,
  CustomScreenRoute,
  SecretsEditScreenDefinition,
  SecretsEditSection,
} from "./screen-custom-config.ts";
export type {
  DashboardChartKind,
  DashboardChartLastBucketLabel,
  DashboardChartLayout,
  DashboardChartMarkerKind,
  DashboardChartPanel,
  DashboardChartRangeOption,
  DashboardChartRanges,
  DashboardChartSpec,
  DashboardChartThreshold,
  DashboardChartThresholdTone,
  DashboardChartTone,
  DashboardCurrencyFormat,
  DashboardCustomPanel,
  DashboardDateParam,
  DashboardFeedPanel,
  DashboardFilterDefinition,
  DashboardHeaderCsvAction,
  DashboardI18nText,
  DashboardLayout,
  DashboardListCountBadge,
  DashboardListFooterLink,
  DashboardListNarrow,
  DashboardListPanel,
  DashboardListRowLink,
  DashboardListRowToneMarker,
  DashboardMoneyParam,
  DashboardNavigateAction,
  DashboardPanelColumn,
  DashboardPanelDefinition,
  DashboardPanelEmptyState,
  DashboardPanelGate,
  DashboardPanelNarrow,
  DashboardPanelQueryOptions,
  DashboardPanelSpan,
  DashboardPanelVisibility,
  DashboardProgressListPanel,
  DashboardProgressTone,
  DashboardRecordBinding,
  DashboardRefresh,
  DashboardRelativeTimeFormat,
  DashboardRelativeTimeParam,
  DashboardScopeDefinition,
  DashboardScreenDefinition,
  DashboardScreenPanel,
  DashboardStatGroupLayout,
  DashboardStatGroupLink,
  DashboardStatGroupNarrow,
  DashboardStatGroupPanel,
  DashboardStatPanel,
  DashboardStatTone,
  DashboardText,
  DashboardTextBlock,
  DashboardTextListItem,
  DashboardTextPanel,
  DashboardTextParam,
  DashboardTimeRangeDefinition,
  DashboardValueFormat,
  ScreenVisibility,
} from "./screen-dashboard.ts";
export {
  DASHBOARD_CHART_LAST_BUCKET_LABELS,
  DASHBOARD_CHART_THRESHOLD_TONES,
  DASHBOARD_CHART_TONES,
  DASHBOARD_MIN_REFRESH_SECONDS,
  DASHBOARD_STAT_TONES,
} from "./screen-dashboard.ts";
export type {
  EditChartSection,
  EditExtensionSection,
  EditFieldGroup,
  EditFieldPrefill,
  EditFieldSpec,
  EditFieldsSection,
  EditLayout,
  EditRelatedListSection,
  EditSectionSpec,
  EditStepListSection,
  EditWriteFormFooterSection,
  EditWriteFormInlineSection,
  EditWriteFormSection,
  EmbeddedListEditSpec,
  EntityEditAction,
  EntityEditActionPlacement,
  EntityEditScreenDefinition,
  EntityWriteExcludedFields,
  FieldAffix,
  FieldAiAssist,
  FieldAiAssistChip,
  FieldBadge,
  FieldFillAction,
  FieldTextRef,
  FieldValueChips,
  FormWidth,
  ListEmptyStateSpec,
  PageHelpSection,
  PageHelpSpec,
  PageHelpStatusSection,
  PageHelpTextSection,
  RelatedListEmptyStateSpec,
  RelatedListEmptyStateVariant,
  RelatedListRowTone,
  StepListItem,
} from "./screen-entity-edit.ts";
export { relatedListGroupHeaderLabel, relatedListGroupKey } from "./screen-entity-edit.ts";
export type {
  EntityListFacetConfig,
  EntityListFacetExtraOption,
  EntityListScreenDefinition,
  EntityListTrash,
  ListBadgeTone,
  ListColumnDisplay,
  ListColumnEdit,
  ListColumnHint,
  ListColumnSpec,
  ListNotice,
  ListPaginationMode,
  ListPhoneRow,
  ListRowAction,
  ListRowDecoration,
  ListSortDir,
  ListSortOption,
  ListSortSpec,
  RelatedListToolbarAction,
  RowAction,
  RowActionActive,
  RowActionClientAction,
  RowActionDisplay,
  RowActionDownload,
  RowActionDrawer,
  RowActionMode,
  RowActionNavigate,
  RowActionNavigateBase,
  RowActionWriteHandler,
  RowFieldExtractor,
  RowI18nRef,
  ScreenFilter,
  ScreenFilterOp,
  ToolbarAction,
  TypeToConfirm,
  TypeToConfirmValue,
} from "./screen-entity-list.ts";
export { LIST_BADGE_TONES } from "./screen-entity-list.ts";
export type {
  EntityListArrange,
  EntityListExpandableRow,
  ExpandableRowGrouping,
} from "./screen-expandable-row.ts";
export type {
  ScreenFallback,
  ScreenFallbackByReason,
  ScreenFallbackReason,
} from "./screen-fallback.ts";
export { fallbackTargetFor, fallbackTargets, SCREEN_FALLBACK_REASONS } from "./screen-fallback.ts";
export type { ListBulkAction } from "./screen-list-bulk.ts";
export {
  LIST_BULK_ACTION_KEYS,
  LIST_BULK_FORM_ACTION_KEYS,
  MAX_BULK_SELECTION,
} from "./screen-list-bulk.ts";
export type {
  ListColumnPin,
  ListDefaultsOptions,
  ListNarrowFacets,
  ListPayloadCapabilities,
  ListTableDensity,
  ListTableExportOptions,
  ListTableFrame,
  ListTableGrouping,
  ListTableOptions,
  ListTableSummaryRow,
  ListTableTotal,
  ListToolbarActionsPlacement,
} from "./screen-list-table.ts";
export {
  DEFAULT_EXPORT_MAX_ROWS,
  entityHasFilterableFields,
  entityListDeclaresFilters,
  entityListDeclaresSearch,
  LIST_COLUMN_MAX_WIDTH_PX,
  LIST_COLUMN_PINS,
  LIST_NARROW_FACETS,
  LIST_TABLE_DENSITIES,
  LIST_TABLE_DENSITY_KEYS,
  LIST_TABLE_EXPORT_KEYS,
  LIST_TABLE_FRAMES,
  LIST_TABLE_GROUPING_KEYS,
  LIST_TABLE_OPTION_KEYS,
  LIST_TABLE_SUMMARY_ROW_KEYS,
  LIST_TABLE_TOTAL_KEYS,
  LIST_TOOLBAR_ACTIONS_PLACEMENTS,
  listPayloadKeysSent,
  MAX_EXPORT_MAX_ROWS,
} from "./screen-list-table.ts";
export type {
  ListFacetSpec,
  MetricNavigate,
  MetricSpec,
  ProjectionDetailAction,
  ProjectionDetailInitialTab,
  ProjectionDetailScreenDefinition,
  ProjectionListScreenDefinition,
  RecordHeaderSpec,
  RecordHeaderSubtitlePart,
} from "./screen-projection.ts";
export type {
  RecordBannerSpec,
  RecordBreadcrumbItem,
  RecordBreadcrumbSpec,
  RecordNotice,
  RecordProgress,
  RecordProgressSpec,
  RecordProgressStep,
  RecordStep,
  RecordStepsSpec,
  RecordSummarySpec,
  RecordTextParams,
} from "./screen-record-guidance.ts";
export type {
  TimelineEntryKind,
  TimelineFilter,
  TimelineLane,
  TimelineScreenDefinition,
  TimelineView,
} from "./screen-timeline.ts";
export { TIMELINE_ENTRY_KINDS, TIMELINE_VIEWS } from "./screen-timeline.ts";
