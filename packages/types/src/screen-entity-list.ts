import type { ActionIntent } from "./action-intent.ts";
import type { FieldCondition } from "./fields.ts";
import type {
  ListSortDir,
  ListSortOption,
  ListSortSpec,
  NamedFilterFacetOptions,
  NamedListFilterRef,
} from "./named-list-filters.ts";
import type { IconKey } from "./nav-icon.ts";
import type { FieldRenderer, ScreenFillHeight, ScreenFrame, ScreenSlots } from "./screen.ts";
import type { ActionFormRedirect } from "./screen-action-form.ts";
import type { DashboardPanelVisibility } from "./screen-dashboard.ts";
import type { ListEmptyStateSpec, PageHelpSpec } from "./screen-entity-edit.ts";
import type { EntityListExpandableRow } from "./screen-expandable-row.ts";
import type { ListBulkAction } from "./screen-list-bulk.ts";
import type {
  ListColumnPin,
  ListNarrowFacets,
  ListTableOptions,
  ListToolbarActionsPlacement,
} from "./screen-list-table.ts";

// --- entityList ---

// `string` shorthand when the column only needs its field name; the object
// form carries renderer / display overrides. normalizeListColumn() below
// collapses both into the object form for downstream consumers.
export type ListColumnSpec =
  | string
  | {
      readonly field: string;
      readonly renderer?: FieldRenderer;
      /** Optional header, overriding the default
       *  `<feature>:entity:<entity>:field:<field>` i18n convention. Resolved
       *  through `translate` like any header — an i18n key, or a plain literal
       *  shown verbatim if it isn't a key. Also the way to declare a *virtual*
       *  column whose `field` is NOT an entity field — a presentational column
       *  drawn entirely by a `columnRenderer` component that reads the `row`
       *  (e.g. a tag-chips cell), not a stored value. Such a column needs a
       *  label; without one it is rejected at boot as an unknown field. `field`
       *  is then just a stable column key (pick any unique slug). */
      readonly label?: string;
      /** Marks a column on a query-backed list (projectionList, relatedList,
       *  dashboard list, expandableRow) as drawn by a renderer rather than read
       *  from a row field. Without it, a query that declares an `outputSchema`
       *  must return `field`; a `label` alone does not exempt the column, since
       *  nearly every column carries one. */
      readonly virtual?: boolean;
      /** Marks this column as a reference lookup instead of a plain value —
       *  for projectionList/relatedList columns, which have no
       *  `EntityDefinition` to carry a real `reference` field type. Same
       *  target convention as `parseRefTarget`: an entity name (same
       *  feature) or `feature:entity` (cross-feature). Ignored on
       *  `entityList` columns, where the field's own declared type always
       *  wins. */
      readonly refEntity?: string;
      /** Row field on the referenced entity shown as the label (default
       *  "id"). Only meaningful together with `refEntity`. */
      readonly refLabelField?: string;
      /** Marks this column as sortable via a clickable header — for
       *  relatedList columns, which have no `EntityDefinition` field to carry
       *  `sortable` on. Ignored on `entityList` columns, where the entity
       *  field's own `sortable` flag wins. */
      readonly sortable?: boolean;
      /** Value type of a projectionList or relatedList column, which has no `EntityDefinition`
       *  field to derive it from. Numeric types right-align the column and its
       *  header with tabular figures, like an entityList column of that field
       *  type. Ignored on entityList columns, where the field's own type wins. */
      readonly valueType?: "number" | "decimal" | "bigInt" | "money";
      /** An empty cell stays blank by default; a string (i18n key or literal) is shown muted in its place, e.g. "No vehicle". Not combinable with `hint`, whose empty sentence is `hint.emptyLabel`. */
      readonly emptyPlaceholder?: string | false;
      /** Leaves the column out of the compact card layout used below the
       *  `md` breakpoint (phone viewport). For columns that only make sense
       *  next to the others, like a sort key. */
      readonly hideOnNarrow?: boolean;
      /** Leaves the column out while every row is on screen and all show the same value. */
      readonly onlyWhenDiffering?: true;
      /** Leaves the column out of a table whose container is narrower than `md` (docked assistant panel); the viewport is not looked at,
       *  so the phone card still shows it. */
      readonly hideWhenDocked?: true;
      /** Counterpart of `hideOnNarrow`: the column shows only in the compact card layout and not in the table.
       *  Not combinable with `hideOnNarrow`, `hidden` or `pinned`. */
      readonly showOnNarrowOnly?: true;
      /** In the compact card, consecutive `narrowInline` columns stand side by side on one line (12px gap, no separator) instead of one line each. */
      readonly narrowInline?: true;
      /** One line with a trailing ellipsis in the table; the full text is the cell's `title`. */
      readonly ellipsis?: true;
      /** Free text: the cell wraps instead of ending in "…", and a line break (`\n`) in the value starts a new line (table and phone card). As the title of a native row it takes up to two lines. */
      readonly multiline?: true;
      /** Phone card: the column's line stands above the title (muted, e.g. "date, channel") instead of below it. Consecutive `narrowInline` columns share the line. */
      readonly cardAbove?: true;
      /** Phone card: the line starts with the column label ("Current value: …"), and the value moves below the label as a whole before it breaks inside. A number or money column on its own line instead puts the label left and the figure right-aligned; `narrowInline` and text columns keep "Label: value". The table shows the label in the header only. */
      readonly cardLabel?: true;
      /** The cell shows the value muted with a lock icon, for a value the viewer may not see (the value or the mask the query returns), like a concealed field in a record. The table draws it; the phone card does not. */
      readonly concealed?: true;
      /** Adds a copy button beside the cell value that puts its text on the clipboard (e.g. a reference number or IBAN). The table draws it; the phone card does not. */
      readonly copyable?: true;
      /** Cell text in medium weight and foreground colour, like the title column of a board. */
      readonly emphasis?: true;
      /** `"muted"` draws every cell of the column in the muted text colour (e.g. a free-text message beside primary columns). */
      readonly tone?: "muted";
      /** The phone card shows this column as its badge: right of the title, as an outlined neutral pill (a `display: "badge"` column keeps its own pill). Without one the first select column is the badge. */
      readonly cardBadge?: true;
      /** Phone card: this column is the card title, instead of the first column that is no hint. At most one per list; not with `hideOnNarrow`. */
      readonly cardTitle?: true;
      /** Marks the column that holds the time of the row (native shells draw it as the card's time). The column also stays among the card's meta lines. At most one per list; not with `hideOnNarrow`. Without it the first timestamp, date or relative-time column is used. */
      readonly cardTime?: true;
      /** Marks the column that names a person: iPhone rows draw its initials as a round monogram avatar (like Contacts). Without it a row draws no avatar. */
      readonly cardAvatar?: true;
      /** Marks the column whose value picks the row's symbol: the map gives a symbol key per value (e.g. `{ iOS: "iphone" }`). iPhone rows draw it grey left of the title, like the device list in Settings; where the symbol is drawn, the column's text stays out of the row's lines. A value the map does not know draws no symbol and reads as text, as in every other look. */
      readonly cardSymbol?: Readonly<Record<string, string>>;
      /** Timestamp or relativeTime column: a value older than this many days shows the date only, without the time. */
      readonly dateOnlyAfterDays?: number;
      /** Start state for the column picker: the column begins hidden and the
       *  user can show it. Only valid together with `table.columnPicker`. */
      readonly hidden?: boolean;
      /** Start pin for the column: it sticks to this edge while the table scrolls
       *  horizontally. Only valid together with `table.pinning`. */
      readonly pinned?: ListColumnPin;
      /** Start width in px. Needs `table.resizing`, except on a hint column, which sizes itself. */
      readonly width?: number;
      /** Smallest width in px the user can resize to. Needs `table.resizing`, except on a hint column. */
      readonly minWidth?: number;
      /** One of "bar" | "badge" | "datetime" | "button". "bar": field holds a 0..1 fraction,
       *  drawn as bar + percent (dashboard list panels only). "badge": field holds a label,
       *  drawn as a pill whose tone comes from `badgeToneField` (dashboard list panels and the
       *  RenderList tables of entityList and projectionList). "datetime": field holds an ISO
       *  string or epoch ms, shown in the user's locale and time zone (dashboard list panels
       *  only). "button": a column with a screen link (linkScreenField or refEntity) draws the
       *  link as a small outline button, in dashboard list panels only; a row button in an
       *  entityList or projectionList table is a rowAction with display "button" (boot-rejected
       *  on columns there). Other list renderers ignore `display`. */
      readonly display?: ListColumnDisplay;
      /** `"primary"` draws a `display: "button"` link as a filled primary button instead of the outline default (dashboard list panels only). Needs `display: "button"`. */
      readonly variant?: "primary";
      /** Row field naming the badge tone: a `ListBadgeTone` word or a `SelectOptionTone` word (`ok`, `bad`, `critical`, `accent`); only with `display: "badge"`. */
      readonly badgeToneField?: string;
      /** Row field holding a muted second line drawn under the badge pill; only with `display: "badge"`. */
      readonly badgeDetailField?: string;
      /** Row field holding a `NavIconKey`: the icon is drawn left of the cell value. Combinable with `hint`. */
      readonly iconField?: string;
      /** Row field naming the icon colour (a `ListBadgeTone`); needs `iconField`. */
      readonly iconToneField?: string;
      /** `false` draws the badge pill without its leading dot; only with `display: "badge"`. */
      readonly badgeDot?: false;
      /** `"sparkles"` marks an AI-prepared value: the dashboard list draws the badge as the soft blue AI pill with a sparkles icon, like an AI row action; only with `display: "badge"`. */
      readonly badgeIcon?: "sparkles";
      /** Row field holding a second label, drawn as a pill next to the cell's own value
       *  (e.g. a vehicle name with a "free" pill). Not combinable with `display` or `hint`. */
      readonly pillField?: string;
      /** Row field naming the tone of the `pillField` pill (a `ListBadgeTone`). Needs `pillField`. */
      readonly pillToneField?: string;
      /** Row field holding a screen QN (`<feature>:screen:<id>`): the cell links
       *  to that screen when the row sets it and the user may open it. For
       *  query-backed lists (projectionList, relatedList), whose rows can point
       *  at a different screen each. */
      readonly linkScreenField?: string;
      /** Row field holding a params object for the linkScreenField target: `entityId` opens that record, the other keys become search params (e.g. actionForm prefill). Only with linkScreenField. */
      readonly linkParamsField?: string;
      /** "To do" cell: the column's field holds a sentence, shown emphasized in the row tone; an empty value shows `emptyLabel`. Owns the cell rendering, so no `renderer`. */
      readonly hint?: ListColumnHint;
      /** relatedList only, select fields of the row entity: in rows where `when` holds (always, without it) the cell is a dropdown of the field's options (`edit.field` names another select field of the row entity, default the column's own) instead of the value; a change dispatches `handler` at once with `{ id: row.id, [edit.field ?? field]: value }`, then the list and the host record reload. `required` marks an empty cell as missing. */
      readonly edit?: ListColumnEdit;
    };

