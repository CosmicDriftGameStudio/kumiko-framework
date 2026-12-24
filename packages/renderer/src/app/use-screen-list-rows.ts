import type { ListRowDecoration } from "@cosmicdrift/kumiko-framework/ui-types";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useDispatcher, useQueryHub } from "../context/dispatcher-context.tsx";
import type { Dispatcher, DispatcherError } from "../headless/index.ts";
import {
  appendUnseenRows,
  mergeFreshFirstPage,
  type RowIdOf,
  rowIdSet,
} from "../hooks/infinite-rows.ts";
import { NOTHING_WAITING, type WaitingChanges } from "../hooks/row-comparison.ts";
import type { ListAggregates } from "../hooks/use-list-aggregates.ts";
import type { ListUrlStateApi } from "../hooks/use-list-url-state.ts";
import { useOwnChangesShown } from "../hooks/use-own-changes-shown.ts";
import { useQuery } from "../hooks/use-query.ts";
import type { DataTableProps } from "../primitives.tsx";
import type { ReferenceLink } from "./list-reference-links.ts";
import { refetchAfterWrite } from "./row-actions.ts";
import { type PagedRows, pageSizeOptionsFor } from "./screen-shared.tsx";
import { type ChangedRowPatch, useChangedRowPatch } from "./use-changed-row-patch.ts";
import { useRowDecoration } from "./use-row-decoration.ts";

type Row = Readonly<Record<string, unknown>>;

const NO_ROWS: readonly Row[] = [];

type InfiniteState = {
  readonly resetKey: string;
  readonly rows: readonly Row[];
  readonly firstPageIds: ReadonlySet<unknown>;
  /** The answer that last replaced every loaded page; a re-mixed first page is none. Compared by identity, so a list visited twice never mistakes its earlier answer for the new one. */
  readonly completeAnswer: object | null;
  /** All loaded pages are being fetched again (the click on the new-data button). */
  readonly reloadingPages: boolean;
  readonly laterPagesLoaded: boolean;
  readonly nextCursor: string | null;
  readonly loadingMore: boolean;
  readonly loadMoreError: DispatcherError | null;
};

function freshInfiniteState(resetKey: string): InfiniteState {
  return {
    resetKey,
    rows: [],
    firstPageIds: new Set(),
    completeAnswer: null,
    reloadingPages: false,
    laterPagesLoaded: false,
    nextCursor: null,
    loadingMore: false,
    loadMoreError: null,
  };
}

const rowIdOfListRow: RowIdOf<Row> = (row) => row["id"];

type ReloadedPages =
  | {
      readonly ok: true;
      readonly rows: readonly Row[];
      readonly firstPageIds: ReadonlySet<unknown>;
      readonly nextCursor: string | null;
      readonly laterPagesLoaded: boolean;
    }
  | { readonly ok: false; readonly error: DispatcherError };

async function reloadLoadedInfinitePages(args: {
  readonly dispatcher: Dispatcher;
  readonly queryType: string;
  readonly payload: Readonly<Record<string, unknown>>;
  readonly targetRowCount: number;
}): Promise<ReloadedPages> {
  const { dispatcher, queryType, payload, targetRowCount } = args;
  const first = await dispatcher.query<PagedRows>(queryType, payload);
  if (!first.isSuccess) return { ok: false, error: first.error };
  const firstPageIds = rowIdSet(first.data.rows, rowIdOfListRow);
  let rows: readonly Row[] = first.data.rows;
  let nextCursor = first.data.nextCursor;
  let laterPagesLoaded = false;
  while (nextCursor !== null && rows.length < targetRowCount) {
    const page = await dispatcher.query<PagedRows>(queryType, { ...payload, cursor: nextCursor });
    if (!page.isSuccess) return { ok: false, error: page.error };
    rows = appendUnseenRows(rows, page.data.rows, rowIdOfListRow);
    nextCursor = page.data.nextCursor;
    laterPagesLoaded = true;
  }
  return { ok: true, rows, firstPageIds, nextCursor, laterPagesLoaded };
}

export type ScreenListRows = {
  readonly rows: readonly Row[];
  /** The ungrouped page answer; null while grouped or before the first answer. */
  readonly page: PagedRows | null;
  readonly firstLoad: boolean;
  readonly error: DispatcherError | null;
  readonly hasData: boolean;
  /** When the shown rows were answered; null for grouped lists and before the first answer. */
  readonly answeredAt: number | null;
  readonly retry: () => Promise<void>;
  readonly infinite?: {
    readonly onReachEnd: () => void;
    readonly loadingMore: boolean;
    readonly hasMore: boolean;
  };
  readonly refreshAfterWrite: () => Promise<void>;
  /** Changed entries only a reload shows; `count` is 0 without a notice. `showNewData` reloads. */
  readonly waiting: WaitingChanges;
  /** The list holds back changes and can show the notice; false for grouped and searched lists. */
  readonly liveNotices: boolean;
  readonly showNewData: () => Promise<void>;
};

