import { pickEmptyStateText } from "@cosmicdrift/kumiko-framework/ui-types";
import type { ReactNode } from "react";
import { type ErrorNotice, ErrorReference } from "../app/error-reference.tsx";
import { dispatcherErrorText } from "../app/write-failed-error.ts";
import type { EditRelatedListSectionViewModel, Translate } from "../headless/index.ts";
import { definedProps } from "../headless/view-model/defined-props.ts";
import type { useRelatedListRows } from "../hooks/use-related-list-rows.ts";
import type { useRelatedListState } from "../hooks/use-related-list-state.ts";
import { useTranslation } from "../i18n.tsx";
import { PageHeaderSlotAvailableProvider } from "../page-header-slot.ts";
import { usePrimitives } from "../primitives.tsx";
import { ListGroupPageBridges } from "./list-group-page-bridges.tsx";
import { RelatedHistory } from "./related-history.tsx";
import type { useRelatedListActions } from "./related-list-actions.ts";
import type { useRelatedListQuery } from "./related-list-query.ts";
import type { RelatedListSectionProps } from "./related-list-section.tsx";
import type { useRelatedListRowLook, useRelatedListTable } from "./related-list-table.ts";
import { RelatedPhotoGrid } from "./related-photo-grid.tsx";
import { RelatedTextBlocks } from "./related-text-blocks.tsx";
import { RenderEditActionButton } from "./render-edit-action-button.tsx";
import type { RenderEditAction } from "./render-edit-types.ts";
import { RenderList } from "./render-list.tsx";

function NoticeBanner({
  notice,
  testId,
}: {
  readonly notice: ErrorNotice | null;
  readonly testId: string;
}): ReactNode {
  const { Banner } = usePrimitives();
  if (notice === null) return null;
  return (
    <Banner variant="error" testId={testId}>
      {notice.message}
      <ErrorReference requestId={notice.requestId} />
    </Banner>
  );
}

function RelatedListEmptyState({
  text,
  actionButton,
  onActionError,
}: {
  readonly text: NonNullable<ReturnType<typeof pickEmptyStateText>>;
  readonly actionButton: RenderEditAction | undefined;
  readonly onActionError: (error: ErrorNotice | null) => void;
}): ReactNode {
  const { Text, Button, Dialog } = usePrimitives();
  return (
    <>
      <Text>{text.title}</Text>
      {text.description !== undefined && <Text variant="small">{text.description}</Text>}
      {actionButton !== undefined && (
        <RenderEditActionButton
          action={actionButton}
          Button={Button}
          Dialog={Dialog}
          onError={onActionError}
        />
      )}
    </>
  );
}

// The photo grid and the text blocks replace the table; undefined means the table is drawn.
function renderTilesOrBlocks({
  section,
  rows,
  emptyStateContent,
  rowActions,
  onActionError,
  insetBlocks,
  optionLabel,
}: {
  readonly optionLabel: (value: string) => string;
  readonly section: EditRelatedListSectionViewModel;
  readonly rows: readonly Readonly<Record<string, unknown>>[];
  readonly emptyStateContent: ReactNode;
  readonly rowActions: ReturnType<typeof useRelatedListActions>["rowActions"];
  readonly onActionError: (notice: ErrorNotice | null) => void;
  readonly insetBlocks: boolean;
}): { readonly node: ReactNode } | undefined {
  if (section.display === "textBlocks" && section.valueField !== undefined) {
    if (rows.length === 0) return { node: emptyStateContent };
    const fields = {
      valueField: section.valueField,
      ...definedProps(section, ["titleField", "metaField"]),
    };
    return {
      node: (
        <RelatedTextBlocks
          rows={rows}
          fields={fields}
          rowActions={rowActions}
          onActionError={onActionError}
          testId="related-text-blocks"
          inset={insetBlocks}
        />
      ),
    };
  }
  if (
    section.display === "history" &&
    section.titleField !== undefined &&
    section.valueField !== undefined
  ) {
    if (rows.length === 0) return { node: emptyStateContent };
    const fields = {
      titleField: section.titleField,
      valueField: section.valueField,
      ...definedProps(section, ["metaField", "iconByValue", "textFieldByValue"]),
    };
    return {
      node: (
        <RelatedHistory
          rows={rows}
          fields={fields}
          optionLabel={optionLabel}
          rowActions={rowActions}
          onActionError={onActionError}
        />
      ),
    };
  }
  if (section.photoGrid === undefined) return undefined;
  if (rows.length === 0) return { node: emptyStateContent };
  return {
    node: (
      <RelatedPhotoGrid
        rows={rows}
        photoGrid={section.photoGrid}
        rowActions={rowActions}
        onActionError={onActionError}
        testId="related-photo-grid"
      />
    ),
  };
}