export type ListColumnEdit = {
  /** Write-handler QN dispatched with the row id and the chosen value. */
  readonly handler: string;
  /** Select field of the row entity the dropdown edits; default is the column's own field. Set, the cell shows that field's
   *  dropdown (options, labels, value, write payload) instead of the column's value. */
  readonly field?: string;
  /** Evaluated against the row; the cell edits only where it holds. */
  readonly when?: Exclude<FieldCondition, boolean>;
  readonly required?: true;
};

export type ListColumnHint = {
  /** Row field with a second, muted line (e.g. the due date as text). */
  readonly detailField?: string;
  /** "inline" puts the muted `detailField` text on the sentence's line behind the value instead of below it; the phone card always stacks it below. Default "below". */
  readonly detailPlacement?: "below" | "inline";
  /** Row field shown as the detail line below `sm` instead of `detailField` (a shorter line, e.g. "5 days · Anna Schneider"). Needs `detailField`. */
  readonly narrowDetailField?: string;
  /** Row field shown as the sentence on the phone card instead of the column's own value (a shorter sentence); the table keeps the column value. An empty value falls back to it. */
  readonly narrowField?: string;
  /** Row field holding a SelectOptionTone; defaults to the screen's `rowToneField`. Tone `neutral` draws the sentence muted and not bold, like `emptyLabel`, and no stripe on the phone card. */
  readonly toneField?: string;
  /** Row field with a longer reason, shown behind a "Why?" toggle in the cell. */
  readonly reasonField?: string;
  /** Row field (boolean): while true, the `reasonField` text stands open as a box under the row, over the full row width, in the table view (entity/projection lists from `md` up, dashboard lists from `sm` up); the (i) stays and closes it. Cards and narrower views keep the plain toggle. Needs `reasonField`. */
  readonly reasonOpenField?: string;
  /** Row field with a bold lead-in of the reason paragraph ("Rule 10 · Case open."); without it the reason has none. Needs `reasonField`. */
  readonly reasonTitleField?: string;
  /** i18n key for an empty sentence; default `kumiko.list.hint.empty`. */
  readonly emptyLabel?: string;
  /** The sentence keeps the normal text color (still bold); the tone stays on the row stripe, a badge and the detail line. */
  readonly plainSentence?: true;
};

