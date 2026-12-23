import type { DispatcherError, FormValues, SubmitResult } from "../headless/index.ts";
import { groupIssuesByPath } from "../headless/index.ts";
import { hasIssueWithoutRenderedField } from "./render-edit-logic.ts";
import type { RenderEditEngineBase } from "./render-edit-render-model.ts";
import type { RenderEditSubmitOptions } from "./render-edit-submit.ts";

export function createSubmitResultHandlers<TValues extends FormValues, TCtx>({
  props,
  state,
  form,
  draft,
  sections,
  draftActions,
  nav,
}: RenderEditEngineBase<TValues, TCtx>) {
  const { controller } = form;
  const { customSubmit } = props;
  const { submittedRef } = draft.refs;

  // `isNoOp: true` (payloadMode "changes", pre-filled form submitted
  // untouched) means controller.submit() never called dispatcher.write
  // — nothing to discard, and discarding here would delete a draft the
  // form never persisted. Awaited, not fire-and-forget:
  // `onSubmit` typically navigates away and unmounts this form, which
  // would abort an in-flight discard and leave the draft behind after
  // a successful submit.
  // Resolves to whether the extension sections persisted (true when none ran).
  async function handleSubmitSuccess(
    isNoOp: boolean,
    createdEntityId: string | undefined,
    saveNow: boolean,
  ): Promise<boolean> {
    state.setFormError(null);
    state.setExtraDeleteIssues([]);
    form.live.clearAfterSave();
    if (!isNoOp) {
      submittedRef.current = true;
      await draftActions.discardDraft();
    }
    const extensionsPersisted = await nav.persistExtensions(createdEntityId, saveNow);
    if (extensionsPersisted) state.extensionDirtyRef.current = false;
    return extensionsPersisted;
  }

  function jumpToFirstErroringStep(fieldPaths: readonly string[]): void {
    // skip: unstepped layouts have no step to jump to
    if (!state.isStepped) return;
    const step = nav.findFirstErroringStep(fieldPaths);
    if (step !== undefined) nav.jumpToStep(step);
  }

  // Root-level `.refine()`/cross-field issues from controller.validate()
  // — same "jump to the erroring step" treatment as a server field
  // error below, sourced from the freshly-validated snapshot.
  function handleValidationBlocked(): void {
    // A rejected delete is stale now and would take the scroll from the invalid field.
    if (state.formErrorSource === "delete") state.setFormError(null);
    state.setFocusFirstErrorKey((key) => key + 1);
    jumpToFirstErroringStep(Object.keys(controller.getSnapshot().errors));
  }

  // Someone saved first: fetch their version and merge it, so the next save carries the new
  // version and the user keeps their input instead of being offered a discarding reload.
  function mergesInsteadOfReloading(error: DispatcherError): boolean {
    return (
      props.adoptServerChanges === true &&
      props.onReload !== undefined &&
      error.code === "version_conflict" &&
      form.live.canMergeAgain()
    );
  }

  function showBannerAfterConflict(error: DispatcherError): void {
    state.setFormErrorSource("submit");
    state.setFormError(error);
    state.setFocusFirstErrorKey((key) => key + 1);
  }

  async function mergeAfterConflict(
    error: DispatcherError,
    options: RenderEditSubmitOptions<TValues> | undefined,
  ): Promise<void> {
    // The same save again: without its options a footer action would lose its patch, and "Save and
    // close" on a wizard step would only step on.
    form.live.beginConflictMerge(
      () => void draft.refs.handleSubmitRef.current({ ...options, isRepeat: true }),
    );
    try {
      const outcome = await props.onReload?.();
      if (outcome === "failed") {
        // No fresh record arrived: a second save with the old version would only conflict again.
        form.live.cancelConflictMerge();
        showBannerAfterConflict(error);
        return;
      }
      form.live.finishConflictMerge();
    } catch {
      // The refetch failed: no merge will come, so no automatic second save may stay armed.
      form.live.cancelConflictMerge();
      showBannerAfterConflict(error);
    }
  }

  function handleSubmitError(
    error: DispatcherError,
    options?: RenderEditSubmitOptions<TValues>,
  ): void {
    if (mergesInsteadOfReloading(error)) {
      state.setFormError(null);
      void mergeAfterConflict(error, options);
      return;
    }
    const fieldIssues = error.details?.fields ?? [];
    const issuePaths = fieldIssues.map((i) => i.path);
    state.setFocusFirstErrorKey((key) => key + 1);
    // controller.submit() writes server issues into the controller itself;
    // customSubmit bypasses it, so push them here to reach the fields.
    if (customSubmit !== undefined && fieldIssues.length > 0) {
      controller.setErrors(groupIssuesByPath(fieldIssues));
    }
    // A server field error on a step the form isn't currently showing is
    // otherwise invisible — jump to the first step that contains one of
    // the errored fields. For tabs this is what keeps the submit from
    // blocking in silence, the failure mode the boot-validator used to
    // prevent by rejecting the layout outright. An issue no
    // rendered field can show (`version`, `id`, a root-level refine, a
    // hidden field) keeps the banner, jump or not.
    jumpToFirstErroringStep(issuePaths);
    state.setExtraDeleteIssues([]);
    state.setFormErrorSource("submit");
    state.setFormError(
      hasIssueWithoutRenderedField(
        issuePaths,
        sections.filteredSections,
        new Set(Object.keys(props.formDerivation?.derive ?? {})),
      )
        ? error
        : null,
    );
  }

  // Form-level errors (without field-level details) go to the banner.
  // Field errors flow via snapshot.errors into the individual fields.
  // Synchronous on purpose: awaiting here would defer the state updates by a
  // microtask and let React render intermediate states.
  function applySubmitFailure(
    result: Exclude<SubmitResult<unknown>, { isSuccess: true }>,
    options?: RenderEditSubmitOptions<TValues>,
  ): void {
    if (result.validationBlocked) handleValidationBlocked();
    else handleSubmitError(result.error, options);
  }

  return { handleSubmitSuccess, applySubmitFailure, handleSubmitError };
}
