import type { SelectOptionTone } from "@cosmicdrift/kumiko-types/fields";
import type {
  ListColumnPin,
  ListNarrowFacets,
  ListTableDensity,
  ListTableFrame,
} from "@cosmicdrift/kumiko-types/screen";
import type {
  DataTableListNotice,
  DataTableRangeBound,
  DataTableRangeFacet,
  DataTableServerGroups,
  DataTableTotals,
} from "./data-table-aggregate-types.ts";

export type DataTableDensity = ListTableDensity;
export type DataTableColumnPin = ListColumnPin;
export type DataTableColumnPins = Readonly<Record<string, DataTableColumnPin>>;
export type DataTableColumnWidths = Readonly<Record<string, number>>;

/** One column in the view menu. The label comes from the DataTable's own
 *  column of the same `field`. */
export type DataTableViewColumn = {
  readonly field: string;
  readonly visible: boolean;
};

export type DataTableViewOptions = {
  /** Present: the view menu has a column section (visibility + order). The
   *  order lists every column; hidden ones stay in the list. */
  readonly columns?: readonly DataTableViewColumn[];
  readonly onColumnsChange?: (next: readonly DataTableViewColumn[]) => void;
  readonly density: DataTableDensity;
  /** Present: the view menu has a density section. */
  readonly onDensityChange?: (next: DataTableDensity) => void;
  /** Present: pinning is on and the view menu has a pin section. Unpinned columns have no entry. */
  readonly pins?: DataTableColumnPins;
  readonly onPinsChange?: (next: DataTableColumnPins) => void;
  /** Present: resizing is on. Only columns with a start width or a user-chosen width have an entry (px);
   *  while none of the visible columns has one, the table keeps the auto layout and sizes by content. */
  readonly widths?: DataTableColumnWidths;
  /** Present together with `widths`; every column has an entry (px). */
  readonly minWidths?: DataTableColumnWidths;
  /** `others` holds the on-screen widths of columns that had no entry or are stretched past it; they replace the entries. */
  readonly onWidthChange?: (field: string, width: number, others?: DataTableColumnWidths) => void;
  readonly keyboardNavigation?: boolean;
  /** The view still applies, only its menu button is left out. */
  readonly menuHidden?: boolean;
  /** Present: the view menu has a "group by" section. */
  readonly groupBy?: DataTableGroupByChoice;
  /** False once columns, order or density differ from the screen default. */
  readonly viewIsDefault: boolean;
  readonly onViewReset: () => void;
};

export type DataTableGroupByChoice = {
  /** Active group field, "" = not grouped. */
  readonly value: string;
  readonly fields: readonly string[];
  readonly onChange: (next: string) => void;
};

export type DataTableResetAll = {
  /** True while something deviates from the screen default. */
  readonly active: boolean;
  readonly onReset: () => void;
};

/** What the export button sends to POST /api/export/xlsx (xlsx is the only format). */
export type DataTableExport = {
  /** Screen QN `<feature>:screen:<id>`. */
  readonly screen: string;
  readonly screenShortId: string;
  /** The list payload without paging keys; the server reads the whole filtered list. */
  readonly payload: Readonly<Record<string, unknown>>;
  /** Visible column ids in display order. */
  readonly columns: readonly string[];
};

export type DataTableSummaryItem = {
  /** Absent: the cell shows the value alone, for values that carry their own meaning ("7 need action"). */
  readonly label?: string;
  readonly value: string | number;
  readonly tone?: SelectOptionTone;
  /** Column field the value stands under when the table draws the row as cells; absent goes to the first column. */
  readonly column?: string;
};

/** One line of "label value" pairs (the label is optional) under the rows, answered by the screen's summaryRow query. */
export type DataTableSummaryRow = {
  readonly items: readonly DataTableSummaryItem[];
};

/** One labelled row in the table footer, with values under their columns in the column's format. */
export type DataTableFooterRow = {
  readonly key: string;
  /** Shown in the first column. */
  readonly label: string;
  /** Column field -> raw value; a column without an entry stays empty. */
  readonly values: Readonly<Record<string, unknown>>;
  /** Bold with a rule above, for a total. */
  readonly emphasize?: boolean;
};

/** The DataTable props a screen's `table` block feeds. */
export type DataTableTableBlock = {
  /** View menu (column picker, density); absent = no menu. */
  readonly view?: DataTableViewOptions;
  /** Replaces the facet reset with one that also covers sort, search and page size. */
  readonly resetAll?: DataTableResetAll;
  /** Present: the toolbar has an export button (web only). */
  readonly exportList?: DataTableExport;
  /** Smaller (12px) semibold header row. */
  readonly compactHeader?: boolean;
  /** "card": table, summary row and pager in one bordered card from sm; bordered cards with a gap below sm. */
  readonly frame?: ListTableFrame;
  /** "pills": below sm the select facets render as rounded pill triggers with a stronger border. */
  readonly narrowFacets?: ListNarrowFacets;
  /** Present: the rows are grouped on the server; replaces pager and infinite scroll. */
  readonly serverGroups?: DataTableServerGroups;
  /** Present: a footer line above the totals row with the summary query's items. */
  readonly summaryRow?: DataTableSummaryRow;
  /** Present: a footer row with the server-computed totals of the filtered list. */
  readonly totals?: DataTableTotals;
  /** Present: labelled footer rows (sums, total) after the summary and totals rows. */
  readonly footerRows?: readonly DataTableFooterRow[];
  /** Present: the toolbar says the answer is incomplete and asks to narrow the list. */
  readonly notice?: DataTableListNotice;
  readonly rangeFacets?: readonly DataTableRangeFacet[];
  readonly onRangeChange?: (field: string, bound: DataTableRangeBound, value: string) => void;
};

/** An editable select cell: the table draws a native select instead of the read-only value. */
export type DataTableCellEditor = {
  readonly options: readonly { readonly value: string; readonly label: string }[];
  /** Current raw value; null or empty shows the placeholder. */
  readonly value: string | null;
  /** An empty value is drawn as an error. */
  readonly required: boolean;
  readonly placeholder: string;
  readonly ariaLabel: string;
  /** A write for this cell is in flight; the select is locked so a second choice cannot overtake the first. */
  readonly disabled?: boolean;
  readonly onChange: (value: string) => void;
};