/** Computed fields for the loaded rows: `query` calls with `{ ...params, ids }`, answering `{ rows: [{ id, ...fields }] }`. Fields are merged into the rows and win over same-named row fields. The ids go out in batches of the first page size (later pages send only the newly loaded ids; a reload re-asks all loaded rows batch by batch), so `ids.max` must cover at least the page size; a failing call shows plain rows. */
export type ListRowDecoration = {
  readonly query: string;
  readonly params?: Readonly<Record<string, unknown>>;
};

export type ListColumnDisplay = "bar" | "badge" | "datetime" | "button" | "due";
/** `info` is blue and `violet` is violet; both come from the theme's status tokens. */
export const LIST_BADGE_TONES = [
  "positive",
  "warn",
  "negative",
  "neutral",
  "info",
  "violet",
] as const;
export type ListBadgeTone = (typeof LIST_BADGE_TONES)[number];

// Pagination modes for entityList:
//   - "pages":     classic pager (← 1 2 ... N →) — bookmarkable via ?page=N
//                  in the URL. The server returns `total` so the pager can
//                  render "Page X of Y". Default for CRUD/admin lists.
//   - "infinite":  IntersectionObserver at the bottom — when it becomes
//                  visible it loads the next page cursor-based and appends
//                  to `rows`. No page state in the URL (scroll position is
//                  browser-owned).
//   - false:       pagination off — `executor.list()` loads everything that
//                  fits the tenant view. Sensible for small lookup/master
//                  data (≤ ~200 rows).
export type ListPaginationMode = "pages" | "infinite" | false;

// Sort state on the wire — the field name must match the entity definition
// AND be marked sortable: true. Otherwise the validator rejects at boot.
export type { ListSortDir, ListSortOption, ListSortSpec };

// Screen-level filter — the author declares a fixed filter per list screen
// that is applied to every query. Use case: three buckets of the same entity
// ("Upcoming Maintenance" / "Active Maintenance" / "Past Maintenance")
// without three custom pages — the per-screen filter tells them apart.
//
// Operators (Drizzle-consistent):
//   eq/ne     → field = value | field != value
//   lt/gt     → field < value | field > value (numeric / temporal)
//   lte/gte   → field <= value | field >= value (numeric / temporal)
//   in        → field IN (...values), value must be a readonly array
//
// The field must exist in the entity AND have `filterable: true` (the boot
// validator pins both). `lt`/`gt`/`lte`/`gte` only on comparable field types
// (number/money/date/timestamp/locatedTimestamp); on
// text/boolean/select/multiSelect the validator rejects it.
//
// Security model: the filter is UX bucketing, NOT an access boundary. The
// server applies the filter from the payload — the client can omit it or
// replace it with another one. The boundaries remain the access rule +
// tenant scope; fields with a security bias (encrypted, restricted) must be
// protected there, not via the screen filter.
export type ScreenFilterOp = "eq" | "ne" | "lt" | "gt" | "lte" | "gte" | "in";
export type ScreenFilter = {
  readonly field: string;
  readonly op: ScreenFilterOp;
  readonly value: unknown;
};