/** The rows the server answered with and a token that changes with every complete answer. */
function answeredList(
  infinite: boolean,
  state: InfiniteState,
  data: PagedRows | null,
  answerToken: object,
) {
  return infinite
    ? { rows: state.rows, answerToken: state.completeAnswer }
    : { rows: Array.isArray(data?.rows) ? data.rows : NO_ROWS, answerToken };
}

// The hub keeps the old data reference for an identical answer, so the answer count, not the
// data, tells a new answer from the previous one. An object per answer (and per list) keeps the
// identity semantics: a list visited twice never mistakes its earlier answer for the new one.
function useAnswerToken(answerSeq: number, data: PagedRows | null, resetKey: string): object {
  const last = useRef({ answerSeq, data, resetKey, token: {} });
  if (
    last.current.answerSeq !== answerSeq ||
    last.current.data !== data ||
    last.current.resetKey !== resetKey
  ) {
    last.current = { answerSeq, data, resetKey, token: {} };
  }
  return last.current.token;
}

const withTotal = (page: PagedRows | null, total: number | undefined): PagedRows | null =>
  page === null || total === undefined ? page : { ...page, total };

const heldByGroups = (
  { calm }: ListAggregates,
  reload: () => Promise<void>,
): Pick<ChangedRowPatch, "waiting" | "showNewData" | "error"> =>
  calm === undefined
    ? { waiting: NOTHING_WAITING, showNewData: reload, error: null }
    : { waiting: calm.waiting, showNewData: calm.show, error: calm.error };

const isFirstLoad = (restoring: boolean, loading: boolean, data: PagedRows | null): boolean =>
  restoring || (loading && data === null);

const pageErrorOf = (
  queryError: DispatcherError | null,
  loadMoreError: DispatcherError | null,
  compareError: DispatcherError | null,
): DispatcherError | null => queryError ?? loadMoreError ?? compareError;

const isAnswerPending = (loading: boolean, state: InfiniteState): boolean =>
  loading || state.loadingMore || state.reloadingPages;

/** Rows of a URL-backed list screen: one page, accumulated infinite pages, or the
 *  loaded rows of the open server groups. `payload` carries no cursor. */
