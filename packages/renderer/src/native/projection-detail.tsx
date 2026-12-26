import { Fragment, type ReactNode, useContext, useEffect, useState } from "react";
import { ScrollView } from "react-native";
import type { ErrorNotice } from "../app/error-reference.tsx";
import type { FeatureSchema } from "../app/feature-schema.ts";
import { renderNextStep } from "../app/projection-detail-guidance.tsx";
import type { ProjectionDetailScreenWithTarget } from "../app/projection-detail-states.tsx";
import { RecordNotFoundState } from "../app/screen-shared.tsx";
import { ScreenStateFrame } from "../app/screen-state-frame.tsx";
import { RelatedListSection } from "../components/related-list-section.tsx";
import type { RenderEditAction } from "../components/render-edit.tsx";
import { RenderEditActionButton } from "../components/render-edit-action-button.tsx";
import type { EditSectionViewModel } from "../headless/index.ts";
import { useViewerTimeZone } from "../hooks/use-viewer-time-zone.ts";
import type { DataTableRowAction } from "../primitives.tsx";
import { PrimitivesProvider, usePrimitives } from "../primitives.tsx";
import { DetailChartSection, DetailStepListSection } from "./detail-data-section.tsx";
import { DetailExtensionSection } from "./detail-extension-section.tsx";
import { DetailInlineList, isInlineList, RelatedRowsPage } from "./detail-inline-list.tsx";
import { CardFieldRows, DetailSectionCard, MainActions } from "./detail-section-card.tsx";
import { type DetailSectionTarget, OpenDetailSectionContext } from "./detail-section-context.ts";
import { isNavBarEditAction } from "./nav-bar-edit-action.ts";
import { DescriptionHelpInBar } from "./page-help-in-bar.tsx";
import { ReportGap } from "./placeholders.tsx";
import {
  type NativeDetailModel,
  relatedListKeyOf,
  useNativeDetailModel,
} from "./projection-detail-model.tsx";
import {
  DetailHeaderBlock,
  FieldGroup,
  FillSection,
  GroupTitle,
  headerFieldKeysOf,
  isEmptyField,
  MetricsGroup,
  recordTitleOf,
  rowActsBeyondHeader,
  ScreenDescription,
  type SectionRowModel,
  SectionRows,
  subtitleOf,
} from "./projection-detail-parts.tsx";
import { NativeDisclosure } from "./record-detail.tsx";
import { useRememberedScroll } from "./remembered-scroll.ts";
import { ActionGroup, detailStyles } from "./row-detail.tsx";
import { ScreenHeaderContext, useLargeTitle } from "./screen-header.ts";
import { useReloadOnReturn } from "./screen-return.ts";
import { ScreenTitleContext } from "./screen-title-context.ts";
import { isSystemLook } from "./system-look.ts";
import { useNativeTheme, useThemedStyles } from "./theme.tsx";

function rowActionOf(action: RenderEditAction): DataTableRowAction {
  const word = action.typeToConfirm;
  return {
    id: action.id,
    label: action.label,
    onTrigger: () => action.onPress(),
    ...(action.style !== undefined && { style: action.style }),
    ...(action.confirm !== undefined && { confirm: action.confirm }),
    ...(action.confirmLabel !== undefined && { confirmLabel: action.confirmLabel }),
    ...(action.confirmTitle !== undefined && { confirmTitle: action.confirmTitle }),
    ...(action.confirmRequired !== undefined && { confirmRequired: action.confirmRequired }),
    ...(word !== undefined && { typeToConfirm: () => word }),
    ...(action.icon !== undefined && { icon: action.icon }),
    ...(action.disabled === true && { isDisabled: () => true }),
  };
}

