import {
  type Dispatcher,
  type DispatcherError,
  type FieldIssue,
  generateRequestId,
  type WriteResult,
} from "../dispatcher/index.ts";
import { rebaseTo } from "./form-baseline.ts";
import { validateForm } from "./form-errors.ts";
import type { FormState } from "./form-state.ts";
import { snapshotWithPayloadPatch, stripUntouchedEmptyStrings } from "./form-values.ts";
import type {
  FormControllerOptions,
  FormSnapshot,
  FormValues,
  SubmitConfig,
  SubmitOverrides,
  SubmitResult,
} from "./types.ts";
import { groupIssuesByPath } from "./zod-bridge.ts";

// Only a form submit keeps its requestId for the retry, so only it may promise no double save (within IDEMPOTENCY_TTL_SECONDS).
const UNANSWERED_SUBMIT_I18N_KEY = "dispatcher.errors.submit-unanswered";

type Attempt = { readonly requestId: string; readonly fingerprint: string };

type OutgoingSubmit<TValues extends FormValues> = {
  readonly config: SubmitConfig<TValues>;
  readonly dispatcher: Dispatcher;
  readonly payload: unknown;
  /** What the server gets to see, and so the baseline after a success. */
  readonly sent: FormSnapshot<TValues>;
  readonly payloadPatch: Partial<TValues> | undefined;
};

export function createFormSubmitter<TValues extends FormValues, TCtx>(
  form: FormState<TValues, TCtx>,
  options: FormControllerOptions<TValues, TCtx>,
) {
  // A second submit() while one is pending awaits the same promise: a double-click
  // must not write twice, and two rebases would mis-align the baseline.
  let inFlight: Promise<unknown> | null = null;
  const retryKeys = createRetryKeys();

  async function submit<TData = unknown>(
    overrides?: SubmitOverrides<TValues>,
  ): Promise<SubmitResult<TData>> {
    const config = options.submit;
    if (!config) {
      throw new Error(
        "createFormController: submit() called without a `submit` config. Configure `{ dispatcher, type }` on the controller or drive dispatching manually.",
      );
    }
    if (inFlight) return inFlight as Promise<SubmitResult<TData>>;

    if (!validateForm(form, options, config.validateScope, { includeRoot: true })) {
      return { validationBlocked: true, isSuccess: false };
    }

    // Captured at submit time: the user may keep typing while the write is in flight.
    const payloadPatch = overrides?.payloadPatch;
    const current = form.store.getSnapshot();
    const sent =
      payloadPatch === undefined ? current : snapshotWithPayloadPatch(current, payloadPatch);
    if (isUnchangedDelta(config, sent)) {
      return {
        validationBlocked: false,
        isSuccess: true,
        isNoOp: true,
        data: sent.values as unknown as TData,
      };
    }
    const omitFields = [...(config.omitFields ?? []), ...(overrides?.omitFields ?? [])];
    const payload = buildSubmitPayload(config, sent, omitFields, form.forceIncludeEmpty);

    // Checked only right before the write: a blocked or no-op submit must not fail
    // just because no dispatcher was ever wired up.
    const { dispatcher } = config;
    if (!dispatcher) return missingDispatcherResult();

    const outgoing = { config, dispatcher, payload, sent, payloadPatch };
    const writeInFlight = sendSubmit<TValues, TCtx, TData>(form, retryKeys, outgoing);
    inFlight = writeInFlight;
    try {
      return await writeInFlight;
    } finally {
      inFlight = null;
    }
  }

  async function trackWrite<TResult>(write: () => Promise<TResult>): Promise<TResult> {
    const writing = write();
    inFlight = writing;
    try {
      return await writing;
    } finally {
      inFlight = null;
    }
  }

  return { submit, trackWrite, pending: () => inFlight };
}

// The server caches every answer (errors too) under the requestId, so the key may
// only be reused for an identical retry after a transport failure.
function createRetryKeys() {
  let unanswered: Attempt | null = null;
  return {
    attemptFor(type: string, payload: unknown): Attempt {
      const fingerprint = JSON.stringify([type, payload]);
      const requestId =
        unanswered?.fingerprint === fingerprint ? unanswered.requestId : generateRequestId();
      return { requestId, fingerprint };
    },
    record(attempt: Attempt, result: WriteResult): void {
      unanswered = isTransportFailure(result) ? attempt : null;
    },
  };
}

