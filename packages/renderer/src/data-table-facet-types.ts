import type { ListBadgeTone } from "@cosmicdrift/kumiko-types/screen";

// A faceted filter slot in the toolbar: an outline dropdown button
// (like shadcn's "Columns" toggle) with multi-select checkboxes. KumikoScreen
// builds it from the entity's filterable select/boolean fields.
export type DataTableFacet = {
  /** Entity-Feldname (= URL-State-Key + payload.filters[].field). */
  readonly field: string;
  /** Translated Button-Label ("Status", "Active"). */
  readonly label: string;
  /** Selectable values with display labels. `value` is the raw filter value
   *  (a select option or `"true"`/`"false"`), transported as a string. */
  readonly options: readonly { readonly value: string; readonly label: string }[];
  /** Present: render the facet as a row of single-choice toggle chips instead
   *  of a dropdown. A chip is pressed while the selection equals its values. */
  readonly chips?: readonly DataTableFacetChip[];
  /** Chips only: "select" renders the chips as one single-choice dropdown instead of a row of toggles; "segment" as a segment toggle at the right of the toolbar. */
  readonly display?: "select" | "segment";
  /** Chips only: show each chip's `count` next to its label. */
  readonly showCounts?: boolean;
  /** Chips only: hide chips whose `count` is 0 (unless pressed). */
  readonly hideEmpty?: boolean;
  /** Below `sm` the facet opens behind the filter icon next to the search field instead of standing as a pill. */
  readonly narrowPlacement?: "behind-filter";
  /** Present: the options come from a server-side search (reference facets), so the dropdown
   *  shows a search field and reports the typed term instead of filtering `options` itself. */
  readonly onSearchChange?: (query: string) => void;
  /** The search is loading; the option list may still show the previous term's rows. */
  readonly searching?: boolean;
};

export type DataTableFacetChip = {
  readonly id: string;
  /** Translated chip label. */
  readonly label: string;
  /** Selection a click sets; `[]` clears the facet. */
  readonly values: readonly string[];
  /** Select display: a divider line follows this chip. */
  readonly separatorAfter?: boolean;
  /** Matching row count, undefined while unknown. */
  readonly count?: number;
  /** Colour of the chip's dot (chips) or of the selected segment. */
  readonly tone?: ListBadgeTone;
};

/** A filter that has no options to pick from (a declared query parameter): shown as one chip that only removes it. */
export type DataTableParamFilter = {
  /** The filter's field — a key, not a filter value. */
  readonly field: string;
  /** Translated name of the filter ("Token"). */
  readonly label: string;
  /** What the chip shows for the value: the display text the target gave, else the raw value. */
  readonly valueText: string;
};

// Time-range filter slot in the toolbar: two date inputs
// (from/to) instead of an options dropdown. Values are `YYYY-MM-DD` or ""
// (bound open) — the caller converts them into query params.
export type DataTableDateRangeFacet = {
  /** The facet's namespace (its date field) — a key, not a filter value. */
  readonly field: string;
  /** Translated label ("When"). */
  readonly label: string;
  readonly from: string;
  readonly to: string;
};