// The box of the shared record page, with the errors of its action shown above it.
function NextStepBlock({
  model,
  record,
}: {
  readonly model: NativeDetailModel;
  readonly record: Readonly<Record<string, unknown>>;
}): ReactNode {
  const primitives = usePrimitives();
  const timeZone = useViewerTimeZone();
  const [error, setError] = useState<ErrorNotice | null>(null);
  const box = renderNextStep({
    screen: model.screen,
    record,
    locale: model.locale,
    timeZone,
    effectiveTranslate: model.translate,
    primitives,
    buildItemActions: model.buildItemActions,
    setActionError: setError,
  });
  if (box === undefined) return null;
  const { Banner } = primitives;
  return (
    <>
      {error === null ? null : (
        <Banner variant="error" testId="render-edit-action-error">
          {error.message}
        </Banner>
      )}
      {box}
    </>
  );
}

// The dangerous actions stand in a group of their own below the others.
function HeaderActions({
  actions,
  record,
}: {
  readonly actions: readonly RenderEditAction[];
  readonly record: Readonly<Record<string, unknown>>;
}): ReactNode {
  const recordId = record["id"];
  const detail = {
    title: "",
    row: { id: typeof recordId === "string" ? recordId : "", values: record },
    entries: [],
    actions: [],
  };
  const groupOf = (destructive: boolean): ReactNode => (
    <ActionGroup
      actions={actions
        .filter((action) => (action.style === "danger") === destructive)
        .map(rowActionOf)}
      detail={detail}
      onDone={() => undefined}
    />
  );
  return (
    <>
      {groupOf(false)}
      {groupOf(true)}
    </>
  );
}

function builtSectionActions(
  model: NativeDetailModel,
  actions: Parameters<NativeDetailModel["buildSectionActions"]>[0] | undefined,
): readonly RenderEditAction[] | undefined {
  return actions === undefined || actions.length === 0
    ? undefined
    : model.buildSectionActions(actions);
}

// A section's own actions (privacy-center: restrict, delete) sit under its fields, drawn like the screen's actions.
// A section whose fields are all hidden or empty still shows its actions under its own title, e.g. delete before a deletion is pending.
function FieldSectionActions({
  section,
  model,
  record,
  hasRows,
}: {
  readonly section: Extract<EditSectionViewModel, { readonly kind: "fields" | "chart" }>;
  readonly model: NativeDetailModel;
  readonly record: Readonly<Record<string, unknown>>;
  readonly hasRows: boolean;
}): ReactNode {
  const built = builtSectionActions(model, section.actions);
  if (built === undefined || built.length === 0) return null;
  return (
    <>
      {section.kind === "chart" || hasRows ? null : <GroupTitle title={section.title} />}
      <HeaderActions actions={built} record={record} />
    </>
  );
}

type FieldGroups = readonly {
  readonly title?: string | undefined;
  readonly fields: Extract<EditSectionViewModel, { readonly kind: "fields" }>["fields"];
}[];

// The system look shows neither empty fields nor what the header already says; a group left without rows disappears.
function shownGroupsOf(
  groups: FieldGroups,
  model: NativeDetailModel,
  system: boolean,
): FieldGroups {
  const duplicates = system ? headerFieldKeysOf(model.screen, model.metrics) : undefined;
  const { screen, record, translate, locale, subtitleContext } = model;
  const subtitle =
    record === null ? [] : subtitleOf({ screen, record, translate, locale }, subtitleContext);
  return groups
    .map((group) =>
      duplicates === undefined
        ? group
        : {
            ...group,
            fields: group.fields.filter(
              (field) =>
                (!duplicates.has(field.field) || rowActsBeyondHeader(field, subtitle)) &&
                !isEmptyField(field, model.locale, model.translate),
            ),
          },
    )
    .filter((group) => group.fields.some((field) => field.visible));
}

// Settings and Contacts give every titled block its own group with the heading above; a card's inner headings do not exist there.
function SystemFieldGroups({
  section,
  groups,
  model,
}: {
  readonly section: Extract<EditSectionViewModel, { readonly kind: "fields" }>;
  readonly groups: FieldGroups;
  readonly model: NativeDetailModel;
}): ReactNode {
  return (
    <>
      {groups.map((group, index) => (
        <FieldGroup
          key={group.fields[0]?.field}
          title={group.title ?? (index === 0 ? section.title : undefined)}
          fields={group.fields}
          featureName={model.featureName}
          locale={model.locale}
          translate={model.translate}
          footnote={index === groups.length - 1 ? section.description : undefined}
        />
      ))}
    </>
  );
}

