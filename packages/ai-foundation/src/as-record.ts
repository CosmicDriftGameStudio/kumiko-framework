import { isPlainObject } from "@cosmicdrift/kumiko-types/type-guards";

/** Narrow an untrusted LLM tool-call input to a record before field-level checks. */
export function asRecord(value: unknown): Readonly<Record<string, unknown>> | null {
  return isPlainObject(value) ? value : null;
}
