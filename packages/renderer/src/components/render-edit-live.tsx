import { type ReactNode, useEffect } from "react";
import type { EditFieldViewModel, FormValues } from "../headless/index.ts";
import type { RenderEditEngineBase, RenderEditModel } from "./render-edit-render-model.ts";
import { displayTextOf } from "./render-field-control.tsx";
import type { RenderEditLive } from "./use-render-edit-live-adopt.ts";

type ShownField = { readonly field: EditFieldViewModel; readonly stepIndex: number };

// Fields in section order, so "the first undecided one" is the first one the user meets.
function shownFields<TValues extends FormValues, TCtx>(
  engine: RenderEditEngineBase<TValues, TCtx>,
): readonly ShownField[] {
  return engine.sections.filteredSections.flatMap((section, stepIndex) =>
    section.kind === "fields" ? section.fields.map((field) => ({ field, stepIndex })) : [],
  );
}

// A conflict on a field no section shows (hidden by a condition) cannot be decided by the user,
// so it neither blocks the save nor appears in the banner.
export function undecidedFieldsInOrder<TValues extends FormValues, TCtx>(
  engine: RenderEditEngineBase<TValues, TCtx>,
): readonly ShownField[] {
  const { conflicts } = engine.form.live;
  return shownFields(engine).filter(
    ({ field }) => field.field in conflicts && field.visible && !field.readOnly,
  );
}

function isOnCurrentScreen<TValues extends FormValues, TCtx>(
  engine: RenderEditEngineBase<TValues, TCtx>,
  shown: ShownField,
): boolean {
  return !engine.state.isStepped || shown.stepIndex === engine.steps.currentStep;
}

export function leadToField<TValues extends FormValues, TCtx>(
  engine: RenderEditEngineBase<TValues, TCtx>,
  shown: ShownField,
): void {
  if (!isOnCurrentScreen(engine, shown)) engine.nav.jumpToStep(shown.stepIndex);
  engine.form.live.requestFocus(shown.field.field);
}

// Used by the submit path: a save with undecided fields does not send, it leads to the first one.
export function refuseSaveWhileUndecided<TValues extends FormValues, TCtx>(
  engine: RenderEditEngineBase<TValues, TCtx>,
): boolean {
  const first = undecidedFieldsInOrder(engine)[0];
  if (first === undefined) return false;
  engine.form.live.refuseSaveWhileUndecided();
  leadToField(engine, first);
  return true;
}

// Remounted per request (key), so asking for the same field twice focuses it twice.
function FocusRequest({
  field,
  takeButtons,
}: {
  readonly field: string;
  readonly takeButtons: RenderEditLive["takeButtons"];
}) {
  useEffect(() => {
    const target = takeButtons.current.get(field);
    // A phone button has no scrollIntoView; its banner names the fields.
    target?.scrollIntoView?.({ block: "center" });
    target?.focus?.();
  }, [field, takeButtons]);
  return null;
}

export function renderLiveFocus<TValues extends FormValues, TCtx>(
  model: RenderEditModel<TValues, TCtx>,
): ReactNode {
  const { focusRequest, takeButtons } = model.engine.form.live;
  return focusRequest === null ? null : (
    <FocusRequest key={focusRequest.nonce} field={focusRequest.field} takeButtons={takeButtons} />
  );
}

export function renderLiveNotice<TValues extends FormValues, TCtx>(
  model: RenderEditModel<TValues, TCtx>,
): ReactNode | undefined {
  const { engine } = model;
  const { state, form } = engine;
  const { live } = form;
  const { Banner, Button, Text } = state.primitives;
  const { translate } = state;
  const undecided = undecidedFieldsInOrder(engine);
  const labelOf = (name: string): string =>
    shownFields(engine).find(({ field }) => field.field === name)?.field.label ?? name;
  const refused = live.saveRefused && undecided.length > 0;
  if (live.notice.length === 0 && !refused) return undefined;
  const fieldNames = refused ? undecided.map(({ field }) => field.field) : live.notice;
  const fields = fieldNames.map(labelOf).join(", ");
  // A field on another tab or step is reached from here; one on screen has its own buttons.
  const links = undecided
    .filter((shown) => !isOnCurrentScreen(engine, shown))
    .map((shown) => (
      <Button
        key={shown.field.field}
        type="button"
        variant="link"
        onClick={() => leadToField(engine, shown)}
        testId={`render-edit-live-goto-${shown.field.field}`}
      >
        {shown.field.label}
      </Button>
    ));
  const textKey = refused
    ? "kumiko.form.live.chooseFirst"
    : live.notSavedYet
      ? "kumiko.form.live.changedNotSaved"
      : "kumiko.form.live.changed";
  return (
    <Banner
      variant={refused ? "warning" : "info"}
      live="polite"
      testId={refused ? "render-edit-live-refused" : "render-edit-live-notice"}
      actions={[
        ...links,
        <Button
          key="dismiss"
          type="button"
          variant="secondary"
          onClick={live.dismissNotice}
          testId="render-edit-live-dismiss"
        >
          {translate("kumiko.form.live.dismiss")}
        </Button>,
      ]}
    >
      <Text>{translate(textKey, { fields })}</Text>
    </Banner>
  );
}

// Their value in the read-view format, and the two ways to settle it; typing in the field above
// settles nothing.
export function liveConflictAppendix<TValues extends FormValues, TCtx>(
  model: RenderEditModel<TValues, TCtx>,
  field: EditFieldViewModel,
): ReactNode | undefined {
  const { state, form } = model.engine;
  const { live } = form;
  if (!(field.field in live.conflicts)) return undefined;
  const { Button, Grid, Text } = state.primitives;
  const { translate } = state;
  const theirs = displayTextOf(
    { ...field, value: live.conflicts[field.field] },
    state.appLocale,
    translate,
  );
  return (
    <Grid columns="auto" tight>
      <Text variant="muted" testId={`render-edit-live-theirs-${field.field}`}>
        {translate("kumiko.form.live.theirValue", { value: theirs })}
      </Text>
      <Button
        type="button"
        variant="link"
        size="sm"
        onClick={() => live.takeTheirs(field.field)}
        ref={(button: HTMLButtonElement | null) => {
          if (button === null) live.takeButtons.current.delete(field.field);
          else live.takeButtons.current.set(field.field, button);
        }}
        testId={`render-edit-live-take-${field.field}`}
      >
        {translate("kumiko.form.live.takeTheirs")}
      </Button>
      <Button
        type="button"
        variant="link"
        size="sm"
        onClick={() => live.keepMine(field.field)}
        testId={`render-edit-live-keep-${field.field}`}
      >
        {translate("kumiko.form.live.keepMine")}
      </Button>
    </Grid>
  );
}