export function useScreenListRows({
  queryType,
  payload,
  infinite,
  aggregates,
  rowDecoration,
  restoring = false,
  patchEntityName,
  calmLive = false,
  referenceLinks,
}: {
  readonly queryType: string;
  readonly payload: Readonly<Record<string, unknown>>;
  readonly infinite: boolean;
  readonly aggregates: ListAggregates;
  readonly rowDecoration?: ListRowDecoration | undefined;
  readonly restoring?: boolean;
  /** Entity of an entityList: live signals then swap changed rows instead of reloading the page. */
  readonly patchEntityName?: string | undefined;
  /** A list without an entity (projection) still holds changes back and compares. */
  readonly calmLive?: boolean;
  /** Columns that name records of other entities: renaming one re-asks the rows that show it. */
  readonly referenceLinks?: readonly ReferenceLink[];
}): ScreenListRows {
  const { grouped, refresh: refreshAggregates } = aggregates;
  const dispatcher = useDispatcher();
  const resetKey = JSON.stringify(payload);
  const [infiniteState, setInfiniteState] = useState(() => freshInfiniteState(resetKey));
  const state = infiniteState.resetKey === resetKey ? infiniteState : freshInfiniteState(resetKey);
  if (infiniteState.resetKey !== resetKey) setInfiniteState(state);
  const infiniteStateRef = useRef(state);
  infiniteStateRef.current = state;
  const loadMoreInFlight = useRef(false);
  const reloadingPagesKey = useRef<string | null>(null);

  const readsOwnRows = !grouped && !restoring;
  const patchesRows = readsOwnRows && (patchEntityName !== undefined || calmLive);
  const rowsQuery = useQuery<PagedRows>(queryType, payload, {
    live: !patchesRows,
    enabled: readsOwnRows,
    trackAnswers: true,
  });
  const { data, loading, refetch, answerSeq } = rowsQuery;
  const queryHub = useQueryHub();
  const resetKeyRef = useRef(resetKey);
  resetKeyRef.current = resetKey;
  const payloadRef = useRef(payload);
  payloadRef.current = payload;

  const lastDataRef = useRef<PagedRows | null>(null);
  const lastAnswerSeqRef = useRef(0);
  useEffect(() => {
    // skip: only an answer of an infinite list is merged; seq 0 is the previous key's data still on show
    if (!infinite || data === null || answerSeq === 0) return;
    const sameAnswerAgain = data === lastDataRef.current;
    // skip: neither new data nor a new answer
    if (sameAnswerAgain && answerSeq === lastAnswerSeqRef.current) return;
    lastDataRef.current = data;
    lastAnswerSeqRef.current = answerSeq;
    setInfiniteState((current) => {
      if (current.resetKey !== resetKey) return current;
      if (!current.laterPagesLoaded) {
        return {
          ...current,
          rows: sameAnswerAgain ? current.rows : data.rows,
          firstPageIds: sameAnswerAgain
            ? current.firstPageIds
            : rowIdSet(data.rows, rowIdOfListRow),
          // A fresh object per complete answer: an identical reload still clears the "new data" notice.
          completeAnswer: { answer: data, answerSeq },
          nextCursor: data.nextCursor,
        };
      }
      // skip: an identical first page changes nothing in the merged rows
      if (sameAnswerAgain) return current;
      return {
        ...current,
        rows: mergeFreshFirstPage({
          loadedRows: current.rows,
          previousFirstPageIds: current.firstPageIds,
          freshFirstPage: data.rows,
          freshPageHasNextPage: data.nextCursor !== null,
          rowIdOf: rowIdOfListRow,
        }),
        firstPageIds: rowIdSet(data.rows, rowIdOfListRow),
      };
    });
  }, [data, answerSeq, infinite, resetKey]);

  const onReachEnd = useCallback(() => {
    const cursor = state.nextCursor;
    // skip: a page is already loading or the last page is loaded
    if (!infinite || loadMoreInFlight.current || cursor === null) return;
    loadMoreInFlight.current = true;
    const requestKey = resetKey;
    setInfiniteState((current) =>
      current.resetKey === requestKey
        ? { ...current, loadingMore: true, loadMoreError: null }
        : current,
    );
    const loadNextPage = async (): Promise<void> => {
      try {
        const result = await dispatcher.query<PagedRows>(queryType, { ...payload, cursor });
        setInfiniteState((c) => {
          if (c.resetKey !== requestKey) return c;
          if (!result.isSuccess) return { ...c, loadingMore: false, loadMoreError: result.error };
          return {
            ...c,
            rows: appendUnseenRows(c.rows, result.data.rows, rowIdOfListRow),
            nextCursor: result.data.nextCursor,
            laterPagesLoaded: true,
            loadingMore: false,
          };
        });
      } finally {
        loadMoreInFlight.current = false;
      }
    };
    void loadNextPage();
  }, [infinite, state.nextCursor, resetKey, dispatcher, queryType, payload]);

  // True when the loaded pages of an infinite list were reloaded and the payload is still current.
  const reloadLoadedPages = useCallback(async (): Promise<boolean> => {
    if (!infinite || !infiniteStateRef.current.laterPagesLoaded || loadMoreInFlight.current) {
      return false;
    }
    refreshAggregates();
    loadMoreInFlight.current = true;
    const requestKey = resetKeyRef.current;
    reloadingPagesKey.current = requestKey;
    setInfiniteState((current) =>
      current.resetKey === requestKey ? { ...current, reloadingPages: true } : current,
    );
    try {
      const reloaded = await reloadLoadedInfinitePages({
        dispatcher,
        queryType,
        payload: payloadRef.current,
        targetRowCount: infiniteStateRef.current.rows.length,
      });
      setInfiniteState((current) => {
        if (current.resetKey !== requestKey) return current;
        if (!reloaded.ok) return { ...current, loadMoreError: reloaded.error };
        return {
          ...current,
          rows: reloaded.rows,
          firstPageIds: reloaded.firstPageIds,
          completeAnswer: reloaded,
          nextCursor: reloaded.nextCursor,
          laterPagesLoaded: reloaded.laterPagesLoaded,
          loadMoreError: null,
        };
      });
    } finally {
      loadMoreInFlight.current = false;
      if (reloadingPagesKey.current === requestKey) reloadingPagesKey.current = null;
      setInfiniteState((current) =>
        current.resetKey === requestKey ? { ...current, reloadingPages: false } : current,
      );
    }
    return resetKeyRef.current === requestKey;
  }, [infinite, dispatcher, queryType, refreshAggregates]);

  const refreshAfterWrite = useCallback(async () => {
    // skip: grouped rows reload through the aggregates refresh
    if (grouped) {
      refreshAggregates();
      return;
    }
    // No await without later pages: the hub reload has to start in the caller's pass.
    if (infiniteStateRef.current.laterPagesLoaded && (await reloadLoadedPages())) return;
    // A write can outlive the click render, so reload what is mounted when it completes: the key
    // shown now, the totals query and every other query of this type (a panel beside the list).
    await refetchAfterWrite(() => queryHub.reloadType(queryType));
  }, [refreshAggregates, grouped, reloadLoadedPages, queryType, queryHub]);

  const reloadAfterPageKey = useRef<string | null>(null);
  const reloadAll = useCallback(async () => {
    // skip: a page is on its way, the effect below reloads once it is part of the list
    if (infiniteStateRef.current.loadingMore) {
      reloadAfterPageKey.current = resetKeyRef.current;
      return;
    }
    // skip: every loaded page of this list is already being reloaded, a second click would only refetch page one beside it
    if (reloadingPagesKey.current === resetKeyRef.current) return;
    if (!(await reloadLoadedPages())) await refetch();
  }, [reloadLoadedPages, refetch]);
  useEffect(() => {
    // skip: no click is waiting, or its page is still loading
    if (reloadAfterPageKey.current === null || state.loadingMore) return;
    const clickedOnThisList = reloadAfterPageKey.current === resetKey;
    reloadAfterPageKey.current = null;
    if (clickedOnThisList) void reloadAll();
  }, [state.loadingMore, resetKey, reloadAll]);

  const retry = useCallback(async () => {
    if (grouped) {
      refreshAggregates();
      return;
    }
    setInfiniteState((current) =>
      current.resetKey === resetKey ? { ...current, loadMoreError: null } : current,
    );
    await refetch();
  }, [grouped, refreshAggregates, resetKey, refetch]);

  const answerTokenOfPage = useAnswerToken(answerSeq, data, resetKey);
  const answered = answeredList(infinite, state, data, answerTokenOfPage);
  const patch = useChangedRowPatch({
    queryType,
    payload,
    resetKey,
    ...answered,
    pageLoading: isAnswerPending(loading, state),
    entityName: patchEntityName,
    ...(referenceLinks !== undefined && { referenceLinks }),
    enabled: patchesRows,
    infinite,
    allLoaded: state.nextCursor === null,
    reloadFirstPage: refetch,
    reload: reloadAll,
  });
  const loadedRows = grouped ? aggregates.rows : patch.rows;
  const pageWithPatchedTotal = useMemo(() => withTotal(data, patch.total), [data, patch.total]);
  // Grouped rows are rebuilt on every render, so only a group refresh counts as a new answer.
  const answerToken = grouped ? aggregates.groupPages.refreshNonce : loadedRows;
  const rows = useRowDecoration(rowDecoration, loadedRows, answerToken, resetKey, {
    trackSwaps: !grouped,
    unshownChanges: patch.unshownChanges,
  });

  const held = grouped ? heldByGroups(aggregates, reloadAll) : patch;
  const { showNewData } = held;
  const waiting = useOwnChangesShown(queryType, held.waiting, showNewData);

  if (grouped) {
    return {
      rows,
      page: null,
      firstLoad: aggregates.loading,
      error: aggregates.error ?? held.error,
      hasData: aggregates.serverGroups !== undefined,
      answeredAt: null,
      retry,
      refreshAfterWrite,
      waiting,
      liveNotices: aggregates.calm !== undefined,
      showNewData,
    };
  }
  return {
    rows,
    page: pageWithPatchedTotal,
    firstLoad: isFirstLoad(restoring, loading, data),
    error: pageErrorOf(rowsQuery.error, infinite ? state.loadMoreError : null, patch.error),
    hasData: data !== null,
    answeredAt: rowsQuery.answeredAt,
    retry,
    ...(infinite && {
      infinite: {
        onReachEnd,
        loadingMore: state.loadingMore,
        hasMore: state.nextCursor !== null,
      },
    }),
    refreshAfterWrite,
    waiting,
    liveNotices: patchesRows,
    showNewData,
  };
}

/** Pager props for `pagination: "pages"`; none until the server total arrives. */
export function listPager(args: {
  readonly usePager: boolean;
  readonly page: PagedRows | null;
  readonly limit: number;
  readonly urlState: Pick<ListUrlStateApi, "page" | "setPage" | "setPageSize">;
}): DataTableProps["pager"] {
  const { usePager, page, limit, urlState } = args;
  const total = page?.total;
  if (!usePager || total === undefined) return undefined;
  return {
    page: urlState.page,
    limit,
    total,
    onPageChange: urlState.setPage,
    pageSizeOptions: pageSizeOptionsFor(limit),
    onPageSizeChange: urlState.setPageSize,
  };
}
