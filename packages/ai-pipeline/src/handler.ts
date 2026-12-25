// Pure policy merge + params validation — no DB, no ctx. The feature wires
// these between the write handler and the resolver so both agree on what
// "the effective policy" means.

import { UnprocessableError } from "@cosmicdrift/kumiko-framework/errors";
import type { AiStepSpec, StepPolicy } from "./types.ts";

/** The projected policy row, as far as the merge cares. */
export type StepPolicyRow = {
  readonly enabled: boolean;
  readonly params?: Record<string, unknown> | null;
};

/**
 * Merge submitted params over the author defaults and validate the result
 * against the step's schema. Callers pass the already-merged tenant params as
 * `submitted`, so rows stay complete when the author later adds a param with a
 * default.
 *
 * Returns the PARSED output, not the input: an author schema built from
 * `z.object` strips keys it doesn't declare, so what a TenantAdmin can persist
 * is bounded by the step contract rather than by the open handler schema.
 */
export function resolveStepParams(
  spec: AiStepSpec,
  submitted: Record<string, unknown> | undefined,
): Record<string, unknown> {
  const merged = { ...spec.defaults.params, ...submitted };
  const parsed = spec.paramsSchema.safeParse(merged);
  if (!parsed.success) {
    throw new UnprocessableError(
      `invalid params for step "${spec.stepKey}": ${parsed.error.issues
        .map((i) => `${i.path.join(".") || "(root)"} ${i.message}`)
        .join("; ")}`,
    );
  }
  return parsed.data;
}

/** Effective policy = stored row over author defaults; no row = defaults verbatim. */
export function mergeStepPolicy(spec: AiStepSpec, row: StepPolicyRow | undefined): StepPolicy {
  if (!row) return { ...spec.defaults, params: { ...spec.defaults.params } };
  return {
    enabled: row.enabled,
    // Not re-validated on read: a schema the author narrowed after the row was
    // written must not turn a read path into a 422.
    params: { ...spec.defaults.params, ...row.params },
  };
}
