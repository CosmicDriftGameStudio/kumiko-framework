import type { ComponentType, ReactNode } from "react";
import { ExtensionFormRegistryProvider } from "../app/extension-form-submit.tsx";
import type { EditSectionViewModel, FormValues } from "../headless/index.ts";
import type { FillContainerProps } from "../primitives.tsx";
import { cardTitleOptions } from "./card-title-options.ts";
import { EditSlotMount, ExtensionSectionMount } from "./edit-mounts.tsx";
import { omitsFirstSectionTitle } from "./omits-first-section-title.ts";
import { RelatedListSection } from "./related-list-section.tsx";
import { RenderEditActionButton } from "./render-edit-action-button.tsx";
import { renderFieldsSection } from "./render-edit-fields-section.tsx";
import { sectionNavAnchorId, wizardStepKey } from "./render-edit-helpers.tsx";
import { resolveExtensionEntityId } from "./render-edit-logic.ts";
import type { RenderEditModel, SectionRenderContext } from "./render-edit-render-model.ts";
import { WriteFormSection } from "./write-form-section.tsx";

type ExtensionSection = Extract<EditSectionViewModel, { readonly kind: "extension" }>;
type RelatedListSectionModel = Extract<EditSectionViewModel, { readonly kind: "relatedList" }>;
type WriteFormSectionModel = Extract<EditSectionViewModel, { readonly kind: "writeForm" }>;

function isCardsMode<TValues extends FormValues, TCtx>(
  model: RenderEditModel<TValues, TCtx>,
): boolean {
  return model.engine.props.recordSections?.cards === true;
}

function cardFrameProp<TValues extends FormValues, TCtx>(
  model: RenderEditModel<TValues, TCtx>,
): { readonly framedCard?: true } {
  return isCardsMode(model) ? { framedCard: true } : {};
}

// Cards mode: the section card carries title, subtitle and actions; the inner content renders bare.
function cardHeaderSlots(
  section: EditSectionViewModel,
  sectionActionsEl: ReactNode,
  omitTitle = false,
): { readonly title?: string; readonly headerActions?: ReactNode } {
  return {
    ...(section.title !== undefined && !omitTitle && { title: section.title }),
    ...(sectionActionsEl !== undefined && { headerActions: sectionActionsEl }),
  };
}

function renderExtensionSection<TValues extends FormValues, TCtx>(
  { model, sectionIndex, sectionActionsEl, wrapWizardStep }: SectionRenderContext<TValues, TCtx>,
  section: ExtensionSection,
): ReactNode {
  const { props, state, form, draft, sections } = model.engine;
  const cards = isCardsMode(model);
  const hideSectionTitles = props.hideSectionTitles === true || cards;
  const { Card } = state.primitives;
  const anchorId = sectionNavAnchorId(model.titles.sectionNavItems, sectionIndex);
  const sectionMount = (
    <ExtensionSectionMount
      {...(anchorId !== undefined && { anchorId })}
      section={section}
      entityName={sections.vm.entityName}
      entityId={resolveExtensionEntityId(props.entityId, sections.vm.id)}
      initialValues={props.extensionInitialValues}
      values={form.snapshot.values}
      patch={model.patchForExtension}
      validate={draft.scopedValidate}
      markSaved={draft.markSaved}
      {...(props.onReload !== undefined && { reloadHost: props.onReload })}
      hideTitle={hideSectionTitles}
      {...(state.isWizard &&
        !state.isCreateMode && {
          stepKey: wizardStepKey(section, sectionIndex),
          onReportStepComplete: state.reportExtensionStepComplete,
        })}
      // Tabs mode: actions move to the outer Card below — the inner
      // Section is flattened (rendered inside this component's own
      // Form) and would otherwise duplicate them.
      {...(hideSectionTitles !== true &&
        sectionActionsEl !== undefined && { actions: sectionActionsEl })}
    />
  );
  // A self-saving extension (NotesSection) folds into the host's Save only where the host has one
  // of its own; in a locked form or a projectionDetail it keeps its own save button.
  const hostHasOwnSave = !props.disabled && sections.isFormEditable;
  const mount = (
    <ExtensionFormRegistryProvider
      key={section.title}
      value={section.contributesToFormSubmit || hostHasOwnSave ? state.extensionFormRegistry : null}
    >
      {sectionMount}
    </ExtensionFormRegistryProvider>
  );
  // Tabs mode: an unframed padded panel (the tab panel is the
  // surface), so extension content neither sits flush at the shell
  // edge nor touches the tab strip. testId stays only on the inner
  // Section — giving the wrapper the same one would register two
  // elements under one id.
  const wrapped = !hideSectionTitles ? (
    mount
  ) : (
    <Card
      key={section.title}
      {...(cards
        ? {
            slots: cardHeaderSlots(
              section,
              sectionActionsEl,
              omitsFirstSectionTitle(model.engine.props, sectionIndex),
            ),
            options: cardTitleOptions(section),
          }
        : {
            options: { framed: false },
            ...(sectionActionsEl !== undefined && {
              slots: { headerActions: sectionActionsEl },
            }),
          })}
    >
      {mount}
    </Card>
  );
  return wrapWizardStep(section.title, wrapped);
}