/** Declarative row-field extractor — JSON-safe (no function prop, survives
 *  GET /api/schema / buildAppSchema).
 *
 *  `pick`: extracts fields 1:1. `{ pick: ["id", "version"] }` → `{ id: row.id, version: row.version }`
 *  `map`:  renames fields.      `{ map: { incidentId: "id" } }` → `{ incidentId: row.id }`
 *
 *  Limitation: computed/templated values can't be expressed this way —
 *  that logic belongs server-side in the write handler. */
export type RowFieldExtractor =
  { readonly pick: readonly string[] } | { readonly map: Readonly<Record<string, string>> };

/** How a row action renders inline in the row-action column. `"button"` is a
 *  bordered button (its colour follows the action's `style`), `"link"` a text
 *  link, `"icon"` an icon-only button (needs a resolved icon, falls back to
 *  `"link"` without one). `"responsive"` is a `"button"` with icon and label
 *  from tablet width up and an icon-only button below it, the label staying the
 *  accessible name (needs a resolved icon, falls back to `"button"` without
 *  one). `"text"` is a closed state without an action: muted text, not
 *  clickable (the row click still applies). Unset: the renderer decides (primary action as link, the rest in the
 *  kebab menu). */
export type RowActionDisplay = "button" | "link" | "icon" | "responsive" | "text";

/** Row-action column layout. `"adaptive"` (default): primary action as link,
 *  the rest in a kebab menu — except actions with an explicit `display`, which
 *  stay inline. `"inline"`: every action inline, no kebab. `"menu"`: every
 *  action in the kebab menu at the row end, none inline, the row opener
 *  (`rowClick: true`) included as an entry, so every row has a kebab; phone
 *  cards draw no kebab when the row opens, a card without a row target keeps it. */
export type RowActionMode = "adaptive" | "inline" | "menu";

/** The parts every action shares, whatever it does and wherever it sits. */
export type ActionFace = {
  /** Stable id, kebab-case, unique within the action set. */
  readonly id: string;
  /** Overrides the id-derived default icon (see ACTION_ICON_BY_ID; a download falls back to `download`). */
  readonly icon?: IconKey;
  /** Kind of the action for native shells; the web ignores it. Without it `resolveActionIntent` derives it from `style` and the id. */
  readonly intent?: ActionIntent;
};

/** An action bound to a record: a clicked row, or the shown record for header, section and banner actions. */
type RecordAction = ActionFace & {
  /** Display text (i18n key). A `RowI18nRef` fills placeholders from the record; only valid on record and banner actions, a list-row action is rejected at boot. */
  readonly label: string | RowI18nRef;
  readonly visible?: FieldCondition;
  /** Shown but not clickable while the condition holds. */
  readonly disabled?: FieldCondition;
  /** i18n key of the sentence that says why the action is disabled; shown as tooltip and hint. Needs `disabled`. */
  readonly disabledReason?: string | RowI18nRef;
  /** projectionDetail header action only: shown while one of these tab (section) ids is active. Needs `layout.mode: "tabs"`; default every tab. */
  readonly showOnTabs?: readonly string[];
  /** Inline render form in the row-action column, see `RowActionDisplay`. */
  readonly display?: RowActionDisplay;
};

/** An action above a list. A toolbar has no record, so its gates are query-based. */
type ListHeaderAction = ActionFace & {
  readonly label: string;
  /** Shown only while the query's `field` equals `eq` (live, empty payload). Hidden while the query loads and when it fails. */
  readonly visibleWhen?: DashboardPanelVisibility;
  /** Shown but not clickable. `true` locks it for good; a query gate locks it while the query's `field` equals `eq`
   *  (live, empty payload) and, fail-closed, while the query loads or fails. */
  readonly disabled?: true | DashboardPanelVisibility;
  /** i18n key of the sentence that says why the action is disabled; shown as tooltip. Needs `disabled`. */
  readonly disabledReason?: string;
};

type ActionStyle = {
  /** "danger" forces a confirm dialog on an action that acts at once (writeHandler, clientAction). On navigate and
   *  drawer it is colour only: the target form is the confirmation. */
  readonly style?: "primary" | "secondary" | "danger";
};
/** A download destroys nothing, so there is no danger form. */
type SafeActionStyle = { readonly style?: "primary" | "secondary" };

type ActionConfirm<TText, TTyped> = {
  /** i18n key of the confirm dialog text; the action then asks before it runs. */
  readonly confirm?: TText;
  /** The confirm dialog also asks to type a value; confirming stays locked until the input matches exactly. Needs `confirm`. */
  readonly typeToConfirm?: TTyped;
  /** i18n key of the confirm button; default `label`. */
  readonly confirmLabel?: string;
  /** i18n key of the dialog heading; default `label`. Needs `confirm` or `style: "danger"`. The bulk confirm built from
   *  a row action has no row and falls back to `label` for a `RowI18nRef`. */
  readonly confirmTitle?: TText;
};

/** An action that opens a record; only these may claim the row click, a click must not trigger an unconfirmed write. */
type RowClickTarget = {
  /** A click on the whole row triggers this action. At most one per list (boot-validated); rejected on projectionDetail header actions. */
  readonly rowClick?: boolean;
  /** `false` keeps this action out of the row menu and action column in every row action mode, so a `rowClick` action does not leave a "..." column behind; the row click still runs it. Ignored on lists with editable cells, where the menu is the only keyboard path to the action. `true` on the `rowClick` action keeps it in the row menu although the row click runs it too (dropped there by default). */
  readonly inMenu?: boolean;
};