export function RelatedListContent({
  section,
  record,
  featureName,
  translate,
  table,
  list,
  query,
  listRows,
  actions,
  rowLook,
  actionError,
  onActionError,
  hideTitle,
  framedCard,
  embedded,
  padsFramedBody,
}: Pick<
  RelatedListSectionProps,
  "section" | "record" | "featureName" | "hideTitle" | "framedCard" | "embedded"
> & {
  readonly translate: Translate;
  readonly table: ReturnType<typeof useRelatedListTable>;
  readonly list: ReturnType<typeof useRelatedListState>;
  readonly query: ReturnType<typeof useRelatedListQuery>;
  readonly listRows: ReturnType<typeof useRelatedListRows>;
  readonly actions: ReturnType<typeof useRelatedListActions>;
  readonly rowLook: ReturnType<typeof useRelatedListRowLook>;
  readonly actionError: ErrorNotice | null;
  readonly onActionError: (notice: ErrorNotice | null) => void;
  readonly padsFramedBody: boolean;
}): ReactNode {
  const { Banner } = usePrimitives();
  const t = useTranslation();
  // Banners and blocks of a framed card with padded body must not be padded a second time.
  const bannersPadded = !(framedCard === true && padsFramedBody);
  if (listRows.firstLoad) {
    return (
      <Banner padded={bannersPadded} variant="loading" testId="related-list-loading">
        {t("kumiko.widget.loading")}
      </Banner>
    );
  }
  if (listRows.error) {
    return (
      <Banner padded={bannersPadded} variant="error" testId="related-list-error">
        {dispatcherErrorText(listRows.error, translate)}
      </Banner>
    );
  }

  const emptyStateText = pickEmptyStateText(section.emptyState, record);
  const emptyStateContent =
    emptyStateText === undefined ? undefined : (
      <RelatedListEmptyState
        text={emptyStateText}
        actionButton={actions.emptyStateActionButton}
        onActionError={onActionError}
      />
    );
  const tilesOrBlocks = renderTilesOrBlocks({
    section,
    rows: listRows.rows,
    emptyStateContent,
    rowActions: actions.rowActions,
    onActionError,
    insetBlocks: framedCard !== true,
    optionLabel: (value) => {
      const key = `${table.listFeatureName ?? featureName}:entity:${table.listScreen.entity}:field:${section.titleField}:option:${value}`;
      const label = translate(key);
      return label === key ? value : label;
    },
  });
  // Without facets the blocks stand alone; with facets they go under the list's toolbar.
  const standalone = query.filterFacets.length === 0 ? tilesOrBlocks?.node : undefined;
  const { aggregates } = listRows;

  return (
    <>
      {listRows.truncated && (
        // The section has no pager; the banner says more rows exist than are shown.
        <Banner variant="info" testId="related-list-truncated">
          {translate("kumiko.list.related-list-truncated", { count: listRows.rows.length })}
        </Banner>
      )}
      <NoticeBanner notice={actionError} testId="related-list-empty-state-action-error" />
      <NoticeBanner notice={actions.cellEditError} testId="related-list-cell-edit-error" />
      <ListGroupPageBridges {...aggregates.groupPages} />
      {standalone !== undefined ? (
        standalone
      ) : (
        <PageHeaderSlotAvailableProvider value={false}>
          <RenderList
            screen={table.listScreen}
            entity={table.entity}
            rows={listRows.rows}
            featureName={table.listFeatureName ?? featureName}
            translate={translate}
            // A framed card shows the description as its subtitle, so the table must not repeat it.
            {...(section.description !== undefined &&
              framedCard !== true && { description: section.description })}
            {...(section.itemNoun !== undefined && { itemNounKey: section.itemNoun })}
            sort={list.sort}
            onSortChange={list.setSort}
            {...query.searchFilterProps}
            {...definedProps(actions, [
              "onRowClick",
              "rowActions",
              "bulk",
              "cellEditor",
              "toolbarActions",
            ])}
            {...definedProps(section, ["rowActionMode"])}
            {...(emptyStateContent !== undefined && { emptyState: emptyStateContent })}
            {...list.listTable}
            {...(section.showHeader === false && { showHeader: false as const })}
            {...(tilesOrBlocks !== undefined && { bodyOverride: tilesOrBlocks.node })}
            screenPadding={false}
            {...definedProps({ ...rowLook, ...aggregates }, [
              "rowTone",
              "rowStruck",
              "rowFill",
              "serverGroups",
              "totals",
              "notice",
            ])}
            {...(hideTitle === true && {
              scrollBody: true as const,
              chromeless: true as const,
              headerTone: "muted" as const,
              hideCountFooter: true as const,
              plainPhoneCards: true as const,
            })}
            {...((embedded === true || framedCard === true) && { chromeless: true as const })}
          />
        </PageHeaderSlotAvailableProvider>
      )}
      <RelatedListFootnote text={section.footnote} />
    </>
  );
}

function RelatedListFootnote({ text }: { readonly text: string | undefined }): ReactNode {
  const { FillContainer, Text } = usePrimitives();
  if (text === undefined) return null;
  return (
    <FillContainer testId="related-list-footnote" className="px-4 pt-2 pb-3">
      <Text variant="muted">{text}</Text>
    </FillContainer>
  );
}