// A row write can change the host record (e.g. a field a header action's
// visibility depends on), so the host reloads like after a drawer form.
// Not with unsaved input: the reload remounts the form and would drop it. The input is checked
// when the write has finished, not when the click rendered: the user may type while the write runs.
// Answers whether the host reloaded the related lists too, so they do not query twice.
function hostReloadAfterRowWrite(
  onReload: (() => unknown) | undefined,
  hasUnsavedInputNow: () => boolean,
): { readonly onAfterWrite?: () => Promise<boolean> } {
  if (onReload === undefined) return {};
  return {
    onAfterWrite: async () => {
      if (hasUnsavedInputNow()) return false;
      return (await onReload()) === true;
    },
  };
}

function renderRelatedListSection<TValues extends FormValues, TCtx>(
  { model, sectionIndex, sectionActionsEl }: SectionRenderContext<TValues, TCtx>,
  section: RelatedListSectionModel,
): ReactNode {
  const { props, form, sections, state } = model.engine;
  const { FillContainer } = state.primitives;
  const { hideSectionTitles, fillScreenHeight, refreshToken, onRelatedListDrawerAction } = props;
  const hostReload = hostReloadAfterRowWrite(
    props.onReload,
    () => form.controller.getSnapshot().isDirty || state.extensionDirtyRef.current,
  );
  // parentId is the displayed record's id — without it there's no
  // parent row whose related rows could be queried.
  // Rejected at boot in wizard layouts, so no WizardStepGroup here.
  const parentId = resolveExtensionEntityId(props.entityId, sections.vm.id);
  if (parentId === null) return null;
  const anchorId = sectionNavAnchorId(model.titles.sectionNavItems, sectionIndex);
  const mount = (
    <RelatedListSection
      key={section.title}
      {...(anchorId !== undefined && { anchorId })}
      section={section}
      parentId={parentId}
      // @cast-boundary form-values: TValues is structurally a Record.
      record={form.snapshot.values as unknown as Readonly<Record<string, unknown>>}
      featureName={props.featureName}
      translate={model.engine.state.translate}
      hideTitle={hideSectionTitles}
      {...cardFrameProp(model)}
      {...(props.recordSections?.labelTitles === true && { labelTitle: true })}
      {...(omitsFirstSectionTitle(props, sectionIndex) && { omitTitle: true })}
      {...(refreshToken !== undefined && { refreshToken })}
      {...hostReload}
      // Tabs mode: actions move to the outer Card below — the
      // hideTitle branch of RelatedListSection has no title row to
      // render them into.
      {...(hideSectionTitles !== true &&
        sectionActionsEl !== undefined && { actions: sectionActionsEl })}
      {...(onRelatedListDrawerAction !== undefined && {
        onOpenDrawer: onRelatedListDrawerAction,
      })}
    />
  );
  // Tabs mode: the table runs full-bleed under the tab strip (board
  // layout); the toolbar buttons live in the list's own toolbar.
  return hideSectionTitles === true ? (
    <FillContainer key={section.title} {...(fillScreenHeight === true && { grow: true })}>
      {mount}
    </FillContainer>
  ) : (
    mount
  );
}

