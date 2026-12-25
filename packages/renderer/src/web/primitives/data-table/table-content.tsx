import type { ReactNode } from "react";
import { fitsShortPage } from "../../../headless/pager-range.ts";
import { cn } from "../../lib/cn.ts";
import { InfiniteSentinel, Pager } from "../pager.tsx";
import { CARD_SURFACE_CLASS, hasSeparateCardRows, isInsideCardFrame } from "./card-frame.ts";
import { renderCardsView } from "./card-view.tsx";
import { ListFootnote } from "./list-footnote.tsx";
import { renderEmptyBlock } from "./row-render-parts.tsx";
import { DataTableFooter } from "./table-footer.tsx";
import { renderTableView } from "./table-view.tsx";
import type { DataTableModel } from "./use-data-table-state.ts";

// The pager renders below the table whenever the query found rows, also on a page that came
// back empty, so the user can page back. With a total of zero there is no page to reach, so an
// empty list shows only its empty block.
// Incompatible with infinite scroll: the caller sets either pager OR onReachEnd.
function renderPager(m: DataTableModel): ReactNode {
  const { pager, serverGroups, testId } = m;
  if (pager === undefined || serverGroups !== undefined || pager.total === 0) return undefined;
  if (fitsShortPage(pager)) return undefined;
  return (
    <Pager
      page={pager.page}
      limit={pager.limit}
      total={pager.total}
      onPageChange={pager.onPageChange}
      {...(pager.pageSizeOptions !== undefined && { pageSizeOptions: pager.pageSizeOptions })}
      {...(pager.onPageSizeChange !== undefined && { onPageSizeChange: pager.onPageSizeChange })}
      testId={testId !== undefined ? `${testId}-pager` : "render-list-pager"}
      pinned={m.fillsHeight || isInsideCardFrame(m)}
      plain={m.isNarrow && hasSeparateCardRows(m)}
    />
  );
}

function renderSentinel(m: DataTableModel, pagerElement: ReactNode): ReactNode {
  const { onReachEnd, serverGroups, testId } = m;
  if (pagerElement !== undefined || onReachEnd === undefined || serverGroups !== undefined) {
    return undefined;
  }
  return (
    <InfiniteSentinel
      onReachEnd={onReachEnd}
      loadingMore={m.loadingMore === true}
      hasMore={m.hasMore !== false}
      rowsCount={m.rows.length}
      testId={testId !== undefined ? `${testId}-sentinel` : "render-list-sentinel"}
    />
  );
}

function renderTableBodyContent(m: DataTableModel): ReactNode {
  if (m.isEmpty) return renderEmptyBlock(m);
  return m.isNarrow ? renderCardsView(m) : renderTableView(m);
}

function showsCountFooter(m: DataTableModel): boolean {
  if (m.pager !== undefined && fitsShortPage(m.pager)) return false;
  return m.fillsHeight && m.hideCountFooter !== true && !m.isEmpty;
}

// Inside the frame the note stays on the card, under the pager; a fill-height card would otherwise push
// a note below it out of the viewport. A full-bleed fill-height table has no padded parent, so the note
// takes the pager's inset.
function footnoteClass(m: DataTableModel, framed: boolean): string | undefined {
  if (framed) return "shrink-0 px-4 pt-2 pb-3";
  return m.fillsHeight ? "shrink-0 bg-card pl-4 pr-2 pb-3 md:px-6" : undefined;
}

function renderFootnote(m: DataTableModel, framed: boolean): ReactNode {
  if (m.footnote === undefined) return undefined;
  return <ListFootnote text={m.footnote} className={footnoteClass(m, framed)} />;
}

export function renderTableContent(m: DataTableModel): ReactNode {
  const { testId, itemNoun, serverGroups } = m;
  const tableContent = renderTableBodyContent(m);
  const pagerElement = renderPager(m);
  const sentinelElement = renderSentinel(m, pagerElement);
  // An empty list is only the dashed empty block, with no card frame around it.
  const framed = isInsideCardFrame(m) && !m.isEmpty;

  // With scrollBody the footer (pager, else the entry count) sits OUTSIDE the
  // scroll surface so it stays put at any row count; the infinite sentinel
  // stays INSIDE, or it would never intersect the scrollport. `relative`: absolutely placed
  // sr-only cell labels would otherwise escape the scrollport and widen the whole page.
  const content = m.fillsHeight ? (
    <div
      data-testid={testId !== undefined ? `${testId}-scroll` : "render-list-scroll"}
      className={cn(
        "relative min-h-0 flex-1 overflow-auto bg-card",
        !framed && "border-t border-border",
      )}
    >
      {tableContent}
      {sentinelElement}
    </div>
  ) : (
    <>
      {tableContent}
      {sentinelElement}
    </>
  );
  const footer =
    pagerElement ??
    // An empty list already says so in its empty block; "0 entries" under it would repeat it.
    (showsCountFooter(m) ? (
      <DataTableFooter
        count={serverGroups?.totalCount ?? m.rows.length}
        {...(itemNoun !== undefined && { itemNoun })}
        testId={testId !== undefined ? `${testId}-footer` : "render-list-footer"}
      />
    ) : undefined);

  // Frame card: content and footer share one bordered card. A fill-height card is as tall as
  // its rows and shrinks into the scroll container; the 24px sides match the toolbar's inset.
  const footnote = renderFootnote(m, framed);
  return (
    <>
      {m.selection.bar}
      {framed ? (
        <div
          data-testid={testId !== undefined ? `${testId}-frame` : "render-list-frame"}
          className={cn(
            CARD_SURFACE_CLASS,
            "overflow-hidden",
            m.fillsHeight && "mx-6 mb-6 flex min-h-0 flex-col",
          )}
        >
          {content}
          {footer}
          {footnote}
        </div>
      ) : (
        <>
          {content}
          {footer}
          {footnote}
        </>
      )}
    </>
  );
}