type Pressable = {
  /** Pressed look for an inline button while the row matches; keeps its full colour when also disabled. */
  readonly active?: RowActionActive;
};

type DrawerTarget = {
  readonly kind: "drawer";
  /** Short, unqualified id of an `actionForm` screen in the same feature; a record action may also name a
   *  `projectionDetail`, which opens the clicked row's record (its `id` is the record id, `params` is not needed). Boot-validated. */
  readonly screen: string;
  /** Drawer heading (i18n key) instead of `label`. `{name}` placeholders resolve from the prefill (`params`) and `headingFields`. */
  readonly title?: string;
  /** Line under the heading (i18n key or a bare `{name}` template), resolved like `title`. */
  readonly subtitle?: string;
  /** Record fields that only feed `{name}` placeholders; never prefilled into the form or sent. A prefill param of the
   *  same name wins, a missing value renders as an empty string. A toolbar has a record only in a relatedList (the parent). */
  readonly headingFields?: readonly string[];
  /** `"wide"` opens a broad panel (up to 1280px) instead of the standard width; `"popup"` fills the viewport minus a
   *  24px margin; both stay a full-screen drawer on narrow viewports. `"dialog"` shows the content in a centered
   *  dialog, from the bottom edge on narrow viewports; native always uses its sheet. */
  readonly width?: "wide" | "popup" | "dialog";
};

type DownloadSource = {
  readonly kind: "download";
  /** Qualified name of a query that returns `{ fileName: string; url: string }`; the browser downloads the url (http(s)
   *  or a same-origin path). Not shown on platforms without a browser download (native). A toolbar sends the list's
   *  current filter input, in a relatedList also the parent pin. */
  readonly query: string;
};

type RecordPayload = {
  /** Picked from the record. Default `{ id: record.id }`; on a list-row download `{ ids: [row.id] }`. */
  readonly payload?: RowFieldExtractor;
};

type RecordPrefill = {
  /** Values picked from the record that prefill the target form (URL search params on navigate). An entityEdit update ignores them. */
  readonly params?: RowFieldExtractor;
};

/** An action on a record. `kind` says what it does:
 *  - "writeHandler" (default): runs a server handler with a payload picked from the record, e.g. "Cancel", "Resolve".
 *  - "navigate": opens another screen, e.g. "Edit", "View audit log".
 *  - "drawer": opens a form or record in a drawer without leaving the screen.
 *  - "clientAction": runs a handler the client app registered, for browser-side work. */
export type RowAction = (
  | RowActionWriteHandler
  | RowActionNavigate
  | RowActionDrawer
  | RowActionClientAction
) & {
  /** projectionDetail `footerActions` only: "start" sets the button apart on the left of the footer. */
  readonly align?: "start";
};

/** A row action of a projectionList or relatedList: any `RowAction`, or a `download` that fetches the row's file. */
export type ListRowAction = RowAction | RowActionDownload;

/** Value the user has to type to unlock a confirm dialog: a fixed `value`, or the `field` of the row (for header actions of a record: of the record). */
export type TypeToConfirm = { readonly field: string } | { readonly value: string };

/** Toolbar and bulk actions have no row, so only a fixed value can be typed. */
export type TypeToConfirmValue = { readonly value: string };

/** An i18n key whose `{name}` placeholders are filled per row: `params` maps a placeholder name to a field of the row
 *  (of the shown record for header and section actions). A missing field leaves the placeholder empty. */
export type RowI18nRef = {
  readonly key: string;
  readonly params: Readonly<Record<string, string>>;
};

/** Draws an inline row-action button as pressed (`aria-pressed`) while the row matches `when`.
 *  `style: "danger"` fills it with the destructive colour, otherwise it gets an accent tint. */
export type RowActionActive = {
  readonly when: Exclude<FieldCondition, boolean>;
  readonly style?: "danger";
};

export type RowActionWriteHandler = RecordAction &
  ActionStyle &
  Pressable &
  RecordPayload &
  ActionConfirm<string | RowI18nRef, TypeToConfirm> & {
    readonly kind?: "writeHandler";
    /** Qualified name of the server handler, e.g. "publicstatus:write:maintenance:start". */
    readonly handler: string;
    /** i18n key of the toast shown after success; default no toast. A `RowI18nRef` fills placeholders from the row. */
    readonly successMessage?: string | RowI18nRef;
    /** Where to go after the write instead of staying on the shown record, same forms as entityEdit `redirect`; a valid
     *  `returnTo` wins under the same rule. Record actions only. Without it, an action deleting the shown record
     *  (`<feature>:write:<entity>:delete` with that record's id) leaves to `returnTo`/the list; any other refetches. */
    readonly redirect?: string | ActionFormRedirect;
  };

/** Runs a handler the client app registered (ClientFeatureDefinition.clientActions), for browser-side work. */
export type RowActionClientAction = RecordAction &
  ActionStyle &
  RecordPayload &
  ActionConfirm<string | RowI18nRef, TypeToConfirm> & {
    readonly kind: "clientAction";
    /** Registered client handler name, `<feature>:<kebab>`; an unregistered name shows an error toast. */
    readonly action: string;
    /** i18n key of the toast shown after `{ ok: true }` (default `kumiko.clientAction.success`); `false` shows none. */
    readonly successMessage?: string | false;
  };

/** Opens a form or record in a drawer without leaving the screen. */
export type RowActionDrawer = RecordAction &
  ActionStyle &
  Pressable &
  RowClickTarget &
  RecordPrefill &
  DrawerTarget & {
    /** The drawer header shows a back arrow instead of the close cross; it returns to the drawer underneath. */
    readonly back?: true;
  };

