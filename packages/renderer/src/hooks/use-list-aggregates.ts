import {
  isListAggregateResult,
  type ListAggregateResult,
} from "@cosmicdrift/kumiko-types/list-aggregate-types";
import type { ListTableOptions } from "@cosmicdrift/kumiko-types/screen";
import { useCallback, useEffect, useMemo, useState } from "react";
import type {
  DataTableListNotice,
  DataTableServerGroups,
  DataTableTotals,
} from "../data-table-aggregate-types.ts";
import type { DispatcherError, Translate } from "../headless/index.ts";
import {
  type ListGroupPageRequest,
  type ListGroupPageResult,
  type ListGroupPaging,
  withoutListPaging,
} from "./list-group-pages.ts";
import { buildServerGroups, measuresOf, type ServerGroupsBuild } from "./list-server-groups.ts";
import { payloadHasSearchTerm } from "./live-query-entities.ts";
import type { WaitingChanges } from "./row-comparison.ts";
import { useGroupLoadState } from "./use-group-load-state.ts";
import { useGroupedLiveCompare } from "./use-grouped-live-compare.ts";
import { useQuery } from "./use-query.ts";

const EMPTY_BUILD: ServerGroupsBuild = { groups: [], rows: [], requests: [] };

type ListAggregatesArgs = {
  readonly queryType: string;
  /** The list payload as the ungrouped list would send it; paging keys are dropped. */
  readonly payload: Readonly<Record<string, unknown>>;
  readonly table: ListTableOptions | undefined;
  readonly groupField: string | undefined;
  readonly pageSize: number;
  readonly paging: ListGroupPaging;
  readonly translate: Translate;
  /** Holds the aggregate queries, e.g. while remembered params are restored. */
  readonly paused?: boolean;
  /** Live signals compare quietly and wait behind a notice instead of reloading the groups. */
  readonly calm?: boolean;
  /** Entities the rows name through reference columns: a change there asks for a comparison. */
  readonly linkedEntities?: readonly string[];
};

export type ListGroupPagesProps = {
  readonly queryType: string;
  readonly requests: readonly ListGroupPageRequest[];
  readonly onResult: (pageKey: string, result: ListGroupPageResult) => void;
  readonly refreshNonce: number;
  /** Bridges remount when it changes: useQuery keeps the previous payload's data. */
  readonly resetKey: string;
  /** False for a calm list: its group pages reload on `refreshNonce` only. Default true. */
  readonly live?: boolean;
};

export type ListAggregates = {
  readonly grouped: boolean;
  /** Loaded rows of the open groups, in group order. */
  readonly rows: readonly Readonly<Record<string, unknown>>[];
  readonly serverGroups?: DataTableServerGroups;
  readonly totals?: DataTableTotals;
  readonly notice?: DataTableListNotice;
  readonly groupPages: ListGroupPagesProps;
  /** Only a calm list: what waits behind the notice and the click that loads it. */
  readonly calm?: {
    readonly waiting: WaitingChanges;
    readonly show: () => Promise<void>;
    /** The quiet comparison failed; the shown groups stay. */
    readonly error: DispatcherError | null;
  };
  /** Reloads groups, totals and the loaded group pages (after a write). */
  readonly refresh: () => void;
  /** True until the first group answer is in. */
  readonly loading: boolean;
  readonly error: DispatcherError | null;
};

function aggregateOf(data: unknown): ListAggregateResult | undefined {
  return isListAggregateResult(data) ? data : undefined;
}

function noticeOf(
  groups: ListAggregateResult | undefined,
  totals: ListAggregateResult | undefined,
): DataTableListNotice | undefined {
  if (groups?.truncated === true) return "truncated";
  if (groups?.searchTruncated === true || totals?.searchTruncated === true) {
    return "searchTruncated";
  }
  return undefined;
}

const serverGroupsOf = (
  field: string,
  groups: DataTableServerGroups["groups"],
  handlers: Pick<DataTableServerGroups, "onToggle" | "onLoadMore" | "onHeaderVisible">,
): DataTableServerGroups => ({
  field,
  groups,
  totalCount: groups.reduce((sum, group) => sum + group.count, 0),
  ...handlers,
});

/** What a calm list holds back; undefined for a list that reloads itself. */
const calmOf = (
  settled: { readonly waiting: WaitingChanges } | undefined,
  show: () => Promise<void>,
  error: DispatcherError | null,
): ListAggregates["calm"] =>
  settled === undefined ? undefined : { waiting: settled.waiting, show, error };

const declaredGroupingOf = (table: ListAggregatesArgs["table"], groupField: string) =>
  table?.grouping?.field === groupField ? table.grouping : undefined;

const isAwaitingGroups = (
  grouped: boolean,
  answer: ListAggregateResult | undefined,
  error: DispatcherError | null,
): boolean => grouped && answer === undefined && error === null;

const tableTotalsOf = (
  specs: Parameters<typeof measuresOf>[0],
  answer: ListAggregateResult | undefined,
): DataTableTotals | undefined =>
  answer === undefined ? undefined : { measures: measuresOf(specs, answer.groups[0]) };

type MeasureRequest = { readonly field: string; readonly kind: string };