function renderStepListSection<TValues extends FormValues, TCtx>(
  { model, sectionIndex }: SectionRenderContext<TValues, TCtx>,
  section: Extract<EditSectionViewModel, { readonly kind: "stepList" }>,
): ReactNode {
  const { Section, StepList, Card } = model.engine.state.primitives;
  if (section.items.length === 0) return null;
  const items = section.items.map((item, index) => ({ id: String(index), ...item }));
  if (isCardsMode(model)) {
    return (
      <Card
        key={section.title ?? `step-list-${sectionIndex}`}
        slots={{
          ...cardHeaderSlots(
            section,
            undefined,
            omitsFirstSectionTitle(model.engine.props, sectionIndex),
          ),
          ...(section.subtitle !== undefined && { subtitle: section.subtitle }),
        }}
        options={cardTitleOptions(section)}
        testId="step-list-section"
      >
        <StepList items={items} testId="step-list" />
      </Card>
    );
  }
  return (
    <Section
      key={section.title ?? `step-list-${sectionIndex}`}
      {...(section.title !== undefined &&
      !model.engine.props.hideSectionTitles &&
      !omitsFirstSectionTitle(model.engine.props, sectionIndex)
        ? { title: section.title }
        : {})}
      {...(section.subtitle !== undefined && { subtitle: section.subtitle })}
      {...(model.engine.props.recordSections?.labelTitles === true && {
        titleStyle: "label" as const,
      })}
      {...(section.titleOnNarrow === false && { titleOnNarrow: false as const })}
      testId="step-list-section"
    >
      <StepList items={items} testId="step-list" />
    </Section>
  );
}

function renderChartSection<TValues extends FormValues, TCtx>(
  { model, sectionIndex, sectionActionsEl }: SectionRenderContext<TValues, TCtx>,
  section: Extract<EditSectionViewModel, { readonly kind: "chart" }>,
): ReactNode {
  const { Section, Chart, Card } = model.engine.state.primitives;
  if (Chart === undefined) return null;
  if (isCardsMode(model)) {
    return (
      <Card
        key={`chart-${section.id ?? ""}-${sectionIndex}`}
        slots={{
          ...cardHeaderSlots(
            section,
            sectionActionsEl,
            omitsFirstSectionTitle(model.engine.props, sectionIndex),
          ),
          ...(section.subtitle !== undefined && { subtitle: section.subtitle }),
        }}
        options={cardTitleOptions(section)}
        testId="chart-section"
      >
        <Chart spec={section.chart} data={section.data} label={section.title} testId="chart" />
      </Card>
    );
  }
  return (
    <Section
      key={`chart-${section.id ?? ""}-${sectionIndex}`}
      title={section.title}
      {...(section.subtitle !== undefined && { subtitle: section.subtitle })}
      {...(model.engine.props.recordSections?.labelTitles === true && {
        titleStyle: "label" as const,
      })}
      {...(sectionActionsEl !== undefined && { actions: sectionActionsEl })}
      testId="chart-section"
    >
      <Chart spec={section.chart} data={section.data} label={section.title} testId="chart" />
    </Section>
  );
}

function renderWriteFormSection<TValues extends FormValues, TCtx>(
  { model, sectionIndex, sectionActionsEl }: SectionRenderContext<TValues, TCtx>,
  section: WriteFormSectionModel,
): ReactNode {
  const { props, state, sections } = model.engine;
  // Own submit button + dispatcher call, entirely independent of
  // this screen's (nonexistent, on projectionDetail) form submit —
  // rejected at boot in wizard layouts, so no WizardStepGroup here.
  return (
    <WriteFormSection
      key={section.title ?? `write-form-${sectionIndex}`}
      memoryPosition={sectionIndex}
      section={section}
      featureName={props.featureName}
      translate={state.translate}
      hideTitle={props.hideSectionTitles}
      {...cardFrameProp(model)}
      {...(props.recordSections?.labelTitles === true && { labelTitle: true })}
      {...(isCardsMode(model) &&
        omitsFirstSectionTitle(model.engine.props, sectionIndex) && { omitTitle: true })}
      onSubmitted={() => props.onReload?.()}
      recordValues={model.engine.form.snapshot.values}
      {...(sections.isLoneWriteFormTab && { onFooterAction: sections.setWriteFormFooterAction })}
      {...(sectionActionsEl !== undefined && { actions: sectionActionsEl })}
    />
  );
}