/** Fetches a file for one record. */
export type RowActionDownload = RecordAction & SafeActionStyle & RecordPayload & DownloadSource;

export type RowActionNavigateBase = Omit<RecordAction, "icon"> &
  ActionStyle &
  RowClickTarget &
  RecordPrefill & {
    readonly kind: "navigate";
    /** Like every action icon; `false` draws none, not even the id-derived default. */
    readonly icon?: IconKey | false;
    /** Field whose value becomes the entityId in the URL path (`/<workspace>/<screen>/<entityId>`); entityEdit reads the id only from the path. Default "id"
     *  only on an entityList, for an entityEdit of the same entity or when `entity` is set; every other list names the field. */
    readonly entityId?: string;
    /** Opens the target list screen with one facet already selected (visible and removable there):
     *  `field` is a facet or `param` facet of the target screen; the value is fixed (`value`) or read from the row (`valueField`).
     *  A field the target does not declare is ignored. The target may be of another feature: use its qualified id `<feature>:screen:<id>`. */
    readonly filter?: {
      readonly field: string;
      /** Chip text as plain text (not translated), or a row field (`labelField`); without either the chip shows the value. */
      readonly label?: string;
      readonly labelField?: string;
    } & (
      | {
          /** Fixed value. */
          readonly value: string;
          readonly valueField?: never;
        }
      | {
          /** Row field holding the value; an empty row value sets no filter. */
          readonly valueField: string;
          readonly value?: never;
        }
    );
    /** Section id of the tab to activate on the target projectionDetail
     *  (layout.mode "tabs"); merged into the navigate search params next to
     *  returnTo. Boot validator checks the id exists on the target. */
    readonly tab?: string;
    /** The target screen may belong to a feature that is not mounted: boot does not reject a missing `screen`
     *  target, and the action is dropped from the schema the client gets. Without it a missing target fails boot. */
    readonly optional?: boolean;
  };

/** Exactly one of `screen` / `entity` — mutual exclusivity is type-enforced
 *  (boot validator still rejects both/neither for untyped schemas). */
export type RowActionNavigate = RowActionNavigateBase &
  (
    | {
        /** Screen id (short, unqualified). The boot validator checks that it
         *  exists in the same feature. */
        readonly screen: string;
        readonly entity?: never;
      }
    | {
        /** Entity name instead of screen id — resolves at boot time to
         *  the screen that declares `detailFor: "<entity>"` (see ObjectTarget/
         *  resolveTarget in @cosmicdrift/kumiko-renderer's nav.tsx). */
        readonly entity: string;
        readonly screen?: never;
      }
  );

/** A button in a list header. Without a record it carries a static payload and query-based gates. */
export type ToolbarAction = ListHeaderAction &
  (
    | (ActionStyle & {
        readonly kind: "navigate";
        /** Screen id (short, unqualified) to navigate to. */
        readonly screen: string;
        /** Section id of the tab to activate on the target projectionDetail (layout.mode "tabs"); boot-validated. */
        readonly tab?: string;
      })
    | (ActionStyle &
        ActionConfirm<string, TypeToConfirmValue> & {
          readonly kind: "writeHandler";
          readonly handler: string;
          /** Static payload without row context. Default `{}`. */
          readonly payload?: Record<string, unknown>;
        })
    | (ActionStyle & DrawerTarget)
    | (SafeActionStyle & {
        readonly kind: "exportCsv";
        /** Qualified name of a query. It receives the list's current filter input (facets, search, date range) without
         *  paging and sorting and returns `{ fileName: string; csv: string }`. entityList and projectionList toolbars
         *  only; elsewhere, and on platforms without a file download (native), the action is not shown. */
        readonly query: string;
      })
    | (SafeActionStyle & DownloadSource)
  );

/** A relatedList toolbar sits inside a record, so it can also read that parent record. `params` replace the implicit
 *  `{ [parentParam]: parentId }` prefill on navigate and win over the static `payload` on writeHandler; without a
 *  parent record a writeHandler or drawer with `params` stays hidden. exportCsv is only here so a plain ToolbarAction stays assignable. */
export type RelatedListToolbarAction = ToolbarAction & {
  /** Conditional visibility, evaluated against the relatedList's parent record. */
  readonly visible?: FieldCondition;
} & (
    | ({ readonly kind: "navigate" | "writeHandler" | "drawer" } & RecordPrefill)
    | { readonly kind: "exportCsv" | "download"; readonly params?: undefined }
  );

/** An extra choice on a facet next to the field's own options: a named
 *  bundle of values ("Running" = several statuses) or "no filter" (`values:
 *  []`, e.g. "All"). Chips only. */
export type EntityListFacetExtraOption = {
  readonly id: string;
  /** i18n key. */
  readonly label: string;
  /** Option values this choice selects; `[]` selects nothing, i.e. no filter. */
  readonly values: readonly string[];
  /** Where the chip sits relative to the field's own options. Default "start". */
  readonly position?: "start" | "end";
  /** Draws a divider line below this choice in the select dropdown (e.g. after a "needs action" bundle). */
  readonly separatorAfter?: boolean;
};

