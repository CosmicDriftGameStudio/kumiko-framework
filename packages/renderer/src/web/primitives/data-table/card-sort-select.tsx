import { ArrowDown, ArrowUp } from "lucide-react";
import type { ReactNode } from "react";
import type { DataTableProps, DataTableSort, DataTableSortDir } from "../../../index.ts";
import { useOptionalTranslation } from "../../../index.ts";
import { hasSortOptionsSelect, SortOptionsSelect } from "./sort-options-select.tsx";

type SortableColumn = {
  readonly field: string;
  readonly label: string;
  readonly sortable?: boolean;
};

type SortOption = {
  readonly value: string;
  readonly field: string;
  readonly dir: DataTableSortDir;
  readonly label: string;
};

// No column headers below the breakpoint, so the click-to-sort affordance
// on SortableHeader has nothing to attach to. A single native <select> is
// the whole fix — no custom widget, no menu — fed straight from the
// columns marked sortable in the ViewModel. Options carry the resolved
// {field, dir} directly so onChange can look the pick up by value instead
// of parsing/casting the option string back apart.
type CardSortSelectProps = {
  readonly columns: readonly SortableColumn[];
  readonly sort: DataTableSort | null | undefined;
  readonly onSortChange: ((next: DataTableSort | null) => void) | undefined;
  readonly testId: string | undefined;
};

// Screen-declared sortOptions replace the per-column entries.
export function CardSortSelect({
  sortOptions,
  summary,
  ...props
}: CardSortSelectProps & {
  readonly sortOptions?: DataTableProps["sortOptions"];
  readonly summary?: string | undefined;
}): ReactNode {
  const { sort, onSortChange, testId } = props;
  if (onSortChange !== undefined && hasSortOptionsSelect(sortOptions, onSortChange)) {
    return (
      <SortOptionsSelect
        options={sortOptions}
        sort={sort}
        onSortChange={onSortChange}
        testId={testId !== undefined ? `${testId}-sort` : "render-list-sort"}
        className="px-4"
        chevron={summary === undefined}
        {...(summary !== undefined && { summary })}
      />
    );
  }
  return <ColumnSortSelect {...props} />;
}

/** How the current sort reads on the closed control and among its options. */
function currentSortOf(
  columns: readonly SortableColumn[],
  sort: CardSortSelectProps["sort"],
  sortOptions: readonly SortOption[],
  translate: ReturnType<typeof useOptionalTranslation>,
) {
  const sortColumn = sort ? columns.find((col) => col.field === sort.field)?.label : undefined;
  // Sorted by a field that is no column: the order the list was given, e.g. by dragging.
  const isOwnOrder = Boolean(sort) && sortColumn === undefined;
  const ownOrderLabel = translate?.("kumiko.list.sort.own") ?? "Own order";
  const sortLabel = !sort
    ? (translate?.("kumiko.list.sort.unsorted") ?? "Unsorted")
    : isOwnOrder
      ? ownOrderLabel
      : (translate?.("kumiko.list.sort.by", { column: sortColumn ?? "" }) ??
        `Sorted by ${sortColumn}`);
  // URL state can carry a sort on a column that is not sortable; without an
  // option for it the select would claim "Unsorted" while the list is sorted.
  const value = sort !== undefined && sort !== null ? `${sort.field}:${sort.dir}` : "";
  const unlistedLabel =
    sort !== undefined && sort !== null && !sortOptions.some((o) => o.value === value)
      ? isOwnOrder
        ? ownOrderLabel
        : `${sortColumn} ${sort.dir === "desc" ? "↓" : "↑"}`
      : undefined;
  return { isOwnOrder, sortLabel, value, unlistedLabel };
}

function ColumnSortSelect({ columns, sort, onSortChange, testId }: CardSortSelectProps): ReactNode {
  const translate = useOptionalTranslation();
  const sortableColumns = columns.filter((col) => col.sortable);
  if (onSortChange === undefined || sortableColumns.length === 0) return null;

  const sortOptions: readonly SortOption[] = sortableColumns.flatMap((col) => [
    { value: `${col.field}:asc`, field: col.field, dir: "asc", label: `${col.label} ↑` },
    { value: `${col.field}:desc`, field: col.field, dir: "desc", label: `${col.label} ↓` },
  ]);
  const current = currentSortOf(columns, sort, sortOptions, translate);
  const SortArrow = sort?.dir === "desc" ? ArrowDown : ArrowUp;
  return (
    <div className="relative flex h-[37px] items-center gap-1.5 px-4 text-[13px] text-foreground-secondary">
      <span aria-hidden="true">{current.sortLabel}</span>
      {sort && !current.isOwnOrder && <SortArrow className="size-3.5" aria-hidden="true" />}
      <select
        aria-label={translate?.("kumiko.list.sort.label") ?? "Sort"}
        data-testid={testId !== undefined ? `${testId}-sort` : "render-list-sort"}
        value={current.value}
        onChange={(e) => {
          const raw = e.target.value;
          if (raw === "") {
            onSortChange(null);
            return;
          }
          const picked = sortOptions.find((o) => o.value === raw);
          if (picked === undefined) return;
          onSortChange({ field: picked.field, dir: picked.dir });
        }}
        className="absolute inset-0 size-full cursor-pointer opacity-0"
      >
        {!current.isOwnOrder && (
          <option value="">{translate?.("kumiko.list.sort.unsorted") ?? "Unsorted"}</option>
        )}
        {current.unlistedLabel !== undefined && (
          <option value={current.value}>{current.unlistedLabel}</option>
        )}
        {sortOptions.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </div>
  );
}