function renderSectionByKind<TValues extends FormValues, TCtx>(
  rc: SectionRenderContext<TValues, TCtx>,
  section: EditSectionViewModel,
): ReactNode {
  switch (section.kind) {
    case "extension":
      return renderExtensionSection(rc, section);
    case "relatedList":
      return renderRelatedListSection(rc, section);
    case "writeForm":
      return renderWriteFormSection(rc, section);
    case "stepList":
      return renderStepListSection(rc, section);
    case "chart":
      return renderChartSection(rc, section);
    case "fields":
      return renderFieldsSection(rc, section);
  }
}

// turns this section's own `actions` (RowAction[]) into
// already-bound buttons via the caller-supplied builder, rendered
// through the same RenderEditActionButton the top-level `actions`
// prop uses (same style/confirm/icon/error handling).
function renderSectionActions<TValues extends FormValues, TCtx>(
  { engine: { props, state } }: RenderEditModel<TValues, TCtx>,
  section: EditSectionViewModel,
): ReactNode {
  const sectionActions = section.actions;
  if (sectionActions === undefined || sectionActions.length === 0) return undefined;
  const { Button, Dialog } = state.primitives;
  return props
    .buildSectionActions?.(sectionActions)
    ?.map((action) => (
      <RenderEditActionButton
        key={action.id}
        action={action}
        Button={Button}
        Dialog={Dialog}
        onError={state.setActionError}
      />
    ));
}

// Wizard steps and tabs stay mounted while off-screen (native
// `hidden`, not unmounted) so an extension section's submit-registry
// entry (useExtensionFormSubmit → registry.remove on unmount)
// survives navigating past its step — otherwise Finish only ran the
// last mounted step's handler and silently dropped earlier steps'
// writes. For tabs this is also what makes ONE submit cover every
// tab, including tabs the user never opened.
// Off-screen wizard steps stay mounted (see comment above) but must
// not participate in native constraint validation, or the Next
// button's `type="submit"` triggers the browser's full-form check
// — including required fields on unvisited steps, which are not
// focusable while hidden, so the wizard silently stops navigating
// (only a console warning, no visible error). A plain `hidden`
// attribute does NOT bar descendants from constraint validation on
// web — see WizardStepGroupProps for what implementations must
// guarantee.
function createWizardStepWrapper<TValues extends FormValues, TCtx>(
  { engine: { props, state, steps } }: RenderEditModel<TValues, TCtx>,
  sectionIndex: number,
): (key: string, el: ReactNode) => ReactNode {
  const { WizardStepGroup } = state.primitives;
  const stepHidden = state.isStepped && sectionIndex !== steps.currentStep;
  return (key, el) => {
    if (!state.isStepped) return el;
    return (
      <WizardStepGroup
        key={key}
        hidden={stepHidden}
        {...(props.hideSectionTitles === true && { inset: true })}
      >
        {el}
      </WizardStepGroup>
    );
  };
}

function narrowClassOf(section: EditSectionViewModel): string | undefined {
  if (section.hideOnNarrow === true) return "max-sm:hidden";
  return section.showOnNarrowOnly === true ? "sm:hidden" : undefined;
}