export type EntityListFacetConfig = {
  /** `"select"` (default): dropdown with checkboxes. `"chips"`: one toggle
   *  chip per option, single choice. `"range"`: "from" and "to" inputs on a
   *  number, decimal, money or bigInt field, sent as `gte`/`lte`. */
  readonly display?: "select" | "chips" | "range";
  /** Chips show how many rows each option matches (other facets and the
   *  search apply). Counts come from one grouped list query per facet
   *  (`aggregate.groupBy`); needs a select, boolean or single reference field
   *  that is not encrypted, personal or secret. */
  readonly showCounts?: boolean;
  /** Chips with zero matching rows are not shown. Needs counts; implies
   *  `showCounts`'s requests even when the number itself is not shown. */
  readonly hideEmpty?: boolean;
  readonly extraOptions?: readonly EntityListFacetExtraOption[];
  /** "behind-filter": the facet opens behind the filter icon next to the search field instead of standing as a pill. Only below `sm`; otherwise it stays a pill. The remaining facets follow the usual phone rules and share the toggle panel. */
  readonly narrowPlacement?: "behind-filter";
};

export type EntityListTrash = Readonly<Record<string, never>>;

/** A full-width note above a list's table, e.g. to explain what the list shows. `text` and `link.label` are i18n keys. */
export type ListNotice = {
  readonly text: string;
  /** Default "info". */
  readonly tone?: "info" | "warn";
  /** Opens a screen; `params` named like a filter of a target list screen open it with that filter set. */
  readonly link?: {
    readonly label: string;
    readonly screen: string;
    readonly params?: Readonly<Record<string, string>>;
  };
};

export type ListPhoneRow = {
  /** Row field whose text, when present, replaces the whole subtitle, or the status word of a row in a detail page's card. */
  readonly summaryField?: string;
  /** Row field whose text stands under the detail page's title in the status tone, in place of the status column. */
  readonly pageStatusField?: string;
  /** Columns the detail page leaves out. */
  readonly hidesOnPage?: readonly string[];
  /** Row field with the number of sub-rows; a row with none offers nothing to open. */
  readonly countField?: string;
  /** Row field whose text stands muted beside the title, e.g. "3 parts". */
  readonly countLabelField?: string;
  /** A card atop the detail page, drawn when `entityIdField` has a value; opens `screen` with it. */
  readonly link?: {
    readonly titleField: string;
    readonly detailField?: string;
    readonly screen: string;
    readonly entityIdField: string;
    readonly icon?: IconKey;
  };
};

