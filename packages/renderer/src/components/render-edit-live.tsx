import { type ReactNode, useEffect } from "react";
import type { EditFieldViewModel, FormValues } from "../headless/index.ts";
import type { RenderEditEngineBase, RenderEditModel } from "./render-edit-render-model.ts";
import { displayTextOf } from "./render-field-control.tsx";
import type { RenderEditLive } from "./use-render-edit-live-adopt.ts";

// A long text would bury the names of the other fields, or burst a button.
const MAX_SHORT_LENGTH = 24;

function shortText(...args: Parameters<typeof displayTextOf>): string | undefined {
  const text = displayTextOf(...args);
  return text === "" || text.length > MAX_SHORT_LENGTH ? undefined : text;
}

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
// so it neither blocks the save nor appears in the banner; `takeTheirsWhereHidden` settles it.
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

// Nobody can be asked about a hidden or read-only field, and sending the own value with the new
// version would overwrite the colleague's unnoticed.
export function takeTheirsWhereHidden<TValues extends FormValues, TCtx>(
  engine: RenderEditEngineBase<TValues, TCtx>,
): void {
  const { live } = engine.form;
  const askable = new Set(undecidedFieldsInOrder(engine).map(({ field }) => field.field));
  for (const field of Object.keys(live.conflicts)) {
    if (!askable.has(field)) live.takeTheirs(field);
  }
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
  const refused = live.saveRefused && undecided.length > 0;
  const nameField = (name: string): string => {
    const field = shownFields(engine).find((shown) => shown.field.field === name)?.field;
    if (field === undefined) return name;
    const taken = name in live.conflicts ? undefined : live.takenOver[name];
    if (refused || taken === undefined) return field.label;
    const [before, after] = [taken.before, taken.after].map((value) =>
      shortText({ ...field, value }, state.appLocale, translate),
    );
    return before === undefined || after === undefined
      ? field.label
      : `${field.label} (${before} → ${after})`;
  };
  if (live.notice.length === 0 && !refused) return undefined;
  const fieldNames = refused ? undecided.map(({ field }) => field.field) : live.notice;
  const fields = fieldNames.map(nameField).join(", ");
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

// Beside the label, so marking a field moves nothing while the user types further down.
export function liveTakenOverMark<TValues extends FormValues, TCtx>(
  model: RenderEditModel<TValues, TCtx>,
  field: EditFieldViewModel,
): ReactNode | undefined {
  const { state, form } = model.engine;
  if (!(field.field in form.live.takenOver) || field.field in form.live.conflicts) return undefined;
  const { Text } = state.primitives;
  return (
    <Text variant="small" testId={`render-edit-live-taken-${field.field}`}>
      {state.translate("kumiko.form.live.takenOver")}
    </Text>
  );
}

// Under the field: their value and the two ways to settle it (typing above settles nothing), then
// what keeping the own value means for the save.
export function liveFieldAppendix<TValues extends FormValues, TCtx>(
  model: RenderEditModel<TValues, TCtx>,
  field: EditFieldViewModel,
): ReactNode | undefined {
  const { state, form } = model.engine;
  const { live } = form;
  const { Button, Grid, Text } = state.primitives;
  const { translate } = state;
  if (!(field.field in live.conflicts)) {
    return live.keptMine.has(field.field) ? (
      <Text variant="muted" testId={`render-edit-live-mine-${field.field}`}>
        {translate("kumiko.form.live.mineApplies")}
      </Text>
    ) : undefined;
  }
  const theirField = { ...field, value: live.conflicts[field.field] };
  const theirs = displayTextOf(theirField, state.appLocale, translate);
  const theirsShort = shortText(theirField, state.appLocale, translate);
  const mineShort = shortText(field, state.appLocale, translate);
  return (
    <Grid columns={1} tight>
      <Text variant="muted" testId={`render-edit-live-theirs-${field.field}`}>
        {translate("kumiko.form.live.theirValue", { value: theirs })}
      </Text>
      <Button
        type="button"
        variant="secondary"
        size="sm"
        onClick={() => live.takeTheirs(field.field)}
        ref={(button: HTMLButtonElement | null) => {
          if (button === null) live.takeButtons.current.delete(field.field);
          else live.takeButtons.current.set(field.field, button);
        }}
        testId={`render-edit-live-take-${field.field}`}
      >
        {theirsShort === undefined
          ? translate("kumiko.form.live.takeTheirs")
          : translate("kumiko.form.live.takeValue", { value: theirsShort })}
      </Button>
      <Button
        type="button"
        variant="secondary"
        size="sm"
        onClick={() => live.keepMine(field.field)}
        testId={`render-edit-live-keep-${field.field}`}
      >
        {mineShort === undefined
          ? translate("kumiko.form.live.keepMine")
          : translate("kumiko.form.live.keepValue", { value: mineShort })}
      </Button>
    </Grid>
  );
}