// `after` stands directly under its section card; the narrow options are CSS-only so the
// section stays mounted (its form state and queries survive a resize).
function withSectionPresentation<TValues extends FormValues, TCtx>(
  model: RenderEditModel<TValues, TCtx>,
  section: EditSectionViewModel,
  sectionIndex: number,
  node: ReactNode,
): ReactNode {
  const { props, form, sections, state } = model.engine;
  const { FillContainer } = state.primitives;
  if (node === null) return node;
  // In cards mode the grid cell carries the class, otherwise the hidden section keeps its slot.
  const narrowClass = isCardsMode(model) ? undefined : narrowClassOf(section);
  const sectionTail =
    section.kind === "fields" && section.id !== undefined
      ? props.afterSection?.(section.id, form.snapshot.values)
      : undefined;
  if (section.after === undefined && sectionTail === undefined && narrowClass === undefined) {
    return node;
  }
  return (
    <FillContainer
      key={`section-presentation-${sectionIndex}`}
      className={[narrowClass, "gap-3"].filter((c) => c !== undefined).join(" ")}
    >
      {node}
      {sectionTail}
      {section.after !== undefined && (
        <EditSlotMount
          slot={section.after}
          slotName="afterSection"
          screenId={props.screen.id}
          entityName={sections.vm.entityName}
          entityId={resolveExtensionEntityId(props.entityId, sections.vm.id)}
          values={form.snapshot.values}
          {...(props.onReload !== undefined && { reloadHost: props.onReload })}
          {...(props.activeTabId !== undefined && { activeTabId: props.activeTabId })}
        />
      )}
    </FillContainer>
  );
}

type RenderedSection = {
  readonly section: EditSectionViewModel;
  readonly layoutIndex: number;
  readonly node: ReactNode;
};

function sectionDeclaredId(section: EditSectionViewModel): string | undefined {
  return section.kind === "fields" || section.kind === "extension" || section.kind === "chart"
    ? section.id
    : undefined;
}

function isSameLayoutSection(a: EditSectionViewModel, b: EditSectionViewModel): boolean {
  return a.kind === b.kind && a.title === b.title && sectionDeclaredId(a) === sectionDeclaredId(b);
}

// Position of each shown section in the unfiltered layout, so a cell keeps its React key when an
// earlier section drops out (visibleWhen, empty step list) and its form state survives the reload.
function layoutIndexesOf(
  all: readonly EditSectionViewModel[],
  shown: readonly EditSectionViewModel[],
): number[] {
  let cursor = 0;
  return shown.map((section, shownIndex) => {
    for (let index = cursor; index < all.length; index++) {
      const candidate = all[index];
      if (candidate !== undefined && isSameLayoutSection(candidate, section)) {
        cursor = index + 1;
        return index;
      }
    }
    return all.length + shownIndex;
  });
}

type GridCell = {
  readonly lead: RenderedSection;
  readonly stacked: RenderedSection[];
};

// A `stackWithPrevious` section joins the cell of the section before it; without a rendered
// section before it, it takes a cell of its own.
function gridCellsOf(rendered: readonly RenderedSection[]): readonly GridCell[] {
  const cells: GridCell[] = [];
  for (const entry of rendered) {
    if (entry.node === null) continue;
    const previous = cells.at(-1);
    if (entry.section.stackWithPrevious === true && previous !== undefined) {
      previous.stacked.push(entry);
    } else {
      cells.push({ lead: entry, stacked: [] });
    }
  }
  return cells;
}

const SIX_COLUMN_SPAN = {
  half: "lg:col-span-3 print:col-span-3",
  third: "lg:col-span-2 print:col-span-2",
  "two-thirds": "lg:col-span-4 print:col-span-4",
} as const;

function cellWidthTestId(width: "half" | "third" | "two-thirds" | undefined): string | undefined {
  return width === undefined ? undefined : `section-${width}-cell`;
}

function cellClassName(
  section: EditSectionViewModel,
  sixColumns: boolean,
  includeNarrowClass: boolean,
): string {
  const { width } = section;
  const span =
    width === undefined
      ? "col-span-full"
      : sixColumns
        ? SIX_COLUMN_SPAN[width]
        : // The two-column grid needs no span for a half cell.
          undefined;
  return [span, includeNarrowClass ? narrowClassOf(section) : undefined]
    .filter((c) => c !== undefined)
    .join(" ");
}