export type EntityListScreenDefinition = ScreenFrame &
  ScreenFillHeight & {
    readonly type: "entityList";
    /** Parent screen of a list that has no menu entry of its own, e.g. a settings page. */
    readonly listScreenId?: string;
    /** Full-width note above the table. */
    readonly notice?: ListNotice;
    readonly entity: string;
    /** Short screen id (same feature) the create button opens instead of the entity's default edit screen. */
    readonly createScreen?: string;
    /** Set by the role projection when `createScreen` is not reachable for the role: the renderer then shows no create button instead of falling back to the entity's edit screen. Not for app authors. */
    readonly createUnavailable?: boolean;
    /** `false` hides this list's "+ New" button (and the empty-state create CTA) while the entity's edit screen keeps its create branch for other entry points, e.g. a prefilled action. Default `true`. */
    readonly allowCreate?: boolean;
    /** `false` suppresses the auto-generated "Edit" row action; declared `rowActions` are unaffected. Default `true`. */
    readonly allowEdit?: boolean;
    readonly columns: readonly ListColumnSpec[];
    /** Row field holding a SelectOptionTone; the row is toned like relatedList `rowTone`, other values leave it untoned. */
    readonly rowToneField?: string;
    /** Row field (boolean): a row with a true value is drawn entirely in the muted text colour. */
    readonly mutedRowField?: string;
    /** Adds a "Trash" toggle to the filter row: it lists only the soft-deleted rows, each with a restore action. The entity needs `softDelete` and a restore handler. `trash: {}` is the opt-in. The view shows "permanently deleted after N days" with the tenant's soft-delete period (`soft-delete:config:grace-days`, default 30), which the framework's cleanup job enforces; rows held longer by a `blockDelete` retention show no period. */
    readonly trash?: EntityListTrash;
    /** Computed row fields from an app query, readable by `rowToneField`, column `hint`, `linkScreenField`/`linkParamsField` and rowAction `visible`/`params`/`payload`; a column may name a decoration field. */
    readonly rowDecoration?: ListRowDecoration;
    /** Per-row actions, rendered as an actions column on the right.
     *  Adaptive (default, see `rowActionMode`): the primary action as a link,
     *  the rest in the kebab menu; actions with an explicit `display` stay
     *  inline. Array order is UI order. */
    readonly rowActions?: readonly ListRowAction[];
    /** Layout of the row-action column — see `RowActionMode`. */
    readonly rowActionMode?: RowActionMode;
    /** Bulk actions over checkbox-selected rows, each pointing at a writeHandler row action. Adds a checkbox column and a selection bar; without it the list has no checkboxes. */
    readonly bulkActions?: readonly ListBulkAction[];
    /** Toolbar actions (list header). "Open Incident", "Schedule Maintenance"
     *  etc. — next to "+ New" if present. Array order = UI order,
     *  primary-style links. */
    readonly toolbarActions?: readonly ToolbarAction[];
    /** Expandable area under each row: a relatedList of the row's record
     *  (parentId = the row's `id`). Rows get a toggle button; several rows can
     *  be open at once. Its own row actions run against the sub-list rows, and
     *  a successful write also reloads this list. */
    readonly expandableRow?: EntityListExpandableRow;
    /** How a row and its detail page read on a phone; other renderers ignore it. */
    readonly phoneRow?: ListPhoneRow;
    /** Server-side filter, fixed on the screen — three buckets of the same
     *  entity without custom pages (e.g. "Upcoming" / "Active" / "Past"
     *  Maintenance). The user-side q search runs ON the filtered set on top.
     *  The boot validator pins that the field exists in the entity. */
    readonly filter?: ScreenFilter;
    // Pagination mode (default "pages"). Determines the UI (pager vs scroll
    // sentinel) and whether the server has to return `total`.
    readonly pagination?: ListPaginationMode;
    // Page size. Default 50 — a good compromise between "lots visible" and
    // "DB responds quickly". Apps with expensive reads (joins, computed
    // fields) go lower; power-user lists (e.g. internal analytics) go
    // higher.
    readonly pageSize?: number;
    /** Opt-in table behaviour: remembered state, reset, column picker, density. */
    readonly table?: ListTableOptions;
    // Default sort on first mount. If the URL param `?sort=…` is set, that
    // wins; otherwise RenderList uses this default. `field` must be
    // sortable: true in the entity — the boot validator pins that.
    readonly defaultSort?: ListSortSpec;
    /** Choices of the "Sorted by" select in the toolbar (and the narrow-width sort control) instead of one entry per column; every field must be sortable. */
    readonly sortOptions?: readonly ListSortOption[];
    /** Initial facet selection, per filterable field: option values (string
     *  facets) or a boolean. Applies only while the URL carries no value for
     *  that field, so a link or the user's own choice wins; picking "no filter"
     *  (an `extraOptions` entry with `values: []`, or clearing the facet) is
     *  remembered in the URL and is not overridden again. */
    readonly defaultFilters?: Readonly<Record<string, readonly string[] | boolean>>;
    /** Per-facet display options for the entity's `filterable` fields, keyed by
     *  field name. `false` hides the facet's control (its filter stays usable
     *  through `defaultFilters` and the URL). Fields without an entry keep the
     *  default dropdown. */
    readonly facets?: Readonly<Record<string, EntityListFacetConfig | false>>;
    /** Named work-queue rules offered on this list: ids declared in `EntityDefinition.namedFilters`,
     *  `label` an i18n key. Selected through the `<screenId>.filter` URL key; a dashboard stat's
     *  `navigate.namedFilter` links here. While one is active `defaultFilters` are not applied. */
    readonly namedFilters?: readonly NamedListFilterRef[];
    /** Presentation of `namedFilters` in the toolbar; needs `namedFilters`. */
    readonly namedFilterFacet?: NamedFilterFacetOptions;
    /** Id from `namedFilters` that is active while the URL names none, so the list opens filtered and its chip shows as selected. The user switches to another chip; the default itself cannot be switched off. While it applies, `defaultFilters` are not applied. */
    readonly defaultNamedFilter?: string;
    /** Replaces the default empty-list title/hint; the create button stays when the list can create. */
    readonly emptyState?: ListEmptyStateSpec;
    /** i18n key for the primary create button label (default `kumiko.actions.create`). */
    readonly createLabel?: string;
    /** Icon of the create button, default "plus". */
    readonly createIcon?: IconKey;
    /** `CapSpec.id` of a `cap-overview` cap this list's create counts against. While its usage has reached its limit, the create button is disabled and says "Limit reached" instead of opening a form that only fails on save; the start page's create menu disables the entry the same way. Fits only a cap without tolerance (a hard slot count or a hard own count): with `burstable`, `storage` or `egress` the server still accepts writes over the limit. A cap with `showLimit: false` never locks: `caps:usage` sends no limit for it. Without `usageVisibleTo` on `createCapOverviewFeature` only admin roles may read the usage, so the button stays enabled for other members. Without `cap-overview`, or while the usage is unknown, the button stays enabled and the server still rejects. */
    readonly createCap?: string;
    /** Emphasis of the create button next to the list header, default "primary". "secondary" lets another header action (a toolbar action with `style: "primary"`) be the main button while create stays reachable. */
    readonly createVariant?: "primary" | "secondary";
    /** From `sm` up, a "Sorted by" select in the filter row (same options as the narrow sort control); column headers stay sortable. */
    readonly toolbarSort?: true;
    /** "pills": below `sm` the select facets render as rounded pill triggers with a stronger border; from `sm` up unchanged. */
    readonly narrowFacets?: ListNarrowFacets;
    /** "toolbar": from `md` up the `toolbarActions` end the filter row, after the "Sorted by" select, instead of standing in the page header. Below `md` they stay in the header. Default "header": only `style: "primary"` actions without confirm stand in the page header. Set "header" explicitly and every action without confirm stands there, with its own style. Needs `toolbarActions`. */
    readonly toolbarActionsPlacement?: ListToolbarActionsPlacement;
    /** General help of the page: a button labelled "Explanations" (icon only below `sm`) in the shell header opens a drawer with the sections. */
    readonly pageHelp?: PageHelpSpec;
    /** i18n key of the plural noun for the list size in the phone sort line (`{count}` pluralised). Default `<feature>:entity:<entity>:noun`. */
    readonly itemNounKey?: string;
    /** i18n key for the search field placeholder (default `kumiko.list.search-placeholder`). */
    readonly searchPlaceholder?: string;
    // Search toolbar in the UI on/off. Server search ALWAYS goes through the
    // SearchAdapter (Meilisearch) — no DB-ILIKE drift. Default true if the
    // entity has searchable fields, otherwise false.
    readonly searchable?: boolean;
    readonly slots?: ScreenSlots;
  };
