import type {
  EntityDefinition,
  EntityListScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import type { ReactNode } from "react";
import type { DataTableParamFilter } from "../data-table-facet-types.ts";
import type { ListRowViewModel, Translate } from "../headless/index.ts";
import type { ListSort } from "../hooks/use-list-url-state.ts";
import type {
  DataTableDateRangeFacet,
  DataTableFacet,
  DataTableProps,
  DataTableRowAction,
  DataTableRowActionMode,
  DataTableTableBlockProps,
} from "../primitives.tsx";
import type { ListEmptyStateContent, NamedFilterEmptyContent } from "./list-empty-state.tsx";
import type { ToolbarActionButton } from "./render-list-toolbar-action.tsx";

export type RenderListProps = {
  readonly screen: EntityListScreenDefinition;
  readonly entity: Pick<EntityDefinition, "fields" | "derivedFields">;
  readonly rows: readonly Readonly<Record<string, unknown>>[];
  readonly featureName: string;
  readonly translate?: Translate;
  readonly onRowClick?: (row: ListRowViewModel) => void;
  /** Overrides the default empty box. When set, the automatic CTA via
   *  `onCreate` is ignored; the caller's content takes precedence. */
  readonly emptyState?: ReactNode;
  /** Adds a "+ New" button to the toolbar and uses it as the CTA in the
   *  default empty box. The caller provides the action (for example,
   *  navigation to the edit screen). */
  readonly onCreate?: () => void;
  /** Disables the create button (toolbar, header, floating button, empty state) and says why; `onCreate` stays set so the button is still shown. */
  readonly createDisabledReason?: string;
  /** A list that can hold back changes: the button at the start of the toolbar's right group shows while `count` is above 0 and names what a reload adds and drops, and the list stays as it is until `show` runs. */
  readonly newData?: {
    readonly added: number;
    readonly removed: number;
    readonly count: number;
    /** Shown rows whose own change makes a reload drop them; they stand muted until then. A row merely pushed to the next page is not included. */
    readonly removedIds: ReadonlySet<string>;
    readonly show: () => void;
  };
  /** Notices that lead the scrolling list, below the page title, instead of standing above it (a native list that is the whole screen). */
  readonly notices?: ReactNode;
  /** Label for the + New button. Defaults to the i18n bundle key
   *  (`kumiko.actions.create`). The caller can override it. */
  readonly createLabel?: string;
  /** Enables a search input in the toolbar. Filtering is server-side via
   *  the caller's onSearchChange; RenderList does not filter locally. */
  readonly searchable?: boolean;
  /** Placeholder for the search input. Defaults to the i18n bundle key
   *  (`kumiko.list.search-placeholder`). */
  readonly searchPlaceholder?: string;
  /** Hint at the left of the toolbar (already translated). */
  readonly description?: string;
  /** Muted note under the table (already translated). */
  readonly footnote?: string;
  /** Author-declared replacement for the default empty box (already translated). */
  readonly emptyContent?: ListEmptyStateContent;
  /** Search or filters changed the result; the empty box then says "no matches". */
  readonly narrowed?: boolean;
  /** Empty sentence of the active named filter (already translated) with its reset; shown instead of "no matches" when no search term is set. */
  readonly namedFilterEmpty?: NamedFilterEmptyContent;
  /** Nothing was narrowed by the user, but a default filter is still on; the empty box then offers "show all" instead of "create the first one". */
  readonly defaultFilterActive?: boolean;
  /** Plural-forms key for the footer count noun; default is the entity's `:noun` convention key. */
  readonly itemNounKey?: string;
  /** Records behind the rows including those inside expandable rows; they count towards offering the search field. */
  readonly totalWithNested?: number | undefined;
  /** Current search term (from URL state / the parent). RenderList buffers
   *  typing locally with a 300ms debounce before calling onSearchChange;
   *  otherwise every keystroke would trigger a server round trip. */
  readonly searchValue?: string;
  /** Called when the debounced search term changes. The caller uses it to
   *  set URL state (?<id>.q=…) and trigger a refetch. */
  readonly onSearchChange?: (next: string) => void;
  /** Current sorting, or null for the server's default order. */
  readonly sort?: ListSort | null;
  /** Called with the next sort state after a header click. */
  readonly onSortChange?: (next: ListSort | null) => void;
  /** Labelled sort choices (labels already translated) for the "Sorted by" select. */
  readonly sortOptions?: DataTableProps["sortOptions"];
  readonly toolbarSort?: DataTableProps["toolbarSort"];
  /** Pager props for pagination="pages". If undefined, no pager UI is
   *  rendered; the default or infinite mode is used. KumikoScreen supplies
   *  this according to screen.pagination. */
  readonly pager?: {
    readonly page: number;
    readonly limit: number;
    readonly total: number;
    readonly onPageChange: (next: number) => void;
  };
  /** Infinite-scroll wiring for pagination="infinite". KumikoScreen keeps
   *  the accumulated rows and cursor; RenderList passes the callbacks
   *  through to DataTable. */
  readonly onReachEnd?: () => void;
  readonly loadingMore?: boolean;
  readonly hasMore?: boolean;
  /** Per-row actions in resolved form. KumikoScreen builds them from
   *  EntityListScreenDefinition.rowActions: handler-QN becomes a dispatcher
   *  call, and i18n keys become translated strings. */
  readonly rowActions?: readonly DataTableRowAction[];
  /** How the row-action column renders (see `DataTableProps.rowActionMode`). KumikoScreen
   *  derives it from the actions; without it the DataTable uses its adaptive default. */
  readonly rowActionMode?: DataTableRowActionMode;
  /** Forwarded to `DataTableProps.bulk` / `rowTone`. */
  readonly bulk?: DataTableProps["bulk"];
  readonly rowTone?: DataTableProps["rowTone"];
  /** Forwarded to `DataTableProps.cellEditor` (relatedList `edit` columns). */
  readonly cellEditor?: DataTableProps["cellEditor"];
  /** Toolbar actions in the list header in resolved form. KumikoScreen
   *  builds them from EntityListScreenDefinition.toolbarActions:
   *  navigate targets use useNav and handler-QN uses a dispatcher call.
   *  RenderList renders the buttons on the right side of the toolbar,
   *  before "+ New". */
  readonly toolbarActions?: readonly ToolbarActionButton[];
  /** Faceted filter dropdowns. KumikoScreen builds them from filterable
   *  select/boolean fields; RenderList passes them through to DataTable. */
  readonly filterFacets?: readonly DataTableFacet[];
  /** Currently selected facet values by field (from URL state). */
  readonly filterValues?: Readonly<Record<string, readonly string[]>>;
  /** Facet selection a fresh list opens with; forwarded to `DataTableProps.defaultFilterValues`. */
  readonly defaultFilterValues?: Readonly<Record<string, readonly string[]>>;
  /** Toggles a facet value (sets URL state and refetches). */
  readonly onFilterChange?: (field: string, values: readonly string[]) => void;
  /** Reset aller aktiven Facets. */
  readonly onFilterReset?: () => void;
  /** Empty-state "Show all": drops the default filters too, unlike `onFilterReset`, which returns to them. */
  readonly onShowAll?: () => void;
  /** Param-filter chips — forwarded to the DataTable. */
  readonly paramFilters?: readonly DataTableParamFilter[];
  readonly onParamFilterRemove?: (field: string) => void;
  /** Time-range filters — forwarded to the DataTable. */
  readonly dateRangeFacets?: readonly DataTableDateRangeFacet[];
  /** One bound changed (set URL state + refetch). */
  readonly onDateRangeChange?: (field: string, bound: "from" | "to", value: string) => void;
  /** Forwarded to `DataTableProps.chromeless` — drops the table's own card frame for a
   *  host that already provides one (relatedList in a tabs-mode section). Default false. */
  readonly chromeless?: boolean;
  /** Forwarded to `DataTableProps.headerTone`. */
  readonly headerTone?: "muted";
  /** Forwarded to `DataTableProps.scrollBody` — bounds the table height and scrolls rows
   *  internally instead of growing the page (relatedList in a tabs-mode section). Default false. */
  readonly scrollBody?: boolean;
  /** Forwarded to `DataTableProps.hideCountFooter` (relatedList: the tab label already says how many). */
  readonly hideCountFooter?: boolean;
  /** Forwarded to `DataTableProps.showHeader` (relatedList `showHeader: false`). */
  readonly showHeader?: false;
  /** Forwarded to `DataTableProps.bodyOverride` (relatedList text blocks / photo grid). */
  readonly bodyOverride?: ReactNode;
  /** Forwarded to `DataTableProps.plainPhoneCards` (relatedList: a history reads as a plain feed on the phone). */
  readonly plainPhoneCards?: boolean;
  /** Forwarded to `DataTableProps.screenPadding` — `true`: the table carries
   *  the shared screen padding because it is the screen body (entityList/
   *  projectionList). Explicit `false`: no padding at all — the host already
   *  pads its own children (relatedList in a tabs-mode Card). Omitted: legacy
   *  `p-6` fallback for a standalone table with no padded host. */
  readonly screenPadding?: boolean;
  /** Forwarded to `DataTableProps.expandedRowIds` / `onToggleRowExpanded` /
   *  `renderExpandedRow` (entityList `expandableRow`). */
  readonly expandedRowIds?: ReadonlySet<string>;
  readonly expandedRowsTitle?: string;
  readonly onToggleRowExpanded?: (rowId: string) => void;
  readonly onExpandedRowsChange?: (rowIds: ReadonlySet<string>) => void;
  readonly renderExpandedRow?: (row: ListRowViewModel) => ReactNode;
} & DataTableTableBlockProps;