async function sendSubmit<TValues extends FormValues, TCtx, TData>(
  form: FormState<TValues, TCtx>,
  retryKeys: ReturnType<typeof createRetryKeys>,
  { config, dispatcher, payload, sent, payloadPatch }: OutgoingSubmit<TValues>,
): Promise<SubmitResult<TData>> {
  const attempt = retryKeys.attemptFor(config.type, payload);
  const { requestId } = attempt;
  const result = await dispatcher.write<TData>(config.type, payload, { requestId });
  retryKeys.record(attempt, result);

  if (!result.isSuccess) {
    const shown = showServerErrors(form, result.error, config.serverFieldPathPrefix);
    const error =
      isTransportFailure(result) && !config.answerHoldsSecret
        ? { ...shown, i18nKey: UNANSWERED_SUBMIT_I18N_KEY }
        : shown;
    return { validationBlocked: false, isSuccess: false, isNoOp: false, error };
  }
  rememberSentEmpties(payload, form.forceIncludeEmpty);
  // The saved patch joins the form, or a later "values" Save would send the old
  // value and undo the footer action.
  if (payloadPatch !== undefined) form.values = { ...form.values, ...payloadPatch };
  rebaseTo(form, sent.values);
  return { validationBlocked: false, isSuccess: true, isNoOp: false, data: result.data };
}

// Puts the server's field errors on the form and returns the error with form-field paths.
function showServerErrors<TValues extends FormValues, TCtx>(
  form: FormState<TValues, TCtx>,
  error: DispatcherError,
  prefix: string | undefined,
): DispatcherError {
  const serverFields = error.details?.fields;
  if (!serverFields || serverFields.length === 0) return error;
  const fields = prefix ? stripServerFieldPathPrefix(serverFields, prefix) : serverFields;
  form.errors = Object.freeze(groupIssuesByPath(fields));
  form.invalidate();
  if (!prefix) return error;
  return { ...error, details: { ...error.details, fields } };
}

// A "changes" submit with nothing changed succeeds without a write. buildPayload wins
// over payloadMode when both are set.
function isUnchangedDelta<TValues extends FormValues>(
  config: SubmitConfig<TValues>,
  snapshot: FormSnapshot<TValues>,
): boolean {
  if (config.buildPayload) return false;
  return config.payloadMode === "changes" && snapshot.isUnchanged;
}

function buildSubmitPayload<TValues extends FormValues>(
  config: SubmitConfig<TValues>,
  snapshot: FormSnapshot<TValues>,
  omitFields: readonly string[],
  forceIncludeEmpty: ReadonlySet<string>,
): unknown {
  const withoutSeeds = (): TValues =>
    stripUntouchedEmptyStrings(snapshot.values, snapshot.initial, forceIncludeEmpty);
  let payload: unknown;
  if (config.buildPayload) {
    payload = config.buildPayload(snapshot, omitPayloadFields(withoutSeeds(), omitFields));
  } else {
    payload = config.payloadMode === "changes" ? snapshot.changes : withoutSeeds();
  }
  // A prefix means the builder nested the values under a key, so a
  // top-level omit would hit wrapper keys instead of form fields.
  if (config.serverFieldPathPrefix !== undefined) return payload;
  return omitPayloadFields(payload, omitFields);
}

function omitPayloadFields(payload: unknown, omitFields: readonly string[]): unknown {
  if (omitFields.length === 0) return payload;
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) return payload;
  return Object.fromEntries(Object.entries(payload).filter(([key]) => !omitFields.includes(key)));
}

// Returned, not thrown, so RenderEdit's banner shows the misconfiguration instead of
// an unhandled rejection on save.
function missingDispatcherResult<TData>(): SubmitResult<TData> {
  return {
    validationBlocked: false,
    isSuccess: false,
    isNoOp: false,
    error: {
      code: "misconfigured",
      httpStatus: 500,
      i18nKey: "errors.internal",
      message:
        "createFormController: submit() called without a dispatcher (dispatcher was absent when the form mounted). Pass `submit.dispatcher` explicitly, or mount a <DispatcherProvider> above this form.",
    },
  };
}

function isTransportFailure(result: WriteResult): boolean {
  return (
    !result.isSuccess &&
    result.error.httpStatus === 0 &&
    (result.error.code === "network_error" || result.error.code === "aborted")
  );
}

// Intentional empty clears are remembered so post-rebase submits keep them.
function rememberSentEmpties(payload: unknown, forceIncludeEmpty: Set<string>): void {
  // skip: a custom builder may send something without named fields
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return;
  for (const [key, value] of Object.entries(payload)) {
    if (value === "") forceIncludeEmpty.add(key);
    else forceIncludeEmpty.delete(key);
  }
}

// Paths without the prefix (hook-level errors, "(root)") pass through unchanged.
function stripServerFieldPathPrefix(
  issues: readonly FieldIssue[],
  prefix: string,
): readonly FieldIssue[] {
  return issues.map((issue) =>
    issue.path.startsWith(prefix) ? { ...issue, path: issue.path.slice(prefix.length) } : issue,
  );
}