function renderGridCell(
  { lead, stacked }: GridCell,
  sixColumns: boolean,
  FillContainer: ComponentType<FillContainerProps>,
): ReactNode {
  const className = cellClassName(lead.section, sixColumns, stacked.length === 0);
  const testId = cellWidthTestId(lead.section.width);
  const leadNarrowClass = narrowClassOf(lead.section);
  return (
    <FillContainer
      key={`section-cell-${lead.layoutIndex}`}
      {...(testId !== undefined && { testId })}
      {...(className !== "" && { className })}
    >
      {stacked.length === 0 ? (
        lead.node
      ) : (
        <FillContainer testId="section-stack" className="gap-4">
          <FillContainer {...(leadNarrowClass !== undefined && { className: leadNarrowClass })}>
            {lead.node}
          </FillContainer>
          {stacked.map(({ section, layoutIndex, node }) => {
            const stackedNarrowClass = narrowClassOf(section);
            return (
              <FillContainer
                key={`section-stacked-${layoutIndex}`}
                {...(stackedNarrowClass !== undefined && { className: stackedNarrowClass })}
              >
                {node}
              </FillContainer>
            );
          })}
        </FillContainer>
      )}
    </FillContainer>
  );
}

// One grid for every section: `width` sections take their share of the row from `lg` up, all
// others span it. A section hidden by CSS from `sm` up sits in a `display: none` cell, so it
// takes no grid slot and does not split a pair of half sections. Third and two-thirds widths need
// six columns; a screen with halves only keeps the two-column grid.
function renderCardGrid(
  rendered: readonly RenderedSection[],
  FillContainer: ComponentType<FillContainerProps>,
): ReactNode {
  const sixColumns = rendered.some(
    ({ section }) => section.width === "third" || section.width === "two-thirds",
  );
  return (
    <FillContainer
      key="section-grid"
      testId="section-grid"
      className={
        sixColumns
          ? "grid grid-cols-1 gap-4 lg:grid-cols-[repeat(6,minmax(0,1fr))] print:grid-cols-[repeat(6,minmax(0,1fr))]"
          : "grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] print:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]"
      }
    >
      {gridCellsOf(rendered).map((cell) => renderGridCell(cell, sixColumns, FillContainer))}
    </FillContainer>
  );
}

export function renderEditSections<TValues extends FormValues, TCtx>(
  model: RenderEditModel<TValues, TCtx>,
): ReactNode {
  const { filteredSections, vm } = model.engine.sections;
  const layoutIndexes = layoutIndexesOf(vm.sections, filteredSections);
  const rendered = filteredSections.map((section: EditSectionViewModel, sectionIndex: number) => ({
    section,
    layoutIndex: layoutIndexes[sectionIndex] ?? sectionIndex,
    node: withSectionPresentation(
      model,
      section,
      sectionIndex,
      renderSectionByKind(
        {
          model,
          sectionIndex,
          sectionActionsEl: renderSectionActions(model, section),
          wrapWizardStep: createWizardStepWrapper(model, sectionIndex),
        },
        section,
      ),
    ),
  }));
  const { FillContainer } = model.engine.state.primitives;
  if (isCardsMode(model)) return renderCardGrid(rendered, FillContainer);
  if (model.engine.props.recordSections?.photosBeside !== true) {
    return rendered.map(({ node }) => node);
  }
  const photos = rendered.filter(({ section }) => isPhotoGridSection(section));
  const rest = rendered.filter(({ section }) => !isPhotoGridSection(section));
  if (photos.length === 0 || rest.length === 0) return rendered.map(({ node }) => node);
  return (
    <FillContainer
      key="photos-beside"
      testId="record-photos-beside"
      className="grid grid-cols-1 items-start gap-x-8 gap-y-6 lg:grid-cols-[minmax(0,380px)_minmax(0,1fr)]"
    >
      <FillContainer className="gap-6">{rest.map(({ node }) => node)}</FillContainer>
      <FillContainer className="gap-6">{photos.map(({ node }) => node)}</FillContainer>
    </FillContainer>
  );
}

function isPhotoGridSection(section: EditSectionViewModel): boolean {
  return section.kind === "relatedList" && section.photoGrid !== undefined;
}