function groupsOf(
  section: Extract<EditSectionViewModel, { readonly kind: "fields" }>,
  fallbackTitle: string | undefined,
): FieldGroups {
  return section.groups ?? [{ title: fallbackTitle, fields: section.fields }];
}

// A section with an explanation reads as one card: heading, text, rows, then its actions as buttons.
function ExplainedFieldsCard({
  section,
  model,
}: {
  readonly section: Extract<EditSectionViewModel, { readonly kind: "fields" }>;
  readonly model: NativeDetailModel;
}): ReactNode {
  const built = builtSectionActions(model, section.actions);
  const system = isSystemLook(useNativeTheme());
  const groups = shownGroupsOf(groupsOf(section, undefined), model, system);
  const hasRows = section.visible && groups.length > 0;
  const hasActions = built !== undefined && built.length > 0;
  if (!hasRows && !hasActions) return null;
  if (system && hasRows && !hasActions) {
    return <SystemFieldGroups section={section} groups={groups} model={model} />;
  }
  return (
    <DetailSectionCard
      title={section.title ?? ""}
      description={section.description}
      actions={built}
      testId={`projection-detail-card-${section.title ?? ""}`}
    >
      {hasRows
        ? groups.map((group) => (
            <Fragment key={group.fields[0]?.field}>
              <GroupTitle title={group.title} inCard />
              <CardFieldRows
                fields={group.fields}
                featureName={model.featureName}
                locale={model.locale}
                translate={model.translate}
              />
            </Fragment>
          ))
        : null}
    </DetailSectionCard>
  );
}

function fieldsBlockOf(
  section: Extract<EditSectionViewModel, { readonly kind: "fields" }>,
  model: NativeDetailModel,
  record: Readonly<Record<string, unknown>>,
  system: boolean,
): ReactNode {
  if (section.description !== undefined && section.description !== "") {
    return <ExplainedFieldsCard section={section} model={model} />;
  }
  const groups = section.visible
    ? shownGroupsOf(groupsOf(section, section.title), model, system)
    : [];
  const actions = (
    <FieldSectionActions
      section={section}
      model={model}
      record={record}
      hasRows={groups.length > 0}
    />
  );
  if (groups.length === 0) return actions;
  return (
    <>
      {groups.map((group) => (
        <FieldGroup
          key={group.fields.map((field) => field.field).join("|")}
          title={group.title}
          fields={group.fields}
          featureName={model.featureName}
          locale={model.locale}
          translate={model.translate}
        />
      ))}
      {actions}
    </>
  );
}

function sectionBlocksOf(
  model: NativeDetailModel,
  record: Readonly<Record<string, unknown>>,
  system: boolean,
): ReactNode {
  return model.sections.map((section, index) => {
    const key = sectionKeyOf(section, index);
    if (section.kind === "extension") {
      return <DetailExtensionSection key={key} section={section} model={model} record={record} />;
    }
    if (
      section.kind === "relatedList" &&
      isInlineList(section, model.counts[relatedListKeyOf(section)])
    ) {
      return <DetailInlineList key={key} section={section} model={model} record={record} />;
    }
    if (section.kind === "chart") {
      return (
        <Fragment key={key}>
          <DetailChartSection section={section} />
          <FieldSectionActions section={section} model={model} record={record} hasRows />
        </Fragment>
      );
    }
    if (section.kind === "stepList") {
      return <DetailStepListSection key={key} section={section} />;
    }
    if (section.kind !== "fields") return null;
    const hasContent = section.visible || (section.actions?.length ?? 0) > 0;
    if (section.collapsed === true && hasContent) {
      const { title, ...untitled } = section;
      return (
        <NativeDisclosure key={key} title={title ?? ""}>
          {fieldsBlockOf(untitled, model, record, system)}
        </NativeDisclosure>
      );
    }
    return <Fragment key={key}>{fieldsBlockOf(section, model, record, system)}</Fragment>;
  });
}

function sectionKeyOf(section: EditSectionViewModel, index: number): string {
  return ("id" in section ? section.id : undefined) ?? `section-${index}`;
}

