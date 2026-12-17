import type { ListAggregateGroup } from "@cosmicdrift/kumiko-types/list-aggregate-types";
import {
  type ListTableGrouping,
  relatedListGroupHeaderLabel,
  relatedListGroupKey,
} from "@cosmicdrift/kumiko-types/screen";
import type { DataTableMeasure, DataTableServerGroup } from "../data-table-aggregate-types.ts";
import { rendererWarn } from "../dev-console.ts";
import type { Translate } from "../headless/index.ts";
import {
  groupPageKey,
  groupPagePayload,
  type ListGroupPageRequest,
  type ListGroupPageResult,
  type ListGroupPaging,
  loadedGroupPages,
} from "./list-group-pages.ts";
import { MAX_PATCHED_ROWS } from "./row-comparison.ts";

export type GroupLoadState = {
  readonly resetKey: string;
  readonly toggled: ReadonlySet<string>;
  readonly visible: ReadonlySet<string>;
  readonly requestedPages: ReadonlyMap<string, number>;
  readonly results: ReadonlyMap<string, ListGroupPageResult>;
};

export type MeasureSpec = { readonly field: string; readonly kind: DataTableMeasure["kind"] };

type Row = Readonly<Record<string, unknown>>;

/** A row shown in place of the loaded one `replaced`; void once a newer answer brings another row object. */
export type RowSwap = { readonly replaced: Row; readonly row: Row };

/** What a quiet comparison learned, as far as it may already show. */
export type GroupLiveView = {
  readonly freshGroups: ReadonlyMap<string, ListAggregateGroup>;
  /** First-page rows of each open group at the comparison: while those rows stand, the group keeps its old numbers. */
  readonly heldFirstPages: ReadonlyMap<string, readonly Row[]>;
  readonly swaps: ReadonlyMap<unknown, RowSwap>;
};

/** One request per open group: its loaded range, asked afresh in a single page. */
export type GroupCompareTarget = {
  readonly groupKey: string;
  readonly group: ListAggregateGroup;
  readonly payload: Readonly<Record<string, unknown>>;
  readonly limit: number;
  readonly loadedRows: readonly Row[];
  readonly shownRows: readonly Row[];
  readonly firstPageRows: readonly Row[];
};

export function freshLoadState(resetKey: string): GroupLoadState {
  return {
    resetKey,
    toggled: new Set(),
    visible: new Set(),
    requestedPages: new Map(),
    results: new Map(),
  };
}

export function measuresOf(
  totals: readonly MeasureSpec[],
  group: ListAggregateGroup | undefined,
): DataTableMeasure[] {
  return totals.map((total, index) => ({
    field: total.field,
    kind: total.kind,
    value: group?.measures[index] ?? null,
  }));
}

type ServerGroupsInput = {
  readonly answer: readonly ListAggregateGroup[];
  readonly groupField: string;
  /** The declared grouping, only when the active field is the declared one. */
  readonly declared: ListTableGrouping | undefined;
  readonly state: GroupLoadState;
  readonly base: Readonly<Record<string, unknown>>;
  readonly pageSize: number;
  readonly paging: ListGroupPaging;
  readonly measures: readonly MeasureSpec[];
  readonly translate: Translate;
  /** Set on a list that holds back live changes; also makes the build report its compare targets. */
  readonly live?: GroupLiveView | undefined;
};

export type ServerGroupsBuild = {
  readonly groups: DataTableServerGroup[];
  readonly rows: Row[];
  readonly requests: ListGroupPageRequest[];
  readonly targets?: GroupCompareTarget[];
};

function startsCollapsed(declared: ListTableGrouping | undefined, key: string): boolean {
  return (
    declared?.collapsedWhen !== undefined && key === relatedListGroupKey(declared.collapsedWhen)
  );
}

// Groupings declared before the dateField/{lastDate} placeholder was removed still carry it in app texts.
const REMOVED_LAST_DATE_PLACEHOLDER = "{lastDate}";
const warnedRemovedPlaceholderKeys = new Set<string>();

function withoutRemovedPlaceholder(text: string, labelKey: string): string {
  if (!text.includes(REMOVED_LAST_DATE_PLACEHOLDER)) return text;
  if (!warnedRemovedPlaceholderKeys.has(labelKey)) {
    warnedRemovedPlaceholderKeys.add(labelKey);
    rendererWarn(
      `[kumiko] Translation "${labelKey}" uses ${REMOVED_LAST_DATE_PLACEHOLDER}, which grouping no longer provides; use a max measure in table.totals instead.`,
    );
  }
  return text.replaceAll(REMOVED_LAST_DATE_PLACEHOLDER, "").trim();
}

function headerLabel(
  input: ServerGroupsInput,
  key: string,
  group: ListAggregateGroup,
): string | undefined {
  const serverLabel = group.label ?? undefined;
  const labelKey =
    input.declared === undefined ? undefined : relatedListGroupHeaderLabel(input.declared, key);
  if (labelKey === undefined) return serverLabel;
  return withoutRemovedPlaceholder(
    input.translate(labelKey, { count: group.count, value: serverLabel ?? key }),
    labelKey,
  );
}

