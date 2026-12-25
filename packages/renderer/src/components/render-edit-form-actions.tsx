import type { ReactNode } from "react";
import type { FormValues } from "../headless/index.ts";
import {
  FOOTER_ACTION_ROLE_PROP,
  NARROW_LABEL_PROP,
  STICKY_PRIMARY_ACTION_PROP,
} from "../primitives.tsx";
import { SUBMIT_LABEL_PROP } from "../submit-label-prop.ts";
import { EditSlotMount } from "./edit-mounts.tsx";
import { dryRunFieldIssues } from "./render-edit-helpers.tsx";
import { isSubmitBlockedByLayoutCondition, resolveExtensionEntityId } from "./render-edit-logic.ts";
import { MailtoActions } from "./render-edit-mailto.tsx";
import type { RenderEditModel } from "./render-edit-render-model.ts";
import type { RenderEditState } from "./use-render-edit-state.ts";

function isSubmitHeldBack(state: RenderEditState): boolean {
  return state.isSubmitting || state.pendingUploads > 0;
}

function renderWizardBackButton<TValues extends FormValues, TCtx>({
  engine: { state, nav },
  footer,
}: RenderEditModel<TValues, TCtx>): ReactNode {
  const { Button } = state.primitives;
  return (
    footer.showWizardBack && (
      <Button
        type="button"
        variant="secondary"
        icon="chevron-left"
        onClick={nav.handleWizardBack}
        testId="render-edit-wizard-back"
        {...{ [FOOTER_ACTION_ROLE_PROP]: "back" as const }}
      >
        {state.translate("kumiko.actions.back")}
      </Button>
    )
  );
}

function renderFooterSlot<TValues extends FormValues, TCtx>({
  engine: { props, state, form, draft, sections, steps },
  footer,
}: RenderEditModel<TValues, TCtx>): ReactNode {
  const footerSlot = props.screen.slots?.footer;
  return (
    footerSlot !== undefined && (
      <EditSlotMount
        slot={footerSlot}
        slotName="footer"
        screenId={props.screen.id}
        entityName={sections.vm.entityName}
        entityId={resolveExtensionEntityId(props.entityId, sections.vm.id)}
        values={form.snapshot.values}
        markSaved={draft.markSaved}
        {...(props.onReload !== undefined && { reloadHost: props.onReload })}
        hasUnsavedChanges={footer.hasUnsavedInput}
        wizardStep={
          state.isWizard ? { index: steps.currentStep, isLast: steps.isLastWizardStep } : undefined
        }
      />
    )
  );
}

function renderSaveAndCloseButton<TValues extends FormValues, TCtx>({
  engine: { props, state, steps, handleSubmit },
  footer,
}: RenderEditModel<TValues, TCtx>): ReactNode {
  const { Button } = state.primitives;
  const saveAndCloseOnCreate = props.screen.layout.wizard?.saveAndCloseOnCreate === true;
  return (
    state.isWizard &&
    (!steps.isLastWizardStep || saveAndCloseOnCreate) &&
    footer.showsSubmit &&
    (!state.isCreateMode || saveAndCloseOnCreate) && (
      <Button
        type="button"
        variant="ghost"
        disabled={isSubmitHeldBack(state) || props.disabled}
        onClick={() => void handleSubmit({ saveNow: true })}
        testId="render-edit-wizard-save-close"
        {...{ [STICKY_PRIMARY_ACTION_PROP]: true }}
      >
        {state.translate("kumiko.wizard.save-and-close")}
      </Button>
    )
  );
}

function renderWizardNextButton<TValues extends FormValues, TCtx>({
  engine: { state },
  footer,
}: RenderEditModel<TValues, TCtx>): ReactNode {
  const { Button } = state.primitives;
  const { translate } = state;
  return (
    footer.showWizardNext && (
      <Button
        type="submit"
        variant="primary"
        iconEnd="chevron-right"
        testId="render-edit-wizard-next"
        {...{
          [FOOTER_ACTION_ROLE_PROP]: "primary" as const,
          [NARROW_LABEL_PROP]: translate("kumiko.actions.next"),
        }}
      >
        {footer.nextStepTitle !== undefined
          ? translate("kumiko.wizard.next-with-title", { title: footer.nextStepTitle })
          : translate("kumiko.actions.next")}
      </Button>
    )
  );
}

function renderFooterActionButtons<TValues extends FormValues, TCtx>({
  engine: { props, state, handleSubmit },
  footer,
}: RenderEditModel<TValues, TCtx>): ReactNode {
  const { Button } = state.primitives;
  return (
    footer.showSubmit &&
    props.footerActions?.map((action) => (
      <Button
        key={action.id}
        type="button"
        variant={action.variant ?? "secondary"}
        {...(action.icon !== undefined && { icon: action.icon })}
        disabled={isSubmitHeldBack(state) || props.disabled}
        onClick={() => {
          void handleSubmit({ payloadPatch: action.patch as Partial<TValues> }); // @cast-boundary form-values
        }}
        testId={`render-edit-footer-action-${action.id}`}
      >
        {state.translate(action.label)}
      </Button>
    ))
  );
}

