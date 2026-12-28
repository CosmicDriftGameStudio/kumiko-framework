import {
  type Dispatch,
  type RefObject,
  type SetStateAction,
  useId,
  useMemo,
  useState,
} from "react";
import {
  isEmptyTable,
  type RowExpansion,
  resolveRowActions,
  resolveRowExpansion,
} from "../../../app/data-table-model.ts";
import { useIsEmbeddedScreen } from "../../../context/embedded-screen-context.tsx";
import { useScreenFocus } from "../../../context/screen-focus-context.tsx";
import type { ListColumnViewModel, ListRowViewModel } from "../../../headless/index.ts";
import { useViewColumns } from "../../../hooks/use-view-columns.ts";
import { type DataTableProps, useOptionalLocale, useOptionalTranslation } from "../../../index.ts";
import { useContainerSqueeze } from "../use-container-narrow.ts";
import { useIsBelowSmViewport, useIsNarrowViewport } from "../use-narrow-viewport.ts";
import { isPinningActive, isResizingActive } from "./column-layout-mode.ts";
import { densityClasses } from "./density.ts";
import { buildDataTableItems } from "./group-band.tsx";
import { type RowArrange, useRowArrange } from "./row-arrange.tsx";
import { useBulkSelection } from "./use-bulk-selection.tsx";
import { type ColumnPins, useColumnPins } from "./use-column-pins.ts";
import { useColumnSizing } from "./use-column-sizing.ts";
import { EXPAND_COLUMN_WIDTH_PX, useMeasuredColumnWidths } from "./use-measured-column-widths.ts";
import { useRowKeyboardNavigation } from "./use-row-keyboard-navigation.ts";

// Grip and expand toggle side by side.
const GRIP_AND_TOGGLE_COLUMN_WIDTH_PX = 64;

export type DataTableModel = Omit<DataTableProps, "columns"> & {
  readonly schemaColumns: readonly ListColumnViewModel[];
  /** With an emphasis column the first column is plain: the emphasised one carries the row. */
  readonly hasEmphasisColumn: boolean;
  readonly columns: ColumnPins<ListColumnViewModel>["columns"];
  readonly tableTranslate: ReturnType<typeof useOptionalTranslation>;
  readonly tableLocale: ReturnType<typeof useOptionalLocale>;
  readonly isNarrow: boolean;
  readonly containerRef: RefObject<HTMLDivElement | null>;
  /** Row the assistant currently sees (the screen focus names its record); drawn highlighted. */
  readonly focusedRowId: string | undefined;
  readonly belowSm: boolean;
  readonly density: ReturnType<typeof densityClasses>;
  readonly facetsOpenNarrow: boolean;
  readonly setFacetsOpenNarrow: Dispatch<SetStateAction<boolean>>;
  readonly menuActions: DataTableProps["rowActions"];
  readonly tableActions: DataTableProps["rowActions"];
  readonly rowClickLabel: string | undefined;
  readonly rowOpener: (row: ListRowViewModel) => (() => void) | undefined;
  readonly hasTableActions: boolean;
  readonly isEmpty: boolean;
  readonly rowTestId: (row: ListRowViewModel) => string;
  readonly expansion: RowExpansion | undefined;
  readonly arrange: RowArrange | undefined;
  /** Width of the column left of the data that holds grip and expand toggle; 0: no such column. */
  readonly leadColumnWidth: number;
  readonly fillsHeight: boolean;
  readonly insideEmbeddedScreen: boolean;
  readonly selection: ReturnType<typeof useBulkSelection>;
  readonly headerRowRef: ReturnType<typeof useMeasuredColumnWidths>["headerRowRef"];
  readonly pins: ColumnPins<ListColumnViewModel>;
  readonly sizing: ReturnType<typeof useColumnSizing>;
  readonly fullColSpan: number;
  readonly expansionDomId: (row: ListRowViewModel) => string;
  readonly tableItems: ReturnType<typeof buildDataTableItems>;
  readonly keyboardRow: ReturnType<typeof useRowKeyboardNavigation>;
  readonly columnOf: (field: string) => ListColumnViewModel | undefined;
};

