// @runtime client
import type { DispatcherError } from "@cosmicdrift/kumiko-renderer/headless";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { stripDisplayControlChars } from "../label.ts";
import { type Translate, translateOrFallback } from "./translate.ts";

function parseInstant(value: string): Temporal.Instant | undefined {
  try {
    return Temporal.Instant.from(value);
  } catch {
    return undefined;
  }
}

// The server sends the reset instant in `details.resetAt`; i18n interpolation cannot format dates.
export function withResetDateParam(error: DispatcherError, locale: string): DispatcherError {
  const resetAt = error.details?.["resetAt"];
  if (typeof resetAt !== "string") return error;
  const instant = parseInstant(resetAt);
  if (instant === undefined) return error;
  const resetDate = new Intl.DateTimeFormat(locale, { dateStyle: "long", timeZone: "UTC" }).format(
    instant.epochMilliseconds,
  );
  return { ...error, i18nParams: { ...error.i18nParams, resetDate } };
}

export function agentErrorText(t: Translate, locale: string, error: DispatcherError): string {
  return translateOrFallback(
    t,
    error.i18nKey,
    stripDisplayControlChars(error.message),
    withResetDateParam(error, locale).i18nParams,
  );
}
