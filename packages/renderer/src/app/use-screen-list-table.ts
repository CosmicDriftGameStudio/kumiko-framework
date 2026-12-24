import type {
  EntityListScreenDefinition,
  ProjectionListScreenDefinition,
} from "@cosmicdrift/kumiko-types/screen";
import { useMemo } from "react";
import { useListStateStore } from "../components/list-state-store.tsx";
import type { Translate } from "../headless/index.ts";
import type { ListGroupPaging } from "../hooks/list-group-pages.ts";
import { type ListAggregates, useListAggregates } from "../hooks/use-list-aggregates.ts";
import { type ListTableProps, useListTable } from "../hooks/use-list-table.ts";
import { listViewSchemaColumns } from "../hooks/use-list-view-state.ts";
import { useRememberedListParams } from "../hooks/use-remembered-list-params.ts";
import type { DataTableTableBlockProps } from "../primitives.tsx";
import { type ReferenceLink, referenceEntityNames } from "./list-reference-links.ts";
import { useListSummaryRow } from "./use-list-summary-row.ts";

type ScreenListTableArgs = {
  readonly screen: EntityListScreenDefinition | ProjectionListScreenDefinition;
  readonly featureName: string;
  /** The list query payload as sent; paging keys are stripped for the export. */
  readonly payload: Readonly<Record<string, unknown>>;
  readonly filterFields: readonly string[];
  readonly queryType: string;
  readonly pageSize: number;
  readonly paging: ListGroupPaging;
  readonly translate: Translate;
  /** Columns that name records of other entities: a grouped list compares when one of them changes. */
  readonly referenceLinks?: readonly ReferenceLink[];
  /** List state outside the URL that "reset all" covers too. */
  readonly local?: { readonly atDefault: boolean; readonly reset: () => void };
};

export type ScreenListTable = {
  readonly props: ListTableProps &
    Pick<DataTableTableBlockProps, "serverGroups" | "totals" | "summaryRow" | "notice">;
  readonly aggregates: ListAggregates;
  readonly groupField: string | undefined;
  /** The remembered params are still on their way into the URL; list queries wait. */
  readonly restoring: boolean;
};

/** Table-block wiring of a URL-backed list screen (entityList, projectionList). */
export function useScreenListTable({
  screen,
  featureName,
  payload,
  filterFields,
  queryType,
  pageSize,
  paging,
  translate,
  referenceLinks,
  local,
}: ScreenListTableArgs): ScreenListTable {
  const { id: screenId, table, columns } = screen;
  const store = useListStateStore();
  const schemaColumns = useMemo(() => listViewSchemaColumns(columns), [columns]);
  const known = useMemo(
    () => ({ columnFields: schemaColumns.map((column) => column.field), filterFields }),
    [schemaColumns, filterFields],
  );
  const { restoring } = useRememberedListParams({
    screenId,
    enabled: table?.rememberState === true,
    store,
    known,
  });
  const exportSource = useMemo(
    () => ({ screen: `${featureName}:screen:${screenId}`, screenShortId: screenId, payload }),
    [featureName, screenId, payload],
  );
  const { props, groupField } = useListTable({
    storeKey: screenId,
    table,
    schemaColumns,
    url: { screenId },
    ...(local !== undefined && { local }),
    exportSource,
  });
  const aggregates = useListAggregates({
    queryType,
    payload,
    table,
    groupField,
    pageSize,
    paging,
    translate,
    paused: restoring,
    calm: true,
    ...(referenceLinks !== undefined && { linkedEntities: referenceEntityNames(referenceLinks) }),
  });
  const { serverGroups, totals, notice } = aggregates;
  const summaryRow = useListSummaryRow({
    summaryRow: table?.summaryRow,
    payload,
    paused: restoring,
  });
  return {
    props: {
      ...props,
      ...(summaryRow !== undefined && { summaryRow }),
      ...(serverGroups !== undefined && { serverGroups }),
      ...(totals !== undefined && { totals }),
      ...(notice !== undefined && { notice }),
    },
    aggregates,
    groupField,
    restoring,
  };
}