export function useDataTableState(props: DataTableProps): DataTableModel {
  const { columns: allColumns, rows, view, scrollBody, serverGroups, bulk } = props;
  // One locale/translate subscription per table — not per cell.
  // Optional hooks: a bare DataTable outside LocaleProvider must not crash.
  const tableTranslate = useOptionalTranslation();
  const tableLocale = useOptionalLocale();
  // Below 768px a table scrolls its columns out of reach with no visible
  // affordance. Cards replace the table entirely below the breakpoint — same
  // single-mount pattern as EmbeddedListInput/embedded-list-input.tsx.
  // A list screen in the side column of a dashboard has no more room than a phone.
  const [containerRef, squeeze] = useContainerSqueeze<HTMLDivElement>();
  const isInSideColumn = useIsEmbeddedScreen() && squeeze.column;
  const isNarrow = useIsNarrowViewport() || isInSideColumn;
  const belowSm = useIsBelowSmViewport() || isInSideColumn;
  const focusedRowId = useScreenFocus()?.recordId;
  const containerNarrow = squeeze.narrow || squeeze.docked;
  const schemaColumns = useMemo(
    () =>
      isNarrow
        ? allColumns
        : allColumns.filter(
            (col) =>
              col.showOnNarrowOnly !== true && !(containerNarrow && col.hideWhenDocked === true),
          ),
    [allColumns, isNarrow, containerNarrow],
  );
  const viewColumns = useViewColumns(schemaColumns, view, isNarrow);
  const density = densityClasses(view, scrollBody === true);
  const [facetsOpenNarrow, setFacetsOpenNarrow] = useState(false);
  const { menuActions, tableActions, rowClickLabel, rowOpener } = resolveRowActions(props);
  const hasTableActions = tableActions !== undefined && tableActions.length > 0;
  const isEmpty = isEmptyTable(props);
  const expansionIdPrefix = useId();
  const rowTestId = (row: ListRowViewModel): string => `row-${row.id}`;
  const expansion = resolveRowExpansion(props);
  const isRowExpandable = expansion !== undefined;
  const arrange = useRowArrange();
  const hasLeadColumn = isRowExpandable || arrange !== undefined;
  const leadColumnWidth = !hasLeadColumn
    ? 0
    : isRowExpandable && arrange !== undefined
      ? GRIP_AND_TOGGLE_COLUMN_WIDTH_PX
      : EXPAND_COLUMN_WIDTH_PX;
  const fillsHeight = scrollBody === true;
  const insideEmbeddedScreen = useIsEmbeddedScreen();
  const selection = useBulkSelection({
    bulk,
    rows,
    titleField: schemaColumns[0]?.field,
    rowTestId,
    flush: fillsHeight,
  });
  const { headerRowRef, measured } = useMeasuredColumnWidths(
    isPinningActive(view, isNarrow) || isResizingActive(view, isNarrow),
  );
  const pins = useColumnPins({
    columns: viewColumns,
    view,
    isNarrow,
    measured,
    hasActionsColumn: hasTableActions,
    hasExpandColumn: hasLeadColumn,
    hasSelectColumn: selection.active,
    fillsHeight,
  });
  const columns = pins.columns;
  const sizing = useColumnSizing({
    columns,
    view,
    isNarrow,
    measured,
    expandColumnWidth: leadColumnWidth,
    hasSelectColumn: selection.active,
  });
  const fullColSpan =
    columns.length + [hasLeadColumn, hasTableActions, selection.active].filter(Boolean).length;
  const tableItems = buildDataTableItems(rows, serverGroups);
  const keyboardRow = useRowKeyboardNavigation({
    view,
    isNarrow,
    rowIds: tableItems.flatMap((item) => (item.kind === "row" ? [item.row.id] : [])),
    onSelect: selection.onKeyboardSelect,
  });
  const schemaColumnByField = new Map(schemaColumns.map((col) => [col.field, col]));
  return {
    ...props,
    schemaColumns,
    hasEmphasisColumn: schemaColumns.some((column) => column.emphasis === true),
    columns,
    tableTranslate,
    tableLocale,
    isNarrow,
    belowSm,
    containerRef,
    focusedRowId,
    density,
    facetsOpenNarrow,
    setFacetsOpenNarrow,
    menuActions,
    tableActions,
    rowClickLabel,
    rowOpener,
    hasTableActions,
    isEmpty,
    rowTestId,
    expansion,
    arrange,
    leadColumnWidth,
    fillsHeight,
    insideEmbeddedScreen,
    selection,
    headerRowRef,
    pins,
    sizing,
    fullColSpan,
    expansionDomId: (row) => `${expansionIdPrefix}-${row.id}`,
    tableItems,
    keyboardRow,
    columnOf: (field) => schemaColumnByField.get(field),
  };
}
