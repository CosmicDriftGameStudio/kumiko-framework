import type { ReactNode } from "react";
import { ExtensionFormRegistryProvider } from "../app/extension-form-submit.tsx";
import type { FormValues } from "../headless/index.ts";
import { RequiredMarkerScope } from "./all-required-hint.tsx";
import { FormUploadTrackerProvider } from "./form-pending-uploads.tsx";
import {
  renderAllRequiredHint,
  renderDeleteDialog,
  renderDraftPicker,
  renderErrorBanners,
  renderTabStrip,
  renderWizardProgress,
} from "./render-edit-banners.tsx";
import { renderFieldApprovalDrawer } from "./render-edit-field-approval.tsx";
import { renderFormActions } from "./render-edit-form-actions.tsx";
import {
  buildHeaderActions,
  type HeaderActionsModel,
  renderAfterFormSlot,
  renderBeforeFormSlot,
  renderSidebarSlot,
} from "./render-edit-header-actions.tsx";
import { renderLiveFocus, renderLiveNotice } from "./render-edit-live.tsx";
import { renderMailtoNote } from "./render-edit-mailto.tsx";
import type { RenderEditModel } from "./render-edit-render-model.ts";
import { renderEditSections } from "./render-edit-section-kinds.tsx";
import { deriveWizardRail } from "./render-edit-wizard-rail.ts";
import { FieldIconsHiddenProvider } from "./render-field.tsx";

function renderPageHeader<TValues extends FormValues, TCtx>(
  { engine: { state }, layout, titles }: RenderEditModel<TValues, TCtx>,
  { headerMenuItems }: HeaderActionsModel,
): ReactNode {
  const { PageHeader, ActionOverflowMenu } = state.primitives;
  const { pageHeaderCompact } = state;
  return (
    layout.titleInShell && (
      <PageHeader
        title={titles.formTitle}
        {...(titles.recordTitle !== undefined && { recordTitle: titles.recordTitle })}
        {...(headerMenuItems.length > 0 && pageHeaderCompact && { overflowItems: headerMenuItems })}
        {...(headerMenuItems.length > 0 &&
          !pageHeaderCompact && {
            actions: (
              <ActionOverflowMenu
                label={state.translate("kumiko.list.row-actions.more")}
                items={headerMenuItems}
                testId="render-edit-header-menu"
              />
            ),
          })}
      />
    )
  );
}

function renderWizardSideRail<TValues extends FormValues, TCtx>(
  model: RenderEditModel<TValues, TCtx>,
): ReactNode {
  const { engine, titles } = model;
  const { state, steps, sections, nav } = engine;
  const { StepBar } = state.primitives;
  const { translate } = state;
  const { description, subtitles, upNext } = deriveWizardRail(model);
  return (
    <StepBar
      steps={sections.filteredSections.map((section) => section.title ?? "")}
      currentIndex={steps.currentStep}
      compactLabel={titles.compactStepLabel}
      onStepSelect={nav.handleWizardStepSelect}
      {...steps.updateModeStepBarProps}
      orientation="vertical"
      heading={translate("kumiko.wizard.step", {
        current: steps.currentStep + 1,
        total: steps.lastStepIndex + 1,
      })}
      {...(description !== undefined && { description })}
      subtitles={subtitles}
      {...(upNext !== undefined && { upNext })}
      testId="render-edit-wizard-steps"
      compactTestId="render-edit-wizard-step-label"
    />
  );
}

// With the title in the shell header the subtitle is the form's intro. As a bare muted line it
// read like a leftover, so it gets a box of its own, required hint included.
function showsIntroBox<TValues extends FormValues, TCtx>({
  engine: { state },
  layout,
  titles,
}: RenderEditModel<TValues, TCtx>): boolean {
  return (
    layout.titleInShell &&
    !state.insideDrawer &&
    titles.formSubtitle !== undefined &&
    !titles.stepRail
  );
}

function renderIntroBox<TValues extends FormValues, TCtx>(
  model: RenderEditModel<TValues, TCtx>,
): ReactNode {
  const { Banner } = model.engine.state.primitives;
  return (
    <Banner variant="primary" icon="info" testId="render-edit-intro">
      {model.titles.formSubtitle}
      {model.engine.sections.showsAllRequiredHint && <> {renderAllRequiredHint(model)}</>}
    </Banner>
  );
}

function showsSubtitleUnderTitle<TValues extends FormValues, TCtx>(
  model: RenderEditModel<TValues, TCtx>,
): boolean {
  const { titles } = model;
  return !titles.stepRail && !titles.titleInSettingsHeader && !showsIntroBox(model);
}

function showsFormTitle<TValues extends FormValues, TCtx>(
  model: RenderEditModel<TValues, TCtx>,
): boolean {
  const { titles } = model;
  return (
    model.engine.props.hideSectionTitles !== true &&
    !model.layout.titleInShell &&
    !titles.titleInSettingsHeader &&
    !titles.titleInHeaderRegion
  );
}

