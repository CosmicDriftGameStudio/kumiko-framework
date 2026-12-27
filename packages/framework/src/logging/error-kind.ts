import { errorCodeOf } from "@cosmicdrift/kumiko-types/type-guards";

// Adapter and storage error texts can carry names, phone numbers or storage keys, and
// redactErrorText only strips emails, URLs and bot tokens. Logs and run rows take the class
// and an optional string code instead.
export function errorKindOf(err: unknown): string {
  const name = err instanceof Error ? err.name : typeof err;
  const code = errorCodeOf(err);
  return code === undefined ? name : `${name} (${code})`;
}

// Only the exact shape errorKindOf produces: free error text must never pass as a kind.
// A lower-case code counts only behind a named error class, as the framework's own errors carry it.
const TRAILING_ERROR_KIND =
  /: ([A-Za-z]+Error \([a-z][a-z_]{1,40}\)|[A-Za-z]*Error(?: \((?:[A-Z][A-Z0-9_]{1,40}|\d[0-9A-Z]{4})\))?)$/;

export function trailingErrorKindOf(message: string): string | undefined {
  return TRAILING_ERROR_KIND.exec(message)?.[1];
}
