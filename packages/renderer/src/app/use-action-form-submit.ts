import type { ActionFormScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import { isPlainObject } from "@cosmicdrift/kumiko-types/type-guards";
import { useCallback, useEffect, useRef, useState } from "react";
import { useDispatcher } from "../context/dispatcher-context.tsx";
import type { QueryLoadOutcome } from "../context/query-hub.ts";
import type { FormValues, SubmitResult, Translate } from "../headless/index.ts";
import { useLocale } from "../i18n.tsx";
import { parseActionFormDownloads } from "./action-form-downloads.ts";
import { formatSummaryParams, resolveSuccessMessageParams } from "./action-form-summary.ts";
import { type ActionFormSuccessState, resolveSuccessFacts } from "./action-form-support.tsx";
import { useAppFeatures } from "./app-features-context.tsx";
import { type ActionNotice, useClientActionRuntime } from "./client-actions.tsx";
import type { FeatureSchema } from "./feature-schema.ts";
import { type useHandoffForScreen, useNav } from "./nav.tsx";
import {
  navigateAfterDrawerSubmit,
  navigateToRedirectTarget,
  redirectTargetAvailable,
  resolveRedirectTarget,
  resolveSuccessItems,
  resolveSuccessLinks,
  returnToWinsOverRedirect,
} from "./redirect-navigation.ts";
import { navigateToReturn, type useReturnTarget } from "./return-to.tsx";
import { dispatcherErrorText } from "./write-failed-error.ts";

// Without a message of its own, a form that resets, redirects or declares success content still confirms the write.
function showsDefaultSuccess(screen: ActionFormScreenDefinition, resultData: unknown): boolean {
  return (
    (screen.successLinks?.length ?? 0) > 0 ||
    (screen.successFacts?.length ?? 0) > 0 ||
    screen.successItems !== undefined ||
    screen.resetOnSuccess === true ||
    screen.redirect !== undefined ||
    parseActionFormDownloads(resultData).length > 0
  );
}

/** What happens after an actionForm write: toast or success box, form reset, and where the user ends up. */
export function useActionFormSubmit({
  schema,
  screen,
  translate,
  returnTarget,
  handoff,
  setConsumedHandoff,
  refetchLoadedValues,
  resetConfirmation,
  onSuccess,
  onDirtyChange,
}: {
  readonly schema: FeatureSchema;
  readonly screen: ActionFormScreenDefinition;
  readonly translate: Translate;
  readonly returnTarget: ReturnType<typeof useReturnTarget>;
  readonly handoff: ReturnType<typeof useHandoffForScreen>;
  readonly setConsumedHandoff: (handoff: ReturnType<typeof useHandoffForScreen>) => void;
  readonly refetchLoadedValues:
    | ((options?: { readonly hideForm: boolean }) => Promise<QueryLoadOutcome>)
    | undefined;
  readonly resetConfirmation: () => void;
  readonly onSuccess: (() => void) | undefined;
  readonly onDirtyChange: ((dirty: boolean) => void) | undefined;
}) {
  const nav = useNav();
  const appFeatures = useAppFeatures();
  const locale = useLocale().locale();
  const dispatcher = useDispatcher();
  const [success, setSuccess] = useState<ActionFormSuccessState | undefined>(undefined);
  // Bumped after a successful submit with resetOnSuccess: remounts RenderEdit, which
  // re-seeds the form from `initial` (prefill kept, typed values cleared).
  const [formEpoch, setFormEpoch] = useState(0);
  const [previewReloadCount, setPreviewReloadCount] = useState(0);
  // A slow label lookup of an earlier submit must not overwrite the banner of a later one.
  const successSequence = useRef(0);
  const isMounted = useRef(true);
  const hasUnsavedInput = useRef(false);
  useEffect(() => {
    isMounted.current = true;
    return () => {
      isMounted.current = false;
      successSequence.current += 1;
    };
  }, []);
  // A loaded record is stale after a write: reseed the form from the fresh one. The form is hidden
  // meanwhile, so nothing can be typed that the reseed would throw away.
  const reseedForm = useCallback(() => {
    const remountForm = (): void => setFormEpoch((epoch) => epoch + 1);
    if (refetchLoadedValues === undefined) remountForm();
    else void refetchLoadedValues({ hideForm: true }).finally(remountForm);
  }, [refetchLoadedValues]);
  const { notify } = useClientActionRuntime();
  const undoActionOf = useCallback(
    (
      undo: ActionFormScreenDefinition["undo"],
      data: unknown,
      sequence: number,
    ): ActionNotice["action"] => {
      const payload =
        undo === undefined || !isPlainObject(data) ? undefined : data[undo.payloadField];
      if (undo === undefined || payload === undefined || payload === null) return undefined;
      return {
        label: translate("kumiko.rowAction.undo"),
        onPress: () => {
          void dispatcher.write(undo.handler, payload).then((undone) => {
            if (!undone.isSuccess) {
              notify?.({ tone: "error", text: dispatcherErrorText(undone.error, translate) });
              return;
            }
            // The toast outlives a form that redirected or closed with its drawer.
            if (!isMounted.current) return;
            // After an edit or another submit the box is gone or belongs to that submit.
            if (successSequence.current === sequence) setSuccess(undefined);
            // Loading the record again replaces the form, so input typed since keeps the old one.
            if (refetchLoadedValues === undefined || hasUnsavedInput.current) return;
            void refetchLoadedValues().then((outcome) => {
              // Input typed while the record was loading wins over the fresh record.
              if (!isMounted.current || hasUnsavedInput.current) return;
              // Without a fresh record the form would show the undone values as if they were stored.
              if (outcome === "failed") reseedForm();
              else setFormEpoch((epoch) => epoch + 1);
            });
          });
        },
      };
    },
    [dispatcher, notify, translate, refetchLoadedValues, reseedForm],
  );
  const handleSubmitted = useCallback(
    (result: SubmitResult<unknown>, values: FormValues) => {
      successSequence.current += 1;
      const sequence = successSequence.current;
      setSuccess(undefined);
      if (!result.isSuccess) return;
      resetConfirmation();
      // An onlyWith redirect whose payload field is missing keeps the form open on its success box.
      const redirect =
        screen.redirect !== undefined && redirectTargetAvailable(screen.redirect, result.data)
          ? screen.redirect
          : undefined;
      setConsumedHandoff(handoff);
      // A failed placeholder lookup still delivers the message, with the raw submitted values.
      const resolveMessage = (deliver: (text: string) => void): void => {
        const messageKey = screen.successMessage;
        if (messageKey === undefined) return;
        const show = (params: Record<string, string>): void =>
          deliver(translate(messageKey, params));
        void resolveSuccessMessageParams(screen, schema.featureName, values, dispatcher, locale)
          .then(show)
          .catch(() => show(formatSummaryParams(values, locale)));
      };
      const showSuccessBox = (text: string | undefined): void => {
        if (successSequence.current !== sequence) return;
        const { data } = result;
        const content = {
          links: resolveSuccessLinks(
            screen.successLinks,
            data,
            schema,
            appFeatures,
            nav,
            translate,
          ),
          facts: resolveSuccessFacts(screen.successFacts, data, translate, locale),
          items: resolveSuccessItems(
            screen.successItems,
            data,
            schema,
            appFeatures,
            nav,
            translate,
          ),
          downloads: parseActionFormDownloads(data),
        };
        const hasContent = Object.values(content).some((entries) => entries.length > 0);
        if (text !== undefined || hasContent) setSuccess({ text, ...content });
      };
      const undo = undoActionOf(screen.undo, result.data, sequence);
      // A redirect or a closing drawer leaves the form, so the success box would never be seen, and
      // the box has no undo button: both cases toast the message.
      const toastsMessage =
        screen.successMessage !== undefined &&
        (redirect !== undefined ||
          onSuccess !== undefined ||
          (undo !== undefined && notify !== undefined));
      if (toastsMessage) {
        resolveMessage((text) =>
          notify?.({ tone: "success", text, ...(undo !== undefined && { action: undo }) }),
        );
      }
      if (onSuccess !== undefined) {
        onSuccess();
        navigateAfterDrawerSubmit({
          nav,
          redirect,
          resultData: result.data,
          schema,
          appFeatures,
        });
        return;
      }
      // Without a redirect the form stays put; returnTo only replaces an existing
      // navigation, and never one to a record screen (see redirectTargetsRecord).
      if (redirect === undefined) {
        if (toastsMessage) {
          showSuccessBox(undefined);
        } else if (screen.successMessage !== undefined) {
          resolveMessage(showSuccessBox);
        } else if (showsDefaultSuccess(screen, result.data)) {
          showSuccessBox(translate("kumiko.actionForm.success"));
        }
        if (screen.resetOnSuccess === true) {
          reseedForm();
        } else {
          setPreviewReloadCount((count) => count + 1);
        }
      } else if (returnToWinsOverRedirect(returnTarget, redirect, schema, appFeatures)) {
        navigateToReturn(nav, returnTarget);
      } else {
        navigateToRedirectTarget(
          nav,
          resolveRedirectTarget(redirect, result.data, schema, appFeatures),
        );
      }
    },
    [
      nav,
      screen,
      onSuccess,
      schema,
      appFeatures,
      returnTarget,
      dispatcher,
      locale,
      translate,
      notify,
      reseedForm,
      handoff,
      setConsumedHandoff,
      resetConfirmation,
      undoActionOf,
    ],
  );
  // The success box disappears with the next edit; a submit clears it itself.
  const handleDirtyChange = useCallback(
    (dirty: boolean) => {
      hasUnsavedInput.current = dirty;
      if (dirty) {
        successSequence.current += 1;
        setSuccess(undefined);
      }
      onDirtyChange?.(dirty);
    },
    [onDirtyChange],
  );
  return { success, formEpoch, previewReloadCount, handleSubmitted, handleDirtyChange };
}