function buildFormHeadingProps<TValues extends FormValues, TCtx>(
  model: RenderEditModel<TValues, TCtx>,
) {
  const { layout, footer, titles } = model;
  const { unsavedCount, hasDirtyFooter } = footer;
  const sidebar = layout.isScreenForm ? renderSidebarSlot(model) : undefined;
  return {
    ...(showsFormTitle(model) && { title: titles.formTitle }),
    ...(titles.formSubtitle !== undefined &&
      showsSubtitleUnderTitle(model) && { subtitle: titles.formSubtitle }),
    ...(layout.isScreenForm && { screenForm: true }),
    ...(unsavedCount !== undefined && (unsavedCount > 0 || hasDirtyFooter) && { unsavedCount }),
    ...(footer.hasUnsavedInput && { hasUnsavedChanges: true }),
    ...(titles.sectionNavItems.length > 0 && { sectionNav: titles.sectionNavItems }),
    ...(titles.stepRail && { sideRail: renderWizardSideRail(model) }),
    ...(sidebar !== undefined && { sidebar }),
  };
}

function buildFormActionProps<TValues extends FormValues, TCtx>(
  model: RenderEditModel<TValues, TCtx>,
  header: HeaderActionsModel,
) {
  const { hideActions } = model.engine.props;
  const { footer, layout } = model;
  return {
    ...(hideActions !== true && footer.hasFormActions && { actions: renderFormActions(model) }),
    ...(hideActions !== true &&
      layout.hasSecondaryFormActions && { secondaryActions: header.secondaryFormActions }),
  };
}

function buildFormChromeProps<TValues extends FormValues, TCtx>(
  model: RenderEditModel<TValues, TCtx>,
  { formHeaderRegion, titleActionMount }: HeaderActionsModel,
) {
  const { props, sections } = model.engine;
  const { summary } = props;
  const liveNotice = renderLiveNotice(model);
  return {
    ...(props.screen.layout.width !== undefined && { width: props.screen.layout.width }),
    ...(formHeaderRegion !== undefined && { headerRegion: formHeaderRegion }),
    ...(titleActionMount !== undefined && { titleAction: titleActionMount }),
    ...(sections.fillHeight && { fillHeight: sections.fillHeight }),
    ...(props.hideSectionTitles === true && { chromeless: true }),
    ...(summary !== undefined && { summary }),
    ...(liveNotice !== undefined && { liveNotice }),
    errorBanner: renderErrorBanners(model),
  };
}

function renderFillNotice<TValues extends FormValues, TCtx>({
  engine: { state, form },
}: RenderEditModel<TValues, TCtx>): ReactNode {
  const { Banner, Button, GridCell, Text } = state.primitives;
  const { held, failed, applyHeld } = form.fill;
  if (failed) {
    return (
      <Banner variant="error" testId="render-edit-fill-failed">
        {state.translate("kumiko.form.fill.failed")}
      </Banner>
    );
  }
  if (held === undefined) return null;
  return (
    <GridCell>
      <Text variant="small" announce testId="render-edit-fill-held">
        {state.translate("kumiko.form.fill.held")}
      </Text>
      <Button type="button" variant="ghost" onClick={applyHeld} testId="render-edit-fill-apply">
        {state.translate("kumiko.form.fill.apply")}
      </Button>
    </GridCell>
  );
}

export function renderEditLayout<TValues extends FormValues, TCtx>(
  model: RenderEditModel<TValues, TCtx>,
): ReactNode {
  const { props, state, sections, form, handleSubmit } = model.engine;
  const header = buildHeaderActions(model);
  const { Form } = state.primitives;
  return (
    <ExtensionFormRegistryProvider value={state.extensionFormRegistry}>
      <FormUploadTrackerProvider value={state.trackUpload}>
        {state.menuActionConfirmDialog}
        {renderFieldApprovalDrawer(model)}
        {renderPageHeader(model, header)}
        <Form
          // A mailto form saves only from its "did you send it?" dialog, never on Enter.
          onSubmit={() => {
            if (props.mailto === undefined) void handleSubmit();
          }}
          {...(state.focusFirstErrorKey > 0 && { focusFirstErrorKey: state.focusFirstErrorKey })}
          {...buildFormHeadingProps(model)}
          {...buildFormActionProps(model, header)}
          testId="render-edit-form"
          stickyActions={state.isWizard || props.fillScreenHeight === true}
          {...buildFormChromeProps(model, header)}
        >
          <FieldIconsHiddenProvider value={props.fieldIcons === false}>
            <RequiredMarkerScope
              hintShown={sections.showsAllRequiredHint}
              markerHidden={props.screen.layout.hideRequiredMarker === true}
            >
              {renderBeforeFormSlot(model)}
              {showsIntroBox(model) && renderIntroBox(model)}
              {props.leadContent}
              {props.aboveSections?.(form.snapshot.values)}
              {sections.showsAllRequiredHint &&
                !state.insideDrawer &&
                !showsIntroBox(model) &&
                renderAllRequiredHint(model)}
              {renderDraftPicker(model)}
              {renderWizardProgress(model)}
              {state.isTabs && state.isStepped && renderTabStrip(model)}
              {renderEditSections(model)}
              {renderFillNotice(model)}
              {renderMailtoNote(model)}
              {props.belowSections?.(form.snapshot.values)}
              {!model.layout.isScreenForm && renderSidebarSlot(model)}
              {renderAfterFormSlot(model)}
              {renderLiveFocus(model)}
              {renderDeleteDialog(model)}
            </RequiredMarkerScope>
          </FieldIconsHiddenProvider>
        </Form>
      </FormUploadTrackerProvider>
    </ExtensionFormRegistryProvider>
  );
}
