import type { ListPhoneRow, SelectOptionTone } from "@cosmicdrift/kumiko-framework/ui-types";
import type { ReactNode } from "react";
import type { DataTableBulk } from "./data-table-bulk-types.ts";
import type {
  DataTableDateRangeFacet,
  DataTableFacet,
  DataTableParamFilter,
} from "./data-table-facet-types.ts";
import type { DataTableRowAction } from "./data-table-row-action-types.ts";
import type { DataTableRowActionMode, DataTableSort } from "./data-table-sort-types.ts";
import type { DataTableCellEditor, DataTableTableBlock } from "./data-table-view-types.ts";
import type { ListColumnViewModel, ListRowViewModel } from "./headless/index.ts";

export type DataTableProps = {
  readonly columns: readonly ListColumnViewModel[];
  readonly rows: readonly ListRowViewModel[];
  /** Tints a row; `rowMuted` greys it, `rowStruck` greys and strikes it except the row-action column. Renderers without them ignore them. */
  readonly rowTone?: (row: ListRowViewModel) => SelectOptionTone | undefined;
  readonly rowMuted?: (row: ListRowViewModel) => boolean;
  readonly rowStruck?: (row: ListRowViewModel) => boolean;
  /** A short word beside the row's title ("gone"); the row's badges lose their colour and grey stripes fill the row on the web. Renderers without it ignore it. */
  readonly rowNote?: (row: ListRowViewModel) => string | undefined;
  /** Adds a light background in the row's tone color to the tone stripe. Renderers without it ignore it. */
  readonly rowFill?: (row: ListRowViewModel) => boolean;
  readonly onRowClick?: (row: ListRowViewModel) => void;
  /** Current sorting, or null when unsorted. If columns contain a
   *  `sortable: true` field and `onSortChange` is set, the renderer makes
   *  headers clickable and shows ascending/descending indicators. Without
   *  `onSortChange`, header clicks remain disabled and `columns.sortable` is
   *  only semantic metadata. */
  readonly sort?: DataTableSort | null;
  /** Called with the next sort state after a header click (asc → desc → null);
   *  the caller updates URL state or the query parameter and refetches. */
  readonly onSortChange?: (next: DataTableSort | null) => void;
  readonly sortOptions?: readonly (DataTableSort & { readonly label: string })[];
  readonly toolbarSort?: true;
  /** Per-row actions in a right-hand column: inline buttons (≤2) or a kebab (>2). The caller supplies
   *  translated labels and wired `onTrigger`; DataTable renders and confirms. */
  readonly rowActions?: readonly DataTableRowAction[];
  /** How the row-action column renders:
   *  - `"adaptive"` (default): with `onRowClick` all actions except the
   *    `rowClick` one go in the kebab (no kebab or column if none remain);
   *    without it the primary action is a link button and the rest go in the
   *    kebab (a single action gets no kebab).
   *  - `"inline"`: ALWAYS inline buttons, left-aligned, even with >2 (no
   *    kebab). Actions then sit at the same x-position across all rows
   *    (no drifting with label width) and all lists in an app look alike.
   *  - `"menu"`: every action in the kebab, the row opener included; phone cards draw none when the row opens, a card without a row target keeps it. */
  readonly rowActionMode?: DataTableRowActionMode;
  /** Present: row checkboxes plus a selection bar that runs these actions once per selected row. */
  readonly bulk?: DataTableBulk;
  /** Custom empty-state content (e.g. Icon + Heading + CTA-Button).
   *  The default renderer wraps it in a dashed-border box. */
  readonly emptyState?: ReactNode;
  /** Optional title slot at the left of the toolbar, typically the screen
   *  title ("Items", "Bestellungen"). The web renderer uses a medium-weight heading. */
  readonly toolbarTitle?: ReactNode;
  /** Toolbar slot in the middle, typically a search input. The renderer
   *  controls the layout; the web implementation gives it `flex-1` with a
   *  maximum width, while native implementations may use a header search bar. */
  readonly toolbarStart?: ReactNode;
  /** Toolbar slot on the right, typically for a + New button, filters, or a
   *  view switch. The web implementation moves the cluster to the right edge
   *  with `ml-auto`. */
  readonly toolbarEnd?: ReactNode;
  /** A notice that leads the right-hand toolbar group, before the view menu, export and `toolbarEnd`, so it appears without moving any other control. A native list that is the screen floats it over its lower edge. */
  readonly toolbarNotice?: ReactNode;
  /** Screen-reader text for `toolbarNotice`. Setting it (even to "") keeps a hidden status region mounted, which is what makes a later text get read; native has no region and announces each new text. */
  readonly noticeAnnouncement?: string;
  /** The list header slot, kept out of `toolbarEnd`: every DataTable renders it itself (web leads the toolbar end with it, native draws its own block above the rows). */
  readonly headerSlot?: ReactNode;
  /** Faceted filter dropdowns for select/boolean fields beside the search input; empty or undefined renders none. */
  readonly filterFacets?: readonly DataTableFacet[];
  /** Currently selected values for each facet field, supplied by URL state. */
  readonly filterValues?: Readonly<Record<string, readonly string[]>>;
  /** The selection the facets open with (`defaultFilters`); a chip facet without "All" is deselectable only without a default. */
  readonly defaultFilterValues?: Readonly<Record<string, readonly string[]>>;
  /** Toggling a facet value: the caller updates URL state and refetches. */
  readonly onFilterChange?: (field: string, values: readonly string[]) => void;
  /** Returns the facets to `defaultFilterValues`; the reset button shows only while the selection differs from them. */
  readonly onFilterReset?: () => void;
  /** Option-less filters set from outside (a navigation target); each draws a removable chip. */
  readonly paramFilters?: readonly DataTableParamFilter[];
  /** The chip of a param filter was removed → caller clears its URL state and refetches. */
  readonly onParamFilterRemove?: (field: string) => void;
  /** Time-range filters beside the facet dropdowns. */
  readonly dateRangeFacets?: readonly DataTableDateRangeFacet[];
  /** One bound changed ("" clears it) → caller writes URL state + refetch. */
  readonly onDateRangeChange?: (field: string, bound: "from" | "to", value: string) => void;
  /** Pagination state and callback. When set, the renderer shows a pager below
   *  the table (web: a footer bar with ← 1 ... N →). `total`, `limit`, and
   *  `page` are one-based for the UI; the caller translates them to
   *  `offset = (page-1)*limit` for the server. The caller should clamp a page
   *  greater than `total/limit` beforehand. */
  readonly pager?: {
    readonly page: number;
    readonly limit: number;
    readonly total: number;
    readonly onPageChange: (next: number) => void;
    /** Offered page sizes; with `onPageSizeChange` the footer shows a
     *  "N per page" select. */
    readonly pageSizeOptions?: readonly number[];
    readonly onPageSizeChange?: (next: number) => void;
  };
  /** Hint at the left of the toolbar (relatedList tab description). */
  readonly toolbarDescription?: string;
  readonly footnote?: string;
  /** Noun for the footer count ("1–19 of 19 leases", "1 position"), resolved for the given count; omitted = generic wording. */
  readonly itemNoun?: (count: number) => string;
  /** Infinite-scroll callback. When set, the renderer adds a bottom sentinel
   *  and calls `onReachEnd` when it enters the viewport (web:
   *  `IntersectionObserver`). The caller manages accumulation, the cursor, and
   *  `hasMore`. `loadingMore=true` shows a spinner below the table while the
   *  next page loads. Incompatible with `pager`: use either pagination or
   *  infinite scrolling, not both. */
  readonly onReachEnd?: () => void;
  readonly loadingMore?: boolean;
  /** When false and `onReachEnd` is set, the renderer shows an end-of-list
   *  message instead of the sentinel. Defaults to true. */
  readonly hasMore?: boolean;
  readonly testId?: string;
  /** Wires an edit path into a component column-renderer: `DataTableCell`
   *  passes this down as `ColumnRendererProps.onChange` for that cell,
   *  bound to `(rowId, column.field)`. Renderers without a component
   *  renderer (format-spec, type-default) ignore it; read-only stays read-only
   *  unless the column has a custom renderer that reads `onChange`. */
  readonly onCellChange?: (rowId: string, field: string, value: unknown) => void;
  readonly cellEditor?: (row: ListRowViewModel, field: string) => DataTableCellEditor | undefined;
  /** Overrides the row `data-testid` (default `row-${row.id}`) — for a
   *  screen that already has its own DOM-test/e2e naming scheme. */
  readonly getRowTestId?: (row: ListRowViewModel) => string;
  /** Overrides the cell `data-testid` (default `cell-${row.id}-${field}`). */
  readonly getCellTestId?: (row: ListRowViewModel, field: string) => string;
  /** Drops the table's own rounded/border/card background — for a host
   *  that already provides the surrounding boundary (a tab panel)
   *  and would otherwise show a card nested inside that boundary. Default
   *  false: unchanged card-framed table. */
  readonly chromeless?: boolean;
  /** "muted": the header row gets the muted background (tabs-mode related list). */
  readonly headerTone?: "muted";
  /** `false` draws the table without its header row (a short read-only list whose columns explain themselves). */
  readonly showHeader?: false;
  /** Replaces table, cards and pager while the toolbar stays (relatedList text blocks, photo grid); a native DataTable honours it too. */
  readonly bodyOverride?: ReactNode;
  /** Fills the available height of its flex container and scrolls rows internally instead of growing
   *  with row count, for a host that would otherwise have a long table stretch the whole page, or a
   *  short table leave dead space below it (a tab panel). Requires the same flex-fill chain
   *  FormProps.fillHeight sets up above it; without that ancestor chain this collapses to zero height
   *  (Web: `flex-1 min-h-0` has no effect outside a sized flex-col ancestor). When true the table also
   *  takes the full board layout: the wrapper fills its container (`h-full`), toolbar and footer
   *  (pager or entry count) stay pinned outside the scrolling body, no card frame and no outer
   *  padding. Default false: unchanged document-flow table that grows with its content. */
  readonly scrollBody?: boolean;
  /** Drops the "n entries" footer of a `scrollBody` table (a pager stays). */
  readonly hideCountFooter?: boolean;
  /** Phone cards as a plain feed: no sort line, the above-title meta joined with commas, the last meta line in
   *  the text colour. Default false. */
  readonly plainPhoneCards?: boolean;
  /** Uses the shared screen padding (wider bottom inset) instead of the
   *  table's symmetric embedded inset — for a table that IS the screen body
   *  (entityList/projectionList), so a list screen ends at the same footer
   *  distance as a form or custom screen. Ignored when
   *  `scrollBody` is true: the wider bottom inset would compete with
   *  `scrollBody`'s flex-fill height budget.
   *  Default false: unchanged symmetric inset for an embedded table. */
  readonly screenPadding?: boolean;
  /** Ids of the rows whose expansion area is currently open (controlled by
   *  the host; several rows can be open at once). Only meaningful together
   *  with `renderExpandedRow` + `onToggleRowExpanded`. */
  readonly expandedRowIds?: ReadonlySet<string>;
  /** User toggled a row's expand control. With `renderExpandedRow` this makes
   *  every row expandable: the renderer adds a toggle (button with
   *  `aria-expanded`) that does not trigger `onRowClick`. */
  readonly onToggleRowExpanded?: (rowId: string) => void;
  /** Content of the area under an expanded row. Native renderers implement
   *  the same three props. */
  readonly renderExpandedRow?: (row: ListRowViewModel) => ReactNode;
  /** Opens exactly these rows and closes all others ("Expand all" / "Collapse all"). */
  readonly onExpandedRowsChange?: (rowIds: ReadonlySet<string>) => void;
  /** Heading above the sub-list where it stands on the row's detail page. */
  readonly expandedRowsTitle?: string;
  readonly phoneRow?: ListPhoneRow;
} & DataTableTableBlock;

export type DataTableTableBlockProps = Pick<DataTableProps, keyof DataTableTableBlock>;
