// Pure draft/payload mapping for PolicyEditorScreen — no React, no
// dispatcher, so it is a plain function test instead of a DOM interaction test.

import { isPlainObject } from "@cosmicdrift/kumiko-types/type-guards";
import type { ParamsFieldDescriptor } from "../../schema-introspect.ts";
import type { StepPolicy } from "../../types.ts";

export type PolicyDraft = {
  readonly enabled: boolean;
  readonly params: Record<string, string>;
  // Whole-object JSON draft for the `paramsSchema === null` fallback (see
  // `buildParams`) — a separate field, not a reserved key inside `params`,
  // so a step whose params legitimately declare a field of the same name
  // can never collide with it.
  readonly rawParamsJson: string;
};

export function draftFromPolicy(
  policy: StepPolicy,
  paramsSchema: readonly ParamsFieldDescriptor[] | null,
): PolicyDraft {
  const jsonFields = new Set(
    paramsSchema?.filter((field) => field.kind === "json").map((field) => field.name),
  );
  const params: Record<string, string> = {};
  for (const [key, value] of Object.entries(policy.params)) {
    params[key] = typeof value === "string" && !jsonFields.has(key) ? value : JSON.stringify(value);
  }
  return {
    enabled: policy.enabled,
    params,
    rawParamsJson: JSON.stringify(policy.params, null, 2),
  };
}

export type ParamsErrorKey =
  | "ai-pipeline:policy.error.fieldNumber"
  | "ai-pipeline:policy.error.fieldJson"
  | "ai-pipeline:policy.error.paramsObject"
  | "ai-pipeline:policy.error.paramsJson";

// Language-free: the screen resolves `key` through t(), `field` fills {field}.
export type ParamsError = { readonly key: ParamsErrorKey; readonly field?: string };

type FieldParseResult =
  | { readonly ok: true; readonly value: unknown }
  | { readonly ok: false; readonly error: ParamsError };

function parseFieldValue(field: ParamsFieldDescriptor, raw: string): FieldParseResult {
  if (field.kind === "number") {
    const n = Number(raw);
    if (Number.isNaN(n))
      return {
        ok: false,
        error: { key: "ai-pipeline:policy.error.fieldNumber", field: field.name },
      };
    return { ok: true, value: n };
  }
  if (field.kind === "boolean") return { ok: true, value: raw === "true" };
  if (field.kind === "json") {
    try {
      return { ok: true, value: JSON.parse(raw) };
    } catch {
      return { ok: false, error: { key: "ai-pipeline:policy.error.fieldJson", field: field.name } };
    }
  }
  return { ok: true, value: raw };
}

export type BuildParamsResult =
  | { readonly ok: true; readonly params: Record<string, unknown> }
  | { readonly ok: false; readonly error: ParamsError };

/**
 * `paramsSchema === null` means the step's params shape wasn't introspectable
 * (see `describeParamsSchema`) — the editor falls back to one whole-object
 * JSON textarea (`draft.rawParamsJson`) instead of per-field inputs.
 */
export function buildParams(
  paramsSchema: readonly ParamsFieldDescriptor[] | null,
  draft: PolicyDraft,
): BuildParamsResult {
  if (paramsSchema === null) {
    try {
      const parsed: unknown = JSON.parse(draft.rawParamsJson);
      if (!isPlainObject(parsed)) {
        return { ok: false, error: { key: "ai-pipeline:policy.error.paramsObject" } };
      }
      return { ok: true, params: parsed };
    } catch {
      return { ok: false, error: { key: "ai-pipeline:policy.error.paramsJson" } };
    }
  }
  const params: Record<string, unknown> = {};
  for (const field of paramsSchema) {
    const raw = draft.params[field.name];
    if (raw === undefined || raw === "") continue;
    const parsed = parseFieldValue(field, raw);
    if (!parsed.ok) return parsed;
    params[field.name] = parsed.value;
  }
  return { ok: true, params };
}

export type SetPolicyPayload = {
  readonly stepKey: string;
  readonly enabled: boolean;
  readonly params: Record<string, unknown>;
};

/** Maps a draft to the `ai-pipeline:write:set-policy` payload. */
export function buildSetPolicyPayload(
  stepKey: string,
  draft: PolicyDraft,
  params: Record<string, unknown>,
): SetPolicyPayload {
  return {
    stepKey,
    enabled: draft.enabled,
    params,
  };
}