function pageRequests(
  input: ServerGroupsInput,
  group: ListAggregateGroup,
  key: string,
  pages: readonly ListGroupPageResult[],
  requestedPages: number,
): ListGroupPageRequest[] {
  const requests: ListGroupPageRequest[] = [];
  for (let pageIndex = 0; pageIndex < requestedPages; pageIndex++) {
    const cursor = pageIndex === 0 ? undefined : (pages[pageIndex - 1]?.nextCursor ?? undefined);
    // skip: a cursor page waits for the page before it
    if (input.paging === "cursor" && pageIndex > 0 && cursor === undefined) break;
    requests.push({
      pageKey: groupPageKey(key, pageIndex),
      payload: groupPagePayload({
        base: input.base,
        groupField: input.groupField,
        groupValue: group.key,
        pageSize: input.pageSize,
        pageIndex,
        paging: input.paging,
        cursor,
      }),
    });
  }
  return requests;
}

function hasMoreRows(
  paging: ListGroupPaging,
  loaded: number,
  count: number,
  lastPage: ListGroupPageResult | undefined,
): boolean {
  return loaded < count && (paging === "offset" || lastPage?.nextCursor !== null);
}

function swappedRow(swaps: GroupLiveView["swaps"], row: Row): Row {
  const swap = swaps.get(row["id"]);
  return swap !== undefined && swap.replaced === row ? swap.row : row;
}

function compareTargetOf(
  group: ListAggregateGroup,
  key: string,
  firstRequest: ListGroupPageRequest,
  rows: { readonly loaded: readonly Row[]; readonly shown: readonly Row[] },
  firstPageRows: readonly Row[],
  hasMore: boolean,
): GroupCompareTarget {
  const limit = Math.min(Math.max(rows.shown.length + (hasMore ? 0 : 1), 1), MAX_PATCHED_ROWS);
  return {
    groupKey: key,
    group,
    payload: { ...firstRequest.payload, limit },
    limit,
    loadedRows: rows.loaded,
    shownRows: rows.shown,
    firstPageRows,
  };
}

// A group whose rows stand since the last comparison shows its old numbers with them; any other shows the newest.
function groupToShow(
  live: GroupLiveView | undefined,
  key: string,
  group: ListAggregateGroup,
  firstPage: ListGroupPageResult | undefined,
): ListAggregateGroup {
  if (live === undefined) return group;
  const holdsOld = firstPage !== undefined && live.heldFirstPages.get(key) === firstPage.rows;
  return holdsOld ? group : (live.freshGroups.get(key) ?? group);
}

function buildGroup(input: ServerGroupsInput, group: ListAggregateGroup, into: ServerGroupsBuild) {
  const { state, live } = input;
  const key = relatedListGroupKey(group.key);
  const collapsed = startsCollapsed(input.declared, key) !== state.toggled.has(key);
  const requestedPages = state.requestedPages.get(key) ?? 1;
  const pages = collapsed ? [] : loadedGroupPages(state.results, key, requestedPages);
  const loadsRows = !collapsed && state.visible.has(key);
  const groupRequests = loadsRows ? pageRequests(input, group, key, pages, requestedPages) : [];
  into.requests.push(...groupRequests);
  const loadedRows = pages.flatMap((page) => page.rows);
  const groupRows =
    live === undefined ? loadedRows : loadedRows.map((row) => swappedRow(live.swaps, row));
  into.rows.push(...groupRows);
  const firstPage = pages[0];
  const shown = groupToShow(live, key, group, firstPage);
  const label = headerLabel(input, key, shown);
  const hasMore = hasMoreRows(input.paging, groupRows.length, shown.count, pages[pages.length - 1]);
  const firstRequest = groupRequests[0];
  if (into.targets !== undefined && firstPage !== undefined && firstRequest !== undefined) {
    into.targets.push(
      compareTargetOf(
        group,
        key,
        firstRequest,
        { loaded: loadedRows, shown: groupRows },
        firstPage.rows,
        hasMore,
      ),
    );
  }
  into.groups.push({
    key,
    value: group.key,
    ...(label !== undefined && { label }),
    count: shown.count,
    measures: measuresOf(input.measures, shown),
    collapsed,
    rowCount: groupRows.length,
    hasMore,
    loading: loadsRows && (pages.length < requestedPages || pages.some((page) => page.loading)),
  });
}

/** Header entries, loaded rows and the page requests of the open, visible groups. */
export function buildServerGroups(input: ServerGroupsInput): ServerGroupsBuild {
  const build: ServerGroupsBuild = {
    groups: [],
    rows: [],
    requests: [],
    ...(input.live !== undefined && { targets: [] }),
  };
  for (const group of input.answer) buildGroup(input, group, build);
  return build;
}
