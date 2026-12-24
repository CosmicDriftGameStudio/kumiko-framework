import { type ReactNode, useState } from "react";
import { ArrangeProvider, useArrange, useArrangeParentId } from "../app/arrange-context.tsx";
import { useReportDroppedToolbarActions } from "../app/dropped-toolbar-actions.ts";
import type { ErrorNotice } from "../app/error-reference.tsx";
import { useNav } from "../app/nav.tsx";
import { ReferenceFacetBridges } from "../app/reference-facet-bridge.tsx";
import { useUrlDownloader } from "../app/text-file-saver-context.tsx";
import type {
  EditRelatedListSectionViewModel,
  EditSectionViewModel,
  Translate,
} from "../headless/index.ts";
import { useRelatedListRows } from "../hooks/use-related-list-rows.ts";
import { useRelatedListState } from "../hooks/use-related-list-state.ts";
import { useOptionalLocale, useTranslation } from "../i18n.tsx";
import { type OpenRelatedListDrawer, useRelatedListActions } from "./related-list-actions.ts";
import { RelatedListContent } from "./related-list-content.tsx";
import { RelatedListFrame } from "./related-list-frame.tsx";
import { useRelatedListQuery } from "./related-list-query.ts";
import { useRelatedListRowLook, useRelatedListTable } from "./related-list-table.ts";

export type RelatedListSectionProps = {
  readonly section: EditRelatedListSectionViewModel & Pick<EditSectionViewModel, "titleOnNarrow">;
  readonly parentId: string;
  /** The enclosing projectionDetail's own record (the "Akte") — evaluates
   *  toolbarActions' `visible`/`params` (RelatedListToolbarAction), the same
   *  record header actions already use. */
  readonly record: Readonly<Record<string, unknown>>;
  readonly featureName: string;
  readonly translate?: Translate;
  readonly hideTitle?: boolean;
  /** The stacked section title is a small uppercase label. */
  readonly labelTitle?: boolean;
  /** The stacked section has no title (the tab label above it says the same). */
  readonly omitTitle?: boolean;
  /** Opens a drawer-kind rowAction. Supplied by the parent
   *  (ProjectionDetailBody), which owns schema + the actual Drawer render —
   *  this component only ever invokes the callback. */
  readonly onOpenDrawer?: OpenRelatedListDrawer;
  /** section.actions, already resolved into buttons by the caller —
   *  rendered in the Section's title row. Not rendered with `hideTitle`:
   *  that branch of `RelatedListFrame` uses `FillContainer`, which has no title
   *  row to render actions into. */
  readonly actions?: ReactNode;
  /** DOM id the "on this page" navigation scrolls to. */
  readonly anchorId?: string;
  /** Mounted inside a host row (entityList `expandableRow`): unframed, in
   *  document flow (no Section card, no scrollBody), with its own title row
   *  carrying `actions`. */
  readonly embedded?: boolean;
  /** projectionDetail `sectionStyle: "cards"`: the table sits in a framed card whose header carries title and `actions`. */
  readonly framedCard?: boolean;
  /** Runs after this section's own refetch once a write action (row action,
   *  toolbar action, emptyState action) succeeded — lets a host reload data
   *  the write also changed. */
  readonly onAfterWrite?: () => unknown;
  /** A change (not the mount) refetches the rows in place, keeping local
   *  sort/search/filter state — the host's record changed without a remount. */
  readonly refreshToken?: number;
};

export function RelatedListSection(props: RelatedListSectionProps): ReactNode {
  const { section, parentId, record, featureName, translate } = props;
  const { onOpenDrawer, onAfterWrite, refreshToken } = props;
  const [emptyStateActionError, setEmptyStateActionError] = useState<ErrorNotice | null>(null);
  const t = useTranslation();
  const effectiveTranslate = translate ?? t;
  const locale = useOptionalLocale();
  const rowLook = useRelatedListRowLook(section);
  const nav = useNav();
  // A sorted, searched, filtered or grouped list does not show the stored order, so its rows stay put.
  const arrangeApi = useArrange();
  const arrangeParentId = useArrangeParentId();
  const table = useRelatedListTable(section, featureName);

  // Local state, not URL state: a section `id` is optional, so there is no
  // stable URL key to namespace against — the section's sort is local for the
  // same reason. With `table.rememberState` the state is seeded from and written back to
  // the list-state store instead, so it survives a reload.
  const list = useRelatedListState(section, nav.route?.screenId);
  const query = useRelatedListQuery(section, list, {
    translate: effectiveTranslate,
    featureName,
    record,
    parentId,
  });
  const downloadUrl = useUrlDownloader();
  const isFiltered = Object.values(list.filters).some((values) => values.length > 0);
  useReportDroppedToolbarActions(
    section.toolbarActions?.filter((action) => action.kind !== "exportCsv"),
    { saveTextFile: undefined, downloadUrl },
  );

  const listRows = useRelatedListRows({
    section,
    fields: table.entity.fields,
    payload: query.payload,
    groupField: list.groupField,
    sort: list.sort,
    locale,
    refreshToken,
    onAfterWrite,
    translate: effectiveTranslate,
  });
  const sectionActions = useRelatedListActions({
    section,
    parentId,
    record,
    translate: effectiveTranslate,
    table,
    payload: query.payload,
    refetch: listRows.refetchSelfAndHost,
    onOpenDrawer,
  });

  // A framed card with photo grid or text blocks pads its body, so the facet toolbar sits inside
  // the card edge like the grid.
  const padsFramedBody =
    section.photoGrid !== undefined ||
    (section.display === "textBlocks" && section.valueField !== undefined);

  return (
    <RelatedListFrame
      {...props}
      rows={listRows.rows}
      translate={effectiveTranslate}
      bridges={
        <ReferenceFacetBridges
          specs={query.facetSpecs}
          selected={list.filters}
          onState={query.handleFacetOptions}
        />
      }
      content={
        <ArrangeProvider
          api={
            // Behind the last loaded row are more: a drop there would land at the end of all of them.
            list.atDefault && !isFiltered && list.groupField === undefined && !listRows.truncated
              ? arrangeApi
              : undefined
          }
          parentId={arrangeParentId}
        >
          <RelatedListContent
            {...props}
            translate={effectiveTranslate}
            table={table}
            list={list}
            query={query}
            listRows={listRows}
            actions={sectionActions}
            rowLook={rowLook}
            actionError={emptyStateActionError}
            onActionError={setEmptyStateActionError}
            padsFramedBody={padsFramedBody}
          />
        </ArrangeProvider>
      }
      shownCount={
        listRows.hasData
          ? (listRows.aggregates.serverGroups?.totalCount ?? listRows.rows.length)
          : undefined
      }
      padsFramedBody={padsFramedBody}
    />
  );
}
