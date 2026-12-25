import { type ReactNode, useRef } from "react";
import type { FormValues } from "../headless/index.ts";
import { renderErrorBanners } from "./render-edit-banners.tsx";
import { resolveSubmitLabelText } from "./render-edit-form-actions.tsx";
import type { RenderEditModel } from "./render-edit-render-model.ts";

function hasNothingToFillIn<TValues extends FormValues, TCtx>(
  model: RenderEditModel<TValues, TCtx>,
): boolean {
  return model.engine.sections.vm.sections.every(
    (section) =>
      section.kind === "fields" &&
      (!section.visible || section.fields.every((field) => !field.visible)),
  );
}

/** What the dialog says: what happens next. A form with nothing to say stays a page. */
function confirmSentence<TValues extends FormValues, TCtx>(
  model: RenderEditModel<TValues, TCtx>,
): string {
  return [model.engine.props.confirmInDialog?.sentence, model.titles.formSubtitle]
    .filter((part) => part !== undefined && part !== "")
    .join(" ");
}

export function asksInDialog<TValues extends FormValues, TCtx>(
  model: RenderEditModel<TValues, TCtx>,
): boolean {
  const ask = model.engine.props.confirmInDialog;
  return (
    ask !== undefined &&
    hasNothingToFillIn(model) &&
    (ask.content !== undefined || confirmSentence(model) !== "")
  );
}

/** A form without any input is a question, so it is asked in a dialog instead of on an empty page. */
export function RenderEditConfirmDialog<TValues extends FormValues, TCtx>({
  model,
}: {
  readonly model: RenderEditModel<TValues, TCtx>;
}): ReactNode {
  const { props, state, form, draft, handleSubmit } = model.engine;
  const { Dialog } = state.primitives;
  const running = useRef(false);
  const submitted = useRef(false);
  const hasFailed = useRef(false);
  if (state.formError !== null) hasFailed.current = true;

  const confirm = async (): Promise<void> => {
    // A sent write stays sent: the dialog can outlive it until the screen around it leaves.
    if (running.current || draft.refs.submittedRef.current) return;
    running.current = true;
    try {
      await handleSubmit();
    } finally {
      running.current = false;
      submitted.current = true;
      // The dialog's own close follows the confirm at once. A sheet that keeps itself open
      // after a throw sends none, and the mark must not swallow the person's next cancel.
      setTimeout(() => {
        submitted.current = false;
      }, 0);
    }
  };
  // The dialog asks to be closed after a confirm too; success navigates on its own and a
  // failure has to stay readable, so only a real cancel leaves.
  const onOpenChange = (open: boolean): void => {
    if (open || running.current || draft.refs.submittedRef.current) return;
    if (submitted.current) {
      submitted.current = false;
      return;
    }
    props.confirmInDialog?.onCancel();
  };
  const content = props.confirmInDialog?.content?.(form.snapshot.values);
  const errorBanner = renderErrorBanners(model);
  const description = [confirmSentence(model), props.submitBlockedReason ?? ""]
    .filter((part) => part !== "")
    .join(" ");

  return (
    <Dialog
      open
      onOpenChange={onOpenChange}
      // Without a title of its own the screen id would show; the action word names it instead.
      title={
        model.titles.formTitle === props.i18nScreenId
          ? resolveSubmitLabelText(model)
          : model.titles.formTitle
      }
      {...(description !== "" && { description })}
      confirmLabel={resolveSubmitLabelText(model)}
      variant={props.submitVariant === "danger" ? "danger" : "default"}
      confirmDisabled={props.submitBlocked === true}
      onConfirm={confirm}
      testId="render-edit-confirm"
    >
      {/* Without children a phone shows its system prompt; the first failure keeps them for good. */}
      {content || errorBanner || hasFailed.current ? (
        <>
          {content}
          {errorBanner}
        </>
      ) : undefined}
    </Dialog>
  );
}
