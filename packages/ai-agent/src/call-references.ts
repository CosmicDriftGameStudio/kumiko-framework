// @runtime client

// The model names an earlier call of the same response by position; on the
// proposal that position is bound to the call's toolCallId, because reads and
// held-back calls leave the card, so the model's N is not the card's step N.
const STEP_REFERENCE = /^\$step(\d+)\.id$/;
const BOUND_REFERENCE_PREFIX = "$result:";

function mapStrings(value: unknown, map: (text: string) => unknown): unknown {
  if (typeof value === "string") return map(value);
  if (Array.isArray(value)) return value.map((item) => mapStrings(item, map));
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, mapStrings(item, map)]),
    );
  }
  return value;
}

function mapRecordStrings(
  input: Readonly<Record<string, unknown>>,
  map: (text: string) => unknown,
): Readonly<Record<string, unknown>> {
  return Object.fromEntries(
    Object.entries(input).map(([key, item]) => [key, mapStrings(item, map)]),
  );
}

function collectStrings(value: unknown, into: string[]): string[] {
  if (typeof value === "string") into.push(value);
  else if (Array.isArray(value)) for (const item of value) collectStrings(item, into);
  else if (typeof value === "object" && value !== null) {
    for (const item of Object.values(value)) collectStrings(item, into);
  }
  return into;
}

/** The toolCallId a bound reference points at, or undefined for any other value. */
export function boundReferenceTarget(value: unknown): string | undefined {
  return typeof value === "string" && value.startsWith(BOUND_REFERENCE_PREFIX)
    ? value.slice(BOUND_REFERENCE_PREFIX.length)
    : undefined;
}

/** True for a value that stands for the record an earlier step of the same plan creates. */
export function isCallResultReference(value: unknown): boolean {
  return boundReferenceTarget(value) !== undefined;
}

export function referencedCallIds(input: unknown): ReadonlySet<string> {
  const ids = new Set<string>();
  for (const text of collectStrings(input, [])) {
    const target = boundReferenceTarget(text);
    if (target !== undefined) ids.add(target);
  }
  return ids;
}

export function hasCallReference(input: unknown): boolean {
  return collectStrings(input, []).some(
    (text) => STEP_REFERENCE.test(text) || boundReferenceTarget(text) !== undefined,
  );
}

type ResponseCall = {
  readonly toolCallId: string;
  readonly input: Readonly<Record<string, unknown>>;
};

/**
 * Rewrites every `$stepN.id` to the bound form. Fails closed: a reference to
 * the call itself, a later call or a position outside the response makes the
 * whole response invalid, and so does a bound form the model typed itself.
 * A proposed call may point at an earlier proposed call or at an earlier call
 * that runs at once; a call that runs at once (`ranFirstCallIds`) may point
 * only at an earlier call that runs at once, because a proposed target has no
 * record id yet. Any other call (a read) is left as typed: a reference-like
 * string there is plain text, such as a search term.
 */
export function bindStepReferences(
  responseCalls: readonly ResponseCall[],
  proposedCallIds: ReadonlySet<string>,
  ranFirstCallIds: ReadonlySet<string> = new Set(),
):
  | { readonly ok: true; readonly inputs: ReadonlyMap<string, Readonly<Record<string, unknown>>> }
  | { readonly ok: false } {
  const inputs = new Map<string, Readonly<Record<string, unknown>>>();
  let valid = true;
  for (const [index, call] of responseCalls.entries()) {
    const isProposed = proposedCallIds.has(call.toolCallId);
    const runsAtOnce = ranFirstCallIds.has(call.toolCallId);
    if (!isProposed && !runsAtOnce) continue;
    const bound = mapRecordStrings(call.input, (text) => {
      if (boundReferenceTarget(text) !== undefined) valid = false;
      const match = STEP_REFERENCE.exec(text);
      if (match === null) return text;
      const position = Number(match[1]) - 1;
      const target = responseCalls[position];
      const targetUsable =
        target !== undefined &&
        (ranFirstCallIds.has(target.toolCallId) ||
          (isProposed && proposedCallIds.has(target.toolCallId)));
      if (position < 0 || position >= index || !targetUsable) {
        valid = false;
        return text;
      }
      return `${BOUND_REFERENCE_PREFIX}${target.toolCallId}`;
    });
    inputs.set(call.toolCallId, bound);
  }
  return valid ? { ok: true, inputs } : { ok: false };
}

/** Replaces bound references with the record id the referenced step produced; `missing` names a step
 *  without one. A reference to a call in `stillWaiting` stays bound for a later approval. */
export function resolveCallReferences(
  input: Readonly<Record<string, unknown>>,
  recordIdByCallId: ReadonlyMap<string, string>,
  stillWaiting: ReadonlySet<string> = new Set(),
):
  | { readonly ok: true; readonly input: Readonly<Record<string, unknown>> }
  | { readonly ok: false; readonly missing: string } {
  let missing: string | undefined;
  const resolved = mapRecordStrings(input, (text) => {
    const target = boundReferenceTarget(text);
    if (target === undefined || stillWaiting.has(target)) return text;
    const recordId = recordIdByCallId.get(target);
    if (recordId === undefined) missing ??= target;
    return recordId ?? text;
  });
  if (missing !== undefined) return { ok: false, missing };
  return { ok: true, input: resolved };
}

/** The input as the plan card shows it: each bound reference replaced by its display text. */
export function displayCallReferences(
  input: Readonly<Record<string, unknown>>,
  displayFor: (toolCallId: string) => string,
): Readonly<Record<string, unknown>> {
  return mapRecordStrings(input, (text) => {
    const target = boundReferenceTarget(text);
    return target === undefined ? text : displayFor(target);
  });
}