/** The groups and totals aggregate queries plus a refresh that reloads both. */
function useAggregateQueries(args: {
  readonly queryType: string;
  readonly base: Readonly<Record<string, unknown>>;
  readonly groupField: string | undefined;
  readonly measures: readonly MeasureRequest[];
  readonly paused: boolean;
  readonly calm: boolean;
}) {
  const { queryType, base, groupField, measures, paused, calm } = args;
  const grouped = groupField !== undefined;
  const withTotals = measures.length > 0;
  const groupsPayload = useMemo(
    () => ({ ...base, aggregate: { groupBy: groupField, measures } }),
    [base, groupField, measures],
  );
  const totalsPayload = useMemo(() => ({ ...base, aggregate: { measures } }), [base, measures]);
  // Only a grouped list compares quietly; an ungrouped one still needs its totals to follow live signals.
  const quiet = calm && grouped;
  const groupsQuery = useQuery<unknown>(queryType, groupsPayload, {
    live: !quiet,
    enabled: grouped && !paused,
  });
  const totalsQuery = useQuery<unknown>(queryType, totalsPayload, {
    live: !quiet,
    enabled: withTotals && !paused,
  });

  const [refreshNonce, setRefreshNonce] = useState(0);
  const refetchGroups = groupsQuery.refetch;
  const refetchTotals = totalsQuery.refetch;
  const refresh = useCallback(() => setRefreshNonce((n) => n + 1), []);
  useEffect(() => {
    // skip: the mount fetch already covers the first nonce
    if (refreshNonce === 0) return;
    if (grouped) void refetchGroups();
    if (withTotals) void refetchTotals();
  }, [refreshNonce, grouped, withTotals, refetchGroups, refetchTotals]);

  return {
    groupsAnswer: grouped ? aggregateOf(groupsQuery.data) : undefined,
    totalsAnswer: withTotals ? aggregateOf(totalsQuery.data) : undefined,
    groupsError: grouped ? groupsQuery.error : null,
    groupsPayload,
    totalsPayload: withTotals ? totalsPayload : undefined,
    refresh,
    refreshNonce,
  };
}

/** Server-side grouping and totals of a list: groups are the load unit, each open
 *  and visible group pages through its own rows; nothing is summed on the client. */
export function useListAggregates({
  queryType,
  payload,
  table,
  groupField,
  pageSize,
  paging,
  translate,
  paused = false,
  calm = false,
  linkedEntities,
}: ListAggregatesArgs): ListAggregates {
  const totalSpecs = useMemo(() => table?.totals ?? [], [table?.totals]);
  const base = useMemo(() => withoutListPaging(payload), [payload]);
  const baseKey = JSON.stringify(base);
  const measures = useMemo(
    () => totalSpecs.map((total) => ({ field: total.field, kind: total.kind })),
    [totalSpecs],
  );
  const grouped = groupField !== undefined;

  const {
    groupsAnswer,
    totalsAnswer,
    groupsError,
    groupsPayload,
    totalsPayload,
    refresh,
    refreshNonce,
  } = useAggregateQueries({ queryType, base, groupField, measures, paused, calm });

  const { state, onToggle, onHeaderVisible, onLoadMore, onResult } = useGroupLoadState(
    `${groupField ?? ""}|${baseKey}`,
  );
  const active = groupField !== undefined && groupsAnswer !== undefined;
  const compare = useGroupedLiveCompare({
    queryType,
    enabled: calm && active,
    searchesIndex: payloadHasSearchTerm(payload),
    groupsPayload,
    totalsPayload,
    groupsAnswer,
    refresh,
    ...(linkedEntities !== undefined && { linkedEntities }),
  });
  const built = active
    ? buildServerGroups({
        answer: groupsAnswer.groups,
        groupField,
        declared: declaredGroupingOf(table, groupField),
        state,
        base,
        pageSize,
        paging,
        measures: totalSpecs,
        translate,
        ...(calm && { live: compare.view }),
      })
    : EMPTY_BUILD;
  const { groups, rows, requests } = built;
  const settled = calm ? compare.settle(built) : undefined;
  const recordShown = compare.record;
  useEffect(() => {
    if (calm) recordShown(built);
  });
  const resetCompare = compare.reset;
  // The reloaded answer may equal the old one: the waiting outcome must go with the click, not with the answer.
  const show = useCallback(async () => {
    resetCompare();
    refresh();
  }, [resetCompare, refresh]);
  const serverGroups = active
    ? serverGroupsOf(groupField, groups, { onToggle, onLoadMore, onHeaderVisible })
    : undefined;
  const totals = tableTotalsOf(totalSpecs, settled?.totals ?? totalsAnswer);
  const notice = noticeOf(groupsAnswer, totalsAnswer);
  const calmChanges = calmOf(settled, show, compare.error);

  return {
    grouped,
    rows,
    ...(serverGroups !== undefined && { serverGroups }),
    ...(totals !== undefined && { totals }),
    ...(notice !== undefined && { notice }),
    groupPages: {
      queryType,
      requests,
      onResult,
      refreshNonce,
      resetKey: state.resetKey,
      live: !calm,
    },
    ...(calmChanges !== undefined && { calm: calmChanges }),
    refresh,
    loading: isAwaitingGroups(grouped, groupsAnswer, groupsError),
    error: groupsError,
  };
}
