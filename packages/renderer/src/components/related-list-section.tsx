import type {
  EntityDefinition,
  EntityListScreenDefinition,
  RelatedListRowTone,
  RowActionDrawer,
} from "@cosmicdrift/kumiko-framework/ui-types";
import {
  evalFieldCondition,
  normalizeListColumn,
  parseRefTarget,
  pickEmptyStateText,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { type ReactNode, useCallback, useMemo, useState } from "react";
import { useAppFeatures } from "../app/app-features-context.tsx";
import { useClientActionRuntime } from "../app/client-actions.tsx";
import { useReportDroppedToolbarActions } from "../app/dropped-toolbar-actions.ts";
import { type ErrorNotice, ErrorReference } from "../app/error-reference.tsx";
import type { FeatureSchema } from "../app/feature-schema.ts";
import { useListBulk } from "../app/list-bulk-actions.ts";
import {
  buildFilterFacets,
  buildFilterPayload,
  mergeReferenceFacetOptions,
  resolveProjectionFacetSpecs,
} from "../app/list-facets.ts";
import { useNav } from "../app/nav.tsx";
import { type SynthesizedField, valueTypeField } from "../app/projection-list-shim.ts";
import {
  ReferenceFacetBridges,
  type ReferenceFacetState,
  withReferenceFacetState,
} from "../app/reference-facet-bridge.tsx";
import { navigateWithReturnTo, useReturnHost } from "../app/return-to.tsx";
import {
  buildDefaultEditRowAction,
  buildProjectionRowActions,
  buildRecordActions,
  findRowClickAction,
  isRowActionDisabled,
  runDrawerRowAction,
  runProjectionRowNavigate,
} from "../app/row-actions.ts";
import { findEditScreenFor } from "../app/screen-access.ts";
import { useUrlDownloader } from "../app/text-file-saver-context.tsx";
import { buildProjectionToolbarActions } from "../app/toolbar-actions.ts";
import { dispatcherErrorText } from "../app/write-failed-error.ts";
import { useOptionalDispatcher } from "../context/dispatcher-context.tsx";
import { useUserRoles } from "../context/user-roles-context.tsx";
import { rendererWarn } from "../dev-console.ts";
import type {
  EditRelatedListSectionViewModel,
  EditSectionViewModel,
  ListRowViewModel,
  Translate,
} from "../headless/index.ts";
import { buildRelatedListParentPayload } from "../hooks/related-list-parent-payload.ts";
import { relatedListServerSort, useRelatedListRows } from "../hooks/use-related-list-rows.ts";
import { useRelatedListState } from "../hooks/use-related-list-state.ts";
import { useOptionalLocale, useTranslation } from "../i18n.tsx";
import { PageHeaderSlotAvailableProvider } from "../page-header-slot.ts";
import { type DataTableFacet, type DataTableProps, usePrimitives } from "../primitives.tsx";
import { cardTitleOptions } from "./card-title-options.ts";
import { ListGroupPageBridges } from "./list-group-page-bridges.tsx";
import { useRelatedListCellEditor } from "./related-list-cell-editor.ts";
import { RelatedPhotoGrid } from "./related-photo-grid.tsx";
import { RelatedTextBlocks } from "./related-text-blocks.tsx";
import { RenderEditActionButton } from "./render-edit-action-button.tsx";
import type { RenderEditAction } from "./render-edit-types.ts";
import { RenderList } from "./render-list.tsx";

type SortableCapableField = Extract<SynthesizedField, { readonly sortable?: boolean }>;

// Keyed on the type, not on key presence: most factories omit `sortable`
// from the definition, so `"sortable" in field` would drop the column flag.
const NON_SORTABLE_FIELD_TYPES: ReadonlySet<SynthesizedField["type"]> = new Set([
  "longText",
  "multiSelect",
  "embedded",
  "jsonb",
  "tz",
  "file",
  "image",
  "files",
  "images",
]);

function isSortableCapable(field: SynthesizedField): field is SortableCapableField {
  return !NON_SORTABLE_FIELD_TYPES.has(field.type);
}

const RELATED_LIST_PSEUDO_ENTITY = "__related-list__";

// Minimal EntityDefinition from the section's own columns — same shape as
// projection-list-shim's synthesizeProjectionEntity, but sortable is read
// per-column (ListColumnSpec.sortable) instead of screen-wide, since a
// relatedList section has no single Zod schema to derive it from. With a
// declared `entity`, a column naming one of its fields takes that field's
// definition, so RenderList formats it exactly like an entityList column;
// only `sortable` stays per-column. A reference the query cannot order by its
// label never sorts: the client would only have its uuid to compare.
function synthesizeRelatedListEntity(
  columns: EditRelatedListSectionViewModel["columns"],
  sourceEntity: EntityDefinition | undefined,
  serverSortFields: readonly string[],
): Pick<EntityDefinition, "fields" | "derivedFields"> {
  const fields: Record<string, SynthesizedField> = {};
  for (const col of columns) {
    const normalized = normalizeListColumn(col);
    const sourceField = sourceEntity?.fields[normalized.field];
    const sortable =
      normalized.sortable === true &&
      (sourceField?.type !== "reference" || serverSortFields.includes(normalized.field));
    fields[normalized.field] =
      sourceField === undefined
        ? valueTypeField(normalized.valueType, sortable)
        : isSortableCapable(sourceField)
          ? Object.assign({}, sourceField, { sortable })
          : sourceField;
  }
  return {
    fields,
    ...(sourceEntity?.derivedFields !== undefined && { derivedFields: sourceEntity.derivedFields }),
  };
}

type RowToneRules = RelatedListRowTone | readonly RelatedListRowTone[];

function matchingRowToneRule(
  rules: RowToneRules,
  row: ListRowViewModel,
): RelatedListRowTone | undefined {
  return [rules].flat().find((rule) => evalFieldCondition(rule, { ...row.values }));
}

function buildRowTone(rules: RowToneRules | undefined): DataTableProps["rowTone"] {
  if (rules === undefined) return undefined;
  return (row) => matchingRowToneRule(rules, row)?.tone;
}

function buildRowFill(rules: RowToneRules | undefined): DataTableProps["rowFill"] {
  if (rules === undefined || ![rules].flat().some((rule) => rule.fill === true)) return undefined;
  return (row) => matchingRowToneRule(rules, row)?.fill === true;
}

function buildRowStruck(
  rule: EditRelatedListSectionViewModel["struckWhen"],
): DataTableProps["rowStruck"] {
  if (rule === undefined) return undefined;
  return (row) => evalFieldCondition(rule, { ...row.values });
}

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

function useDefaultEditRowAction(
  rowClick: EditRelatedListSectionViewModel["rowClick"],
  appFeatures: readonly FeatureSchema[],
  userRoles: ReturnType<typeof useUserRoles>,
) {
  const editScreen = useMemo(() => {
    if (rowClick?.entity === undefined) return undefined;
    return findEditScreenFor(rowClick.entity, appFeatures, userRoles);
  }, [appFeatures, rowClick, userRoles]);
  return useMemo(
    () => buildDefaultEditRowAction(editScreen, rowClick?.idColumn ?? "id"),
    [editScreen, rowClick],
  );
}

/** The entity a related list reads from; list and label keys derive from it only when it resolves. */
function useRelatedListSource(
  entityRef: string | undefined,
  featureName: string,
  appFeatures: readonly FeatureSchema[],
): {
  readonly sourceEntity: EntityDefinition | undefined;
  readonly listFeatureName: string | undefined;
  readonly listEntityName: string | undefined;
} {
  const target = useMemo(
    () => (entityRef !== undefined ? parseRefTarget(entityRef, featureName) : undefined),
    [entityRef, featureName],
  );
  const sourceEntity =
    target !== undefined
      ? appFeatures.find((f) => f.featureName === target.featureName)?.entities[target.entityName]
      : undefined;
  return {
    sourceEntity,
    listFeatureName: sourceEntity !== undefined ? target?.featureName : undefined,
    listEntityName: sourceEntity !== undefined ? target?.entityName : undefined,
  };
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

function renderEmptyState(input: {
  readonly text: ReturnType<typeof pickEmptyStateText>;
  readonly actionButton: RenderEditAction | undefined;
  readonly onActionError: (error: ErrorNotice | null) => void;
}): ReactNode {
  const { text, ...action } = input;
  return text === undefined ? undefined : <RelatedListEmptyState text={text} {...action} />;
}

// A row-body click target comes from EITHER the legacy `rowClick` field OR
// a `rowActions` entry marked rowClick:true — the boot-validator rejects
// both being set, so this order is just a fallback, not a precedence rule.
function buildRelatedListRowClick(
  section: EditRelatedListSectionViewModel,
  nav: ReturnType<typeof useNav>,
  host: ReturnType<typeof useReturnHost>,
  onOpenDrawer: Parameters<typeof runDrawerRowAction>[1] | undefined,
  rowActionsEnabled: boolean,
): ((row: ListRowViewModel) => void) | undefined {
  const rowClick = section.rowClick;
  if (rowClick !== undefined) {
    return (row) => {
      const id = String(row.values[rowClick.idColumn ?? "id"] ?? "");
      if (id === "") return;
      navigateWithReturnTo(nav, { entity: rowClick.entity, id }, host);
    };
  }
  const rowClickAction = findRowClickAction(section.rowActions);
  if (rowClickAction === undefined) return undefined;
  // rowActionsWhen locks the drawer (write) action, so the click must not bypass it. A navigate
  // click only reads and stays; without a handler the table also stops drawing rows as links.
  if (!rowActionsEnabled && rowClickAction.kind !== "navigate") return undefined;
  return (row) => {
    if (isRowActionDisabled(rowClickAction, row)) return;
    if (rowClickAction.kind === "navigate") {
      runProjectionRowNavigate(nav, rowClickAction, row, host);
    } else if (onOpenDrawer !== undefined) {
      runDrawerRowAction(rowClickAction, onOpenDrawer, row);
    }
  };
}

function useRelatedListSearchAndFacets(
  section: EditRelatedListSectionViewModel,
  list: ReturnType<typeof useRelatedListState>,
  translate: Translate,
  featureName: string,
  record: Readonly<Record<string, unknown>>,
) {
  const { search, setSearch, filters, defaultFilters, setFilters } = list;
  const facetSpecs = useMemo(
    () => resolveProjectionFacetSpecs(section.facets, translate, featureName),
    [section.facets, translate, featureName],
  );
  const [referenceFacetOptions, setReferenceFacetOptions] = useState<
    Record<string, ReferenceFacetState>
  >({});
  const handleFacetOptions = useCallback(
    (field: string, state: ReferenceFacetState) =>
      setReferenceFacetOptions((prev) => withReferenceFacetState(prev, field, state)),
    [],
  );
  const resolvedFacetSpecs = useMemo(
    () => mergeReferenceFacetOptions(facetSpecs, referenceFacetOptions),
    [facetSpecs, referenceFacetOptions],
  );
  const filterPayload = useMemo(
    () =>
      buildFilterPayload(
        filters,
        (field) => resolvedFacetSpecs.find((spec) => spec.field === field)?.type,
      ),
    [filters, resolvedFacetSpecs],
  );
  const filterFacets = useMemo<DataTableFacet[]>(
    () => buildFilterFacets(resolvedFacetSpecs, record),
    [resolvedFacetSpecs, record],
  );
  const onFilterChange = useCallback(
    (field: string, values: readonly string[]) =>
      setFilters((prev) => ({ ...prev, [field]: values })),
    [setFilters],
  );
  // Back to the opening selection: with no "All" chip an empty one would leave nothing chosen.
  const onFilterReset = useCallback(() => setFilters(defaultFilters), [setFilters, defaultFilters]);
  const searchFilterProps = {
    ...(section.searchable === true && {
      searchable: true as const,
      searchValue: search,
      onSearchChange: setSearch,
    }),
    ...(filterFacets.length > 0 && {
      filterFacets,
      filterValues: filters,
      defaultFilterValues: defaultFilters,
      onFilterChange,
      onFilterReset,
    }),
  };
  return { facetSpecs, filterFacets, filterPayload, handleFacetOptions, searchFilterProps };
}

type RelatedListSectionProps = {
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
  readonly onOpenDrawer?: (
    action: RowActionDrawer,
    initialValues: Readonly<Record<string, unknown>> | undefined,
    recordId?: string,
    headingValues?: Readonly<Record<string, unknown>>,
  ) => void;
  /** section.actions, already resolved into buttons by the caller —
   *  rendered in the Section's title row. Only reachable in the standalone
   *  (non-`hideTitle`) branch below — `hideTitle` uses `FillContainer`, which
   *  has no title row to render actions into (see the comment on that branch). */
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

type RelatedListFrameProps = Pick<
  RelatedListSectionProps,
  | "section"
  | "parentId"
  | "hideTitle"
  | "labelTitle"
  | "omitTitle"
  | "anchorId"
  | "actions"
  | "embedded"
  | "framedCard"
> & {
  readonly bridges: ReactNode;
  readonly content: ReactNode;
  /** Rows the list reports, undefined until the first load; shown in the embedded title. */
  readonly shownCount: number | undefined;
  readonly padsFramedBody: boolean;
};

function RelatedListFrame(props: RelatedListFrameProps): ReactNode {
  const { section, bridges, content, actions, shownCount } = props;
  const { Card, FillContainer, Section } = usePrimitives();
  const testId = section.testId ?? `related-list-${section.title}`;

  if (props.embedded === true) {
    const countSuffix = shownCount === undefined ? "" : ` · ${shownCount}`;
    return (
      <>
        {bridges}
        <Card
          key="embedded"
          options={{ framed: false, padded: false, headerPadding: "flush" }}
          slots={{
            title: `${section.title}${countSuffix}`,
            ...(actions !== undefined && { headerActions: actions }),
          }}
          testId={section.testId ?? `related-list-${section.title}-${props.parentId}`}
        >
          {content}
        </Card>
      </>
    );
  }

  if (props.framedCard === true) {
    return (
      <>
        {bridges}
        <Card
          key="framed"
          options={{ padded: props.padsFramedBody, ...cardTitleOptions(section) }}
          slots={{
            ...(props.omitTitle !== true && { title: section.title }),
            ...(section.description !== undefined && { subtitle: section.description }),
            ...(actions !== undefined && { headerActions: actions }),
          }}
          testId={testId}
        >
          {content}
        </Card>
      </>
    );
  }

  // hideTitle (tabs mode): the caller (render-edit.tsx) already wraps this component's own return
  // value in the same Card frame every other tab kind gets, so no card here or the two would nest.
  // `scrollBody` caps the table to the panel height; `FillContainer` is this section's link in the
  // fillHeight flex chain that Card's `options.fillHeight` continues. A platform primitive (not a
  // raw `<div>`) because `renderer` stays DOM-free.
  if (props.hideTitle) {
    return (
      <>
        {bridges}
        <FillContainer
          testId={section.testId ?? "related-list-card"}
          className="mx-6 my-3 overflow-hidden rounded-[9px] border border-border bg-card max-sm:mx-4 max-sm:rounded-none max-sm:border-0 max-sm:bg-transparent"
        >
          {content}
        </FillContainer>
      </>
    );
  }

  // Stacked (non-tabs) sections keep their own Section card and document-flow height since they
  // render a visible title and are not confined to a tab panel.
  return (
    <>
      {bridges}
      <Section
        {...(props.omitTitle !== true && { title: section.title })}
        {...(section.titleOnNarrow === false && { titleOnNarrow: false as const })}
        {...(props.labelTitle === true && { titleStyle: "label" as const })}
        {...(props.anchorId !== undefined && { id: props.anchorId })}
        {...(actions !== undefined && { actions })}
        testId={testId}
      >
        {content}
      </Section>
    </>
  );
}

function relatedListInteractionProps({
  section,
  onRowClick,
  rowActions,
  bulk,
  cellEditor,
  toolbarActionButtons,
  emptyStateContent,
}: {
  readonly section: EditRelatedListSectionViewModel;
  readonly onRowClick: ReturnType<typeof buildRelatedListRowClick>;
  readonly rowActions: ReturnType<typeof buildProjectionRowActions> | undefined;
  readonly bulk: ReturnType<typeof useListBulk>;
  readonly cellEditor: ReturnType<typeof useRelatedListCellEditor>["cellEditor"];
  readonly toolbarActionButtons: ReturnType<typeof buildProjectionToolbarActions>;
  readonly emptyStateContent: ReturnType<typeof renderEmptyState>;
}) {
  return {
    ...(onRowClick !== undefined && { onRowClick }),
    ...(rowActions !== undefined && { rowActions }),
    ...(section.rowActionMode !== undefined && { rowActionMode: section.rowActionMode }),
    ...(bulk !== undefined && { bulk }),
    ...(cellEditor !== undefined && { cellEditor }),
    ...(toolbarActionButtons !== undefined && { toolbarActions: toolbarActionButtons }),
    ...(emptyStateContent !== undefined && { emptyState: emptyStateContent }),
  };
}

function relatedListLookProps({
  rowTone,
  rowStruck,
  rowFill,
  aggregates,
  hideTitle,
}: {
  readonly rowTone: DataTableProps["rowTone"];
  readonly rowStruck: DataTableProps["rowStruck"];
  readonly rowFill: DataTableProps["rowFill"];
  readonly aggregates: ReturnType<typeof useRelatedListRows>["aggregates"];
  readonly hideTitle: boolean | undefined;
}) {
  return {
    ...(rowTone !== undefined && { rowTone }),
    ...(rowStruck !== undefined && { rowStruck }),
    ...(rowFill !== undefined && { rowFill }),
    ...(aggregates.serverGroups !== undefined && { serverGroups: aggregates.serverGroups }),
    ...(aggregates.totals !== undefined && { totals: aggregates.totals }),
    ...(aggregates.notice !== undefined && { notice: aggregates.notice }),
    ...(hideTitle === true && {
      scrollBody: true as const,
      chromeless: true as const,
      headerTone: "muted" as const,
      hideCountFooter: true as const,
      plainPhoneCards: true as const,
    }),
  };
}

// The photo grid and the text blocks replace the table; undefined means the table is drawn.
function renderTilesOrBlocks({
  section,
  rows,
  emptyStateContent,
  rowActions,
  onActionError,
  insetBlocks,
}: {
  readonly section: EditRelatedListSectionViewModel;
  readonly rows: readonly Readonly<Record<string, unknown>>[];
  readonly emptyStateContent: ReactNode;
  readonly rowActions: ReturnType<typeof buildProjectionRowActions> | undefined;
  readonly onActionError: (notice: ErrorNotice | null) => void;
  readonly insetBlocks: boolean;
}): { readonly node: ReactNode } | undefined {
  if (section.display === "textBlocks" && section.valueField !== undefined) {
    return {
      node:
        rows.length === 0 ? (
          emptyStateContent
        ) : (
          <RelatedTextBlocks
            rows={rows}
            fields={{
              valueField: section.valueField,
              ...(section.titleField !== undefined && { titleField: section.titleField }),
              ...(section.metaField !== undefined && { metaField: section.metaField }),
            }}
            rowActions={rowActions}
            onActionError={onActionError}
            testId="related-text-blocks"
            inset={insetBlocks}
          />
        ),
    };
  }
  if (section.photoGrid === undefined) return undefined;
  return {
    node:
      rows.length === 0 ? (
        emptyStateContent
      ) : (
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

// Without facets the blocks stand alone; with facets they go under the list's toolbar.
function relatedListBody(
  tilesOrBlocks: ReturnType<typeof renderTilesOrBlocks>,
  filterFacets: readonly DataTableFacet[],
): {
  readonly standalone: ReactNode | undefined;
  readonly bodyProps: { bodyOverride?: ReactNode };
} {
  if (tilesOrBlocks === undefined) return { standalone: undefined, bodyProps: {} };
  return filterFacets.length === 0
    ? { standalone: tilesOrBlocks.node, bodyProps: {} }
    : { standalone: undefined, bodyProps: { bodyOverride: tilesOrBlocks.node } };
}

// "{done} of {total}" leads the section's header actions.
function withHeaderProgress(
  actions: ReactNode,
  headerProgress: EditRelatedListSectionViewModel["headerProgress"],
  rows: readonly Readonly<Record<string, unknown>>[],
  translate: Translate,
  Text: ReturnType<typeof usePrimitives>["Text"],
): ReactNode {
  if (headerProgress === undefined || rows.length === 0) return actions;
  const done = rows.filter((row) => row[headerProgress.field] === headerProgress.equals).length;
  return (
    <>
      <Text variant="muted" testId="related-list-header-progress">
        {translate("kumiko.related-list.header-progress", { done, total: rows.length })}
      </Text>
      {actions}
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

function useRelatedListPayload(
  section: EditRelatedListSectionViewModel,
  parentId: string,
  {
    search,
    filterPayload,
    sort,
  }: Pick<ReturnType<typeof useRelatedListState>, "search" | "sort"> & {
    readonly filterPayload: ReturnType<typeof buildFilterPayload>;
  },
) {
  const serverSort = relatedListServerSort(section, sort);
  return useMemo(
    () => ({
      // Kept separate from `filterPayload` (user facets) below so a facet selection can never
      // clear or overwrite the parent pin.
      ...buildRelatedListParentPayload(
        { parentFilter: section.parentFilter, parentParam: section.parentParam },
        parentId,
      ),
      ...(section.pageSize !== undefined && { limit: section.pageSize }),
      // Gated on the declared capability, not just on state carrying a value —
      // same rule as ProjectionListBody: a param the bound query's Zod schema
      // doesn't accept would 422 the whole section.
      ...(section.searchable === true && search !== "" && { search }),
      ...(section.facets !== undefined && filterPayload.length > 0 && { filters: filterPayload }),
      ...(serverSort !== undefined && { sort: serverSort.field, sortDirection: serverSort.dir }),
    }),
    [
      section.parentFilter,
      section.parentParam,
      section.pageSize,
      section.searchable,
      section.facets,
      parentId,
      search,
      filterPayload,
      serverSort,
    ],
  );
}

function useEmptyStateActionButton(
  section: EditRelatedListSectionViewModel,
  onOpenDrawer: RelatedListSectionProps["onOpenDrawer"],
  {
    record,
    translate,
    nav,
    host,
    dispatcher,
    onWriteSuccess,
    clientActions,
  }: Omit<Parameters<typeof buildRecordActions>[0], "actions" | "openDrawer">,
) {
  // emptyState.action is a RowAction — the same record-bound action shape
  // (and evalRowExtractor payload/params evaluation) screen-level and
  // section-level actions already use via buildRecordActions, NOT the
  // toolbar-action builder (whose `payload` is a literal Record, not a
  // RowFieldExtractor — casting a RowAction into it would silently skip the
  // declared `pick`/`map` evaluation). "Row" here is the parent record: a
  // relatedList's emptyState has no row of its own.
  return useMemo(() => {
    const action = section.emptyState?.action;
    if (action === undefined) return undefined;
    // Dropped with a dev warning, like a drawer-kind rowAction without onOpenDrawer.
    if (action.kind === "drawer" && onOpenDrawer === undefined) {
      rendererWarn(
        `[kumiko] relatedList emptyState.action "${action.id}" is kind: "drawer" but no onOpenDrawer was supplied — dropped.`,
      );
      return undefined;
    }
    return buildRecordActions({
      actions: [action],
      record,
      translate,
      nav,
      host,
      dispatcher,
      openDrawer: onOpenDrawer ?? (() => {}),
      onWriteSuccess,
      clientActions,
    })?.[0];
  }, [
    section.emptyState,
    record,
    translate,
    nav,
    host,
    dispatcher,
    clientActions,
    onOpenDrawer,
    onWriteSuccess,
  ]);
}

export function RelatedListSection({
  section,
  parentId,
  record,
  featureName,
  translate,
  hideTitle,
  labelTitle,
  omitTitle,
  onOpenDrawer,
  actions,
  anchorId,
  embedded,
  framedCard,
  onAfterWrite,
  refreshToken,
}: RelatedListSectionProps): ReactNode {
  const { Banner, Text } = usePrimitives();
  const [emptyStateActionError, setEmptyStateActionError] = useState<ErrorNotice | null>(null);
  const t = useTranslation();
  const effectiveTranslate = translate ?? t;
  const locale = useOptionalLocale();
  const rowTone = useMemo(() => buildRowTone(section.rowTone), [section.rowTone]);
  const rowStruck = useMemo(() => buildRowStruck(section.struckWhen), [section.struckWhen]);
  const rowFill = useMemo(() => buildRowFill(section.rowTone), [section.rowTone]);
  const nav = useNav();
  const host = useReturnHost();
  const dispatcher = useOptionalDispatcher();
  const clientActions = useClientActionRuntime();
  const appFeatures = useAppFeatures();
  const userRoles = useUserRoles();
  const defaultEditRowAction = useDefaultEditRowAction(section.rowClick, appFeatures, userRoles);

  // RenderList derives header and option-label keys from (featureName,
  // screen.entity), so a declared entity also supplies both.
  const { sourceEntity, listFeatureName, listEntityName } = useRelatedListSource(
    section.entity,
    featureName,
    appFeatures,
  );
  const entity = useMemo(
    () =>
      synthesizeRelatedListEntity(section.columns, sourceEntity, section.serverSortFields ?? []),
    [section.columns, sourceEntity, section.serverSortFields],
  );
  const listScreen = useMemo(
    (): EntityListScreenDefinition => ({
      // Empty id → RenderList's own toolbarTitle resolves to "" (its
      // `screen:${id}.title` lookup misses and falls back to `id`) — this
      // component renders the visible heading itself via `Section` below,
      // so RenderList's toolbar carries none.
      id: "",
      type: "entityList",
      entity: listEntityName ?? RELATED_LIST_PSEUDO_ENTITY,
      columns: section.columns,
    }),
    [section.columns, listEntityName],
  );

  // Local state, not URL state: a section `id` is optional, so there is no
  // stable URL key to namespace against — the section's sort is local for the
  // same reason. With `table.rememberState` the state is seeded from and written back to
  // the list-state store instead, so it survives a reload.
  const list = useRelatedListState(section, nav.route?.screenId);
  const { search, filters, sort, setSort, listTable, groupField } = list;

  const { facetSpecs, filterFacets, filterPayload, handleFacetOptions, searchFilterProps } =
    useRelatedListSearchAndFacets(section, list, effectiveTranslate, featureName, record);

  const payload = useRelatedListPayload(section, parentId, { search, filterPayload, sort });
  const downloadUrl = useUrlDownloader();
  useReportDroppedToolbarActions(
    section.toolbarActions?.filter((action) => action.kind !== "exportCsv"),
    { saveTextFile: undefined, downloadUrl },
  );

  const listRows = useRelatedListRows({
    section,
    fields: entity.fields,
    payload,
    groupField,
    sort,
    locale,
    refreshToken,
    onAfterWrite,
    translate: effectiveTranslate,
  });
  const { refetchSelfAndHost, aggregates } = listRows;

  // Same execution path as projectionList's rowActions (kumiko-screen.tsx) —
  // a relatedList row has the identical "no guaranteed id field" shape a
  // query-projection row has, so navigate/writeHandler dispatch is shared
  // rather than a second implementation (fw editable-detail-screens).
  const rowActionsEnabled =
    section.rowActionsWhen === undefined ||
    evalFieldCondition(section.rowActionsWhen, { ...record });
  const onRowClick = buildRelatedListRowClick(section, nav, host, onOpenDrawer, rowActionsEnabled);
  const { cellEditor: declaredCellEditor, cellEditError } = useRelatedListCellEditor({
    columns: section.columns,
    sourceEntity,
    feature: listFeatureName,
    entityName: listEntityName,
    translate: effectiveTranslate,
    refetch: refetchSelfAndHost,
  });
  const cellEditor = rowActionsEnabled ? declaredCellEditor : undefined;
  const builtRowActions = useMemo(
    () =>
      buildProjectionRowActions({
        rowActions: section.rowActions,
        downloadUrl,
        translate: effectiveTranslate,
        dispatcher,
        nav,
        refetch: refetchSelfAndHost,
        openDrawer: onOpenDrawer,
        defaultEditRowAction,
        host,
        clientActions,
      }),
    [
      section.rowActions,
      downloadUrl,
      effectiveTranslate,
      dispatcher,
      clientActions,
      nav,
      refetchSelfAndHost,
      onOpenDrawer,
      defaultEditRowAction,
      host,
    ],
  );
  const rowActions = rowActionsEnabled ? builtRowActions : undefined;
  const bulk = useListBulk({
    bulkActions: rowActionsEnabled ? section.bulkActions : undefined,
    rowActions: section.rowActions,
    translate: effectiveTranslate,
    dispatcher,
    reload: refetchSelfAndHost,
  });

  // Toolbar actions (e.g. "+ Create" above the tab table) — same schema
  // and dispatch semantics as entityList/projectionList.
  const toolbarActionButtons = useMemo(
    () =>
      buildProjectionToolbarActions({
        toolbarActions: section.toolbarActions,
        translate: effectiveTranslate,
        dispatcher,
        nav,
        refetch: refetchSelfAndHost,
        navigatePrefill:
          section.parentFilter !== undefined
            ? { [section.parentFilter.field]: parentId }
            : { [section.parentParam ?? "id"]: parentId },
        record,
        host,
        access: { appFeatures, userRoles },
        exportCsv: { listPayload: payload, saveTextFile: undefined, downloadUrl },
        ...(onOpenDrawer !== undefined && {
          openDrawer: onOpenDrawer,
        }),
      }),
    [
      appFeatures,
      userRoles,
      payload,
      downloadUrl,
      section.toolbarActions,
      section.parentParam,
      section.parentFilter,
      parentId,
      record,
      effectiveTranslate,
      dispatcher,
      nav,
      host,
      refetchSelfAndHost,
      onOpenDrawer,
    ],
  );

  const emptyStateActionButton = useEmptyStateActionButton(section, onOpenDrawer, {
    record,
    translate: effectiveTranslate,
    nav,
    host,
    dispatcher,
    onWriteSuccess: refetchSelfAndHost,
    clientActions,
  });
  const emptyStateContent = renderEmptyState({
    text: pickEmptyStateText(section.emptyState, record),
    actionButton: emptyStateActionButton,
    onActionError: setEmptyStateActionError,
  });

  // The section has no pager; the banner says more rows exist than are shown.
  // A framed card with photo grid or text blocks pads its body, so the facet toolbar sits inside
  // the card edge like the grid; padding the banners or the blocks too would double it.
  const padsFramedBody =
    section.photoGrid !== undefined ||
    (section.display === "textBlocks" && section.valueField !== undefined);
  const bannersPadded = !(framedCard === true && padsFramedBody);
  const tilesOrBlocks = renderTilesOrBlocks({
    section,
    rows: listRows.rows,
    emptyStateContent,
    rowActions,
    onActionError: setEmptyStateActionError,
    insetBlocks: framedCard !== true,
  });
  const body = relatedListBody(tilesOrBlocks, filterFacets);
  const content = listRows.firstLoad ? (
    <Banner padded={bannersPadded} variant="loading" testId="related-list-loading">
      {t("kumiko.widget.loading")}
    </Banner>
  ) : listRows.error ? (
    <Banner padded={bannersPadded} variant="error" testId="related-list-error">
      {dispatcherErrorText(listRows.error, effectiveTranslate)}
    </Banner>
  ) : (
    <>
      {listRows.truncated && (
        <Banner variant="info" testId="related-list-truncated">
          {effectiveTranslate("kumiko.list.related-list-truncated", {
            count: listRows.rows.length,
          })}
        </Banner>
      )}
      <NoticeBanner notice={emptyStateActionError} testId="related-list-empty-state-action-error" />
      <NoticeBanner notice={cellEditError} testId="related-list-cell-edit-error" />
      <ListGroupPageBridges {...aggregates.groupPages} />
      {body.standalone !== undefined ? (
        body.standalone
      ) : (
        <PageHeaderSlotAvailableProvider value={false}>
          <RenderList
            screen={listScreen}
            entity={entity}
            rows={listRows.rows}
            featureName={listFeatureName ?? featureName}
            translate={effectiveTranslate}
            // A framed card shows the description as its subtitle, so the table must not repeat it.
            {...(section.description !== undefined &&
              framedCard !== true && { description: section.description })}
            {...(section.itemNoun !== undefined && { itemNounKey: section.itemNoun })}
            sort={sort}
            onSortChange={setSort}
            {...searchFilterProps}
            {...relatedListInteractionProps({
              section,
              onRowClick,
              rowActions,
              bulk,
              cellEditor,
              toolbarActionButtons,
              emptyStateContent,
            })}
            {...listTable}
            {...(section.showHeader === false && { showHeader: false as const })}
            {...body.bodyProps}
            screenPadding={false}
            {...relatedListLookProps({ rowTone, rowStruck, rowFill, aggregates, hideTitle })}
            {...((embedded === true || framedCard === true) && { chromeless: true as const })}
          />
        </PageHeaderSlotAvailableProvider>
      )}
      <RelatedListFootnote text={section.footnote} />
    </>
  );

  const bridges = (
    <ReferenceFacetBridges specs={facetSpecs} selected={filters} onState={handleFacetOptions} />
  );
  const shownCount = listRows.hasData
    ? (aggregates.serverGroups?.totalCount ?? listRows.rows.length)
    : undefined;

  return (
    <RelatedListFrame
      section={section}
      parentId={parentId}
      hideTitle={hideTitle}
      labelTitle={labelTitle}
      omitTitle={omitTitle}
      anchorId={anchorId}
      actions={withHeaderProgress(
        actions,
        section.headerProgress,
        listRows.rows,
        effectiveTranslate,
        Text,
      )}
      embedded={embedded}
      framedCard={framedCard}
      bridges={bridges}
      content={content}
      shownCount={shownCount}
      padsFramedBody={padsFramedBody}
    />
  );
}