function sectionRowsOf(
  model: NativeDetailModel,
  screenId: string,
  open: ((target: DetailSectionTarget) => void) | undefined,
): readonly SectionRowModel[] {
  return model.sections.flatMap((section): SectionRowModel[] => {
    if (section.kind !== "relatedList") return [];
    const key = relatedListKeyOf(section);
    if (isInlineList(section, model.counts[key])) return [];
    return [
      {
        key,
        title: section.title,
        count: model.counts[key],
        onPress: () =>
          open?.({
            screenId,
            ...(model.entityId !== undefined && { entityId: model.entityId }),
            sectionId: key,
            title: section.title,
          }),
      },
    ];
  });
}

// What the web keeps as buttons in the header: the primary action and the inline ones.
function mainActionsOf(
  model: NativeDetailModel,
  actions: readonly RenderEditAction[],
): readonly RenderEditAction[] {
  const { primaryAction, inlineActions = [] } = model.screen;
  return actions.filter(
    (action) =>
      action.style !== "danger" &&
      (action.id === primaryAction || inlineActions.includes(action.id)),
  );
}

function DetailContent({
  model,
  record,
  rowActions,
}: {
  readonly model: NativeDetailModel;
  readonly record: Readonly<Record<string, unknown>>;
  readonly rowActions: readonly RenderEditAction[];
}): ReactNode {
  const openSection = useContext(OpenDetailSectionContext);
  const theme = useNativeTheme();
  const system = isSystemLook(theme);
  const setBarButtons = useContext(ScreenHeaderContext)?.setExtraButtons;
  const descriptionKey = model.screen.description;
  const description = descriptionKey === undefined ? undefined : model.translate(descriptionKey);
  const mainActions = theme.brandLook === true ? mainActionsOf(model, rowActions) : [];
  const otherActions = rowActions.filter((action) => !mainActions.includes(action));
  return (
    <>
      {model.refetchError}
      {/* On the iPhone the explanation sits behind the bar's help button instead of a paragraph under the title. */}
      {system && setBarButtons !== undefined && description ? (
        <DescriptionHelpInBar
          text={description}
          title={model.translate("kumiko.pageHelp.button")}
          setBarButtons={setBarButtons}
        />
      ) : (
        <ScreenDescription text={description} />
      )}
      <DetailHeaderBlock
        screen={model.screen}
        record={record}
        translate={model.translate}
        locale={model.locale}
        subtitleContext={model.subtitleContext}
      />
      {model.metrics === undefined || model.metrics.length === 0 ? null : (
        <MetricsGroup
          metrics={model.metrics}
          record={record}
          translate={model.translate}
          locale={model.locale}
        />
      )}
      <NextStepBlock model={model} record={record} />
      <MainActions actions={mainActions} />
      {model.leadingStepLists.map((section, index) => (
        <DetailStepListSection key={sectionKeyOf(section, index)} section={section} />
      ))}
      {sectionBlocksOf(model, record, system)}
      <SectionRows rows={sectionRowsOf(model, model.screen.id, openSection)} />
      <HeaderActions actions={otherActions} record={record} />
      {model.sections.some((section) => section.kind === "writeForm") ? (
        <ReportGap name="ProjectionDetail write form" />
      ) : null}
      {model.hasFooterForm ? <ReportGap name="ProjectionDetail footer form" /> : null}
    </>
  );
}

