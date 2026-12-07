import { type ReactNode, useContext, useEffect, useState } from "react";
import { ScrollView } from "react-native";
import type { ErrorNotice } from "../app/error-reference.tsx";
import type { FeatureSchema } from "../app/feature-schema.ts";
import type { ProjectionDetailScreenWithTarget } from "../app/projection-detail-states.tsx";
import { RelatedListSection } from "../components/related-list-section.tsx";
import type { RenderEditAction } from "../components/render-edit.tsx";
import {
  needsActionConfirm,
  RenderEditActionButton,
} from "../components/render-edit-action-button.tsx";
import type { EditSectionViewModel } from "../headless/index.ts";
import type { DataTableRowAction } from "../primitives.tsx";
import { PrimitivesProvider, usePrimitives } from "../primitives.tsx";
import { type DetailSectionTarget, OpenDetailSectionContext } from "./detail-section-context.ts";
import { ReportGap } from "./placeholders.tsx";
import { type NativeDetailModel, useNativeDetailModel } from "./projection-detail-model.tsx";
import {
  DetailHeaderBlock,
  FieldGroup,
  FillSection,
  MetricsGroup,
  recordTitleOf,
  type SectionRowModel,
  SectionRows,
} from "./projection-detail-parts.tsx";
import { ActionGroup, detailStyles } from "./row-detail.tsx";
import { ScreenHeaderContext } from "./screen-header.ts";
import { ScreenTitleContext } from "./screen-title-context.ts";
import { useThemedStyles } from "./theme.tsx";

type RelatedListModel = Extract<EditSectionViewModel, { readonly kind: "relatedList" }>;

function rowActionOf(action: RenderEditAction): DataTableRowAction {
  return {
    id: action.id,
    label: action.label,
    onTrigger: () => action.onPress(),
    ...(action.style !== undefined && { style: action.style }),
    ...(action.confirm !== undefined && { confirm: action.confirm }),
    ...(action.confirmLabel !== undefined && { confirmLabel: action.confirmLabel }),
    ...(action.confirmTitle !== undefined && { confirmTitle: action.confirmTitle }),
    ...(action.confirmRequired !== undefined && { confirmRequired: action.confirmRequired }),
    ...(action.icon !== undefined && { icon: action.icon }),
    ...(action.disabled === true && { isDisabled: () => true }),
    ...(action.typeToConfirm !== undefined && { typeToConfirm: () => action.typeToConfirm ?? "" }),
  };
}

// The one plain edit action goes to the navigation bar like Contacts' "Edit"; it is marked by the pencil icon.
function isNavBarEditAction(action: RenderEditAction): boolean {
  return (
    action.icon === "pencil" &&
    action.style !== "danger" &&
    !needsActionConfirm(action) &&
    action.typeToConfirm === undefined
  );
}

function HeaderActions({
  actions,
  record,
  destructive,
}: {
  readonly actions: readonly RenderEditAction[];
  readonly record: Readonly<Record<string, unknown>>;
  readonly destructive: boolean;
}): ReactNode {
  // typeToConfirm needs a text field in the dialog, which Alert cannot offer.
  const offered = actions.filter((action) => action.typeToConfirm === undefined);
  const group = offered
    .filter((action) => (action.style === "danger") === destructive)
    .map(rowActionOf);
  const recordId = record["id"];
  const detail = {
    title: "",
    row: { id: typeof recordId === "string" ? recordId : "", values: record },
    entries: [],
    actions: [],
  };
  return (
    <>
      {destructive && offered.length < actions.length ? (
        <ReportGap name="RowAction typeToConfirm" />
      ) : null}
      <ActionGroup actions={group} detail={detail} onDone={() => undefined} />
    </>
  );
}

function unrenderableSectionGaps(model: NativeDetailModel): ReactNode {
  const kinds = new Set(
    model.sections.flatMap((section) =>
      section.kind === "fields" || section.kind === "relatedList" ? [] : [section.kind],
    ),
  );
  if (model.aboveTabsStepLists > 0) kinds.add("stepList");
  return (
    <>
      {[...kinds].map((kind) => (
        <ReportGap key={kind} name={`ProjectionDetail ${kind}`} />
      ))}
      {model.hasFooterForm ? <ReportGap name="ProjectionDetail footer form" /> : null}
    </>
  );
}

function fieldGroupsOf(model: NativeDetailModel): ReactNode {
  return model.sections.map((section) => {
    if (section.kind !== "fields" || !section.visible) return null;
    const groups = section.groups ?? [{ title: section.title, fields: section.fields }];
    return groups.map((group) => (
      <FieldGroup
        key={group.fields.map((field) => field.field).join("|")}
        title={group.title}
        fields={group.fields}
        locale={model.locale}
        translate={model.translate}
      />
    ));
  });
}

function sectionRowsOf(
  model: NativeDetailModel,
  screenId: string,
  open: ((target: DetailSectionTarget) => void) | undefined,
): readonly SectionRowModel[] {
  return model.sections.flatMap((section, index): SectionRowModel[] => {
    if (section.kind !== "relatedList") return [];
    const key = String(index);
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
  return (
    <>
      {model.refetchError}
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
      {fieldGroupsOf(model)}
      <SectionRows rows={sectionRowsOf(model, model.screen.id, openSection)} />
      <HeaderActions actions={rowActions} record={record} destructive={false} />
      <HeaderActions actions={rowActions} record={record} destructive />
      {unrenderableSectionGaps(model)}
    </>
  );
}

// The scroll view is the page's root from the first frame, also while loading: the system ties the
// large title and the bar inset to the scroll view it finds when the screen appears.
function DetailPage({ model }: { readonly model: NativeDetailModel }): ReactNode {
  const base = useThemedStyles(detailStyles);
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
  // Like a list screen: the large title is switched on after the screen is up, which is when the system shows it.
  useEffect(() => {
    header?.enableLargeTitle();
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

function sectionActionButtons(
  section: RelatedListModel,
  model: NativeDetailModel,
  buttons: Pick<ReturnType<typeof usePrimitives>, "Button" | "Dialog">,
  onError: (notice: ErrorNotice | null) => void,
): ReactNode {
  const sectionActions = section.actions;
  if (sectionActions === undefined || sectionActions.length === 0) return undefined;
  return model
    .buildSectionActions(sectionActions)
    ?.map((action) => (
      <RenderEditActionButton
        key={action.id}
        action={action}
        Button={buttons.Button}
        Dialog={buttons.Dialog}
        onError={onError}
      />
    ));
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
  const section = model.sections[Number(sectionId)];
  const recordId = record["id"];
  const parentId = model.entityId ?? (typeof recordId === "string" ? recordId : undefined);
  if (section?.kind !== "relatedList" || parentId === undefined) return null;
  const actions = sectionActionButtons(section, model, { Button, Dialog }, setActionError);
  return (
    <>
      {actionError === null ? null : (
        <Banner variant="error" testId="render-edit-action-error">
          {actionError.message}
        </Banner>
      )}
      <ScreenTitleContext value="">
        <PrimitivesProvider value={{ ...primitives, Section: FillSection }}>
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
        model.gate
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