function renderDiscardButton<TValues extends FormValues, TCtx>({
  engine: { props, state, form },
  footer,
}: RenderEditModel<TValues, TCtx>): ReactNode {
  const { Button } = state.primitives;
  const { unsavedCount } = footer;
  return (
    footer.hasDirtyFooter &&
    footer.showsSubmit &&
    unsavedCount !== undefined &&
    unsavedCount > 0 && (
      <Button
        type="button"
        variant="ghost"
        disabled={state.isSubmitting || props.disabled}
        onClick={() => form.controller.reset()}
        testId="render-edit-discard"
        {...{ [STICKY_PRIMARY_ACTION_PROP]: true }}
      >
        {state.translate("kumiko.form.discard")}
      </Button>
    )
  );
}

// Fields with a shown error plus changed fields the schema rejects, even if the user has not left
// them yet (their error is not drawn until blur, but Save must not go through).
function fieldsBlockingSubmit<TValues extends FormValues, TCtx>({
  engine: { props, form },
}: RenderEditModel<TValues, TCtx>): ReadonlySet<string> {
  if (props.disableSubmitOnFieldErrors !== true) return new Set();
  const { snapshot } = form;
  const blocking = new Set(Object.keys(snapshot.errors).map(rootFieldName));
  if (props.schema !== undefined) {
    for (const issue of dryRunFieldIssues(props.schema, snapshot, undefined, false)) {
      const fieldName = rootFieldName(issue.path);
      if (fieldName in snapshot.changes) blocking.add(fieldName);
    }
  }
  return blocking;
}

export function rootFieldName(path: string): string {
  return path.split(".")[0] ?? path;
}

function renderBlockedFieldsHint<TValues extends FormValues, TCtx>(
  { engine: { state } }: RenderEditModel<TValues, TCtx>,
  blockedCount: number,
): ReactNode {
  const { Text } = state.primitives;
  if (blockedCount === 0) return null;
  const label =
    blockedCount === 1
      ? state.translate("kumiko.form.fieldsToCheck.one")
      : state.translate("kumiko.form.fieldsToCheck.other", { count: blockedCount });
  return (
    <Text variant="small" announce testId="render-edit-fields-to-check">
      {label}
    </Text>
  );
}

function isSubmitDisabled<TValues extends FormValues, TCtx>(
  { engine: { props, state, form }, footer }: RenderEditModel<TValues, TCtx>,
  blockedFieldCount: number,
): boolean {
  const isPristine =
    form.snapshot.isUnchanged &&
    !state.extensionDirty &&
    !footer.isFieldlessSubmitForm &&
    !state.insideDrawer &&
    props.submitWithoutChanges !== true;
  return (
    isPristine ||
    isSubmitHeldBack(state) ||
    props.disabled ||
    props.submitBlocked ||
    blockedFieldCount > 0 ||
    isSubmitBlockedByLayoutCondition(props.screen.layout, form.snapshot.values)
  );
}

export function resolveSubmitLabelKey<TValues extends FormValues, TCtx>({
  engine: { props, state },
  footer,
}: RenderEditModel<TValues, TCtx>): string {
  if (props.submitLabel !== undefined) return props.submitLabel;
  if (state.isWizard) return "kumiko.actions.finish";
  return footer.hasDirtyFooter ? "kumiko.form.saveChanges" : "kumiko.actions.save";
}

/** The submit button text: an already translated `submitLabelText`, else the translated label key. */
export function resolveSubmitLabelText<TValues extends FormValues, TCtx>(
  model: RenderEditModel<TValues, TCtx>,
): string {
  return (
    model.engine.props.submitLabelText ?? model.engine.state.translate(resolveSubmitLabelKey(model))
  );
}

function renderSubmitButton<TValues extends FormValues, TCtx>(
  model: RenderEditModel<TValues, TCtx>,
  blockedFieldCount: number,
): ReactNode {
  const { props, state } = model.engine;
  const { Button } = state.primitives;
  if (model.footer.showSubmit && props.mailto !== undefined) {
    return (
      <MailtoActions
        {...{ [STICKY_PRIMARY_ACTION_PROP]: true }}
        model={model}
        mailto={props.mailto}
        disabled={isSubmitDisabled(model, blockedFieldCount)}
      />
    );
  }
  return (
    model.footer.showSubmit && (
      <Button
        type="submit"
        disabled={isSubmitDisabled(model, blockedFieldCount)}
        {...(props.submitBlocked &&
          props.submitBlockedReason !== undefined && { title: props.submitBlockedReason })}
        loading={state.isSubmitting}
        variant={props.submitVariant ?? "primary"}
        testId="render-edit-submit"
        {...((props.submitLabel !== undefined || props.submitLabelText !== undefined) && {
          [SUBMIT_LABEL_PROP]: true,
        })}
      >
        {resolveSubmitLabelText(model)}
      </Button>
    )
  );
}

export function renderFormActions<TValues extends FormValues, TCtx>(
  model: RenderEditModel<TValues, TCtx>,
): ReactNode {
  const blockedFieldCount = fieldsBlockingSubmit(model).size;
  return (
    <>
      {renderWizardBackButton(model)}
      {renderFooterSlot(model)}
      {renderSaveAndCloseButton(model)}
      {renderWizardNextButton(model)}
      {renderFooterActionButtons(model)}
      {renderDiscardButton(model)}
      {renderBlockedFieldsHint(model, blockedFieldCount)}
      {renderSubmitButton(model, blockedFieldCount)}
      {model.engine.sections.writeFormFooterAction}
    </>
  );
}