// The scroll view is the page's root from the first frame, also while loading: the system ties the
// large title and the bar inset to the scroll view it finds when the screen appears.
function DetailPage({ model }: { readonly model: NativeDetailModel }): ReactNode {
  const base = useThemedStyles(detailStyles);
  const rememberedScroll = useRememberedScroll();
  const header = useContext(ScreenHeaderContext);
  const { record } = model;
  const title = record === null ? undefined : recordTitleOf(model.screen, record);
  // As a sheet there is no bar: the edit action then stays among the row actions.
  const editAction =
    header === undefined ? undefined : model.headerActions.find(isNavBarEditAction);
  const rowActions = model.headerActions.filter((action) => action !== editAction);
  const onEdit = editAction?.onPress;
  const editDisabled = editAction?.disabled === true;
  const editLabel = model.translate("kumiko.actions.edit");
  useLargeTitle(header);
  useEffect(() => {
    if (title !== undefined) header?.setTitle?.(title);
  }, [header, title]);
  // Runs every render like the list's header buttons: the bridge only touches the navigator when the look changes.
  useEffect(() => {
    header?.setSpec({
      buttons:
        onEdit === undefined
          ? []
          : [
              {
                key: "edit",
                label: editLabel,
                disabled: editDisabled,
                onPress: () => {
                  void onEdit();
                },
              },
            ],
    });
  });
  useEffect(() => {
    if (header === undefined) return;
    return () => header.setSpec({});
  }, [header]);
  return (
    <ScrollView
      {...rememberedScroll}
      testID="projection-detail"
      style={base.root}
      contentContainerStyle={base.content}
      contentInsetAdjustmentBehavior="automatic"
    >
      {model.gate !== null || record === null ? (
        model.gate
      ) : (
        <DetailContent model={model} record={record} rowActions={rowActions} />
      )}
    </ScrollView>
  );
}

function SectionPage({
  model,
  record,
  featureName,
  sectionId,
}: {
  readonly model: NativeDetailModel;
  readonly record: Readonly<Record<string, unknown>>;
  readonly featureName: string;
  readonly sectionId: string;
}): ReactNode {
  const primitives = usePrimitives();
  const { Banner, Button, Dialog } = primitives;
  const [actionError, setActionError] = useState<ErrorNotice | null>(null);
  const section = model.sections.find(
    (candidate) => candidate.kind === "relatedList" && relatedListKeyOf(candidate) === sectionId,
  );
  const recordId = record["id"];
  const parentId = model.entityId ?? (typeof recordId === "string" ? recordId : undefined);
  if (section?.kind !== "relatedList") return <RecordNotFoundState translate={model.translate} />;
  if (parentId === undefined) return null;
  const actions = builtSectionActions(model, section.actions)?.map((action) => (
    <RenderEditActionButton
      key={action.id}
      action={action}
      Button={Button}
      Dialog={Dialog}
      onError={setActionError}
    />
  ));
  return (
    <>
      {actionError === null ? null : (
        <Banner variant="error" testId="render-edit-action-error">
          {actionError.message}
        </Banner>
      )}
      <ScreenTitleContext value="">
        <PrimitivesProvider value={{ ...primitives, Section: FillSection }}>
          <RelatedRowsPage section={section}>
            <RelatedListSection
              section={section}
              parentId={parentId}
              record={record}
              featureName={featureName}
              translate={model.translate}
              omitTitle
              onAfterWrite={model.reload}
              refreshToken={model.reloadNonce}
              onOpenDrawer={model.openDrawer}
              {...(actions !== undefined && { actions })}
            />
          </RelatedRowsPage>
        </PrimitivesProvider>
      </ScreenTitleContext>
    </>
  );
}

/** A record's detail as native pages: one scroll surface of grouped rows, each related list on a page of its own. */
export function NativeProjectionDetail({
  schema,
  screen,
  entityId,
  sectionId,
}: {
  readonly schema: FeatureSchema;
  readonly screen: ProjectionDetailScreenWithTarget;
  readonly entityId?: string | undefined;
  /** Set: the page of that related list instead of the record. */
  readonly sectionId?: string | undefined;
}): ReactNode {
  const model = useNativeDetailModel({ schema, screen, entityId });
  const { record } = model;
  useReloadOnReturn(model.reload);
  if (sectionId === undefined) {
    return (
      <>
        <DetailPage model={model} />
        {model.drawerHost}
      </>
    );
  }
  return (
    <>
      {model.gate !== null || record === null ? (
        model.gate === null ? null : (
          <ScreenStateFrame>{model.gate}</ScreenStateFrame>
        )
      ) : (
        <SectionPage
          model={model}
          record={record}
          featureName={schema.featureName}
          sectionId={sectionId}
        />
      )}
      {model.drawerHost}
    </>
  );
}
