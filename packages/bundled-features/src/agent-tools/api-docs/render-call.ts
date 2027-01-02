import {
  IDEMPOTENCY_TTL_SECONDS,
  SECRET_RESULT_TTL_SECONDS,
} from "@cosmicdrift/kumiko-framework/pipeline";
import { isPlainObject } from "@cosmicdrift/kumiko-types/type-guards";
import { curlExample } from "./curl.ts";
import { codeSpan, fenced } from "./markdown.ts";
import type { ApiDocsGrantLevel, ApiDocsHandler, ApiDocsScope } from "./model.ts";
import { type ApiDocsTexts, type DocumentedErrorCode, formatApiDocsText } from "./texts/index.ts";

export function repeatText(template: string): string {
  return formatApiDocsText(template, { minutes: IDEMPOTENCY_TTL_SECONDS / 60 });
}

/** A token right as the token page names it: area and level, not the grant code. */
export function rightLabel(
  scope: ApiDocsScope,
  level: ApiDocsGrantLevel,
  locale: string,
  texts: ApiDocsTexts,
): string {
  return `${scope.label[locale] ?? scope.domain} (${texts.text[`level.${level}`]})`;
}

/** Request and, when one was recorded, the response. */
export function exampleBlocks(
  handler: ApiDocsHandler,
  texts: ApiDocsTexts,
  baseUrl: string,
  explainsRequestId = true,
): readonly string[] {
  const text = texts.text;
  const response = handler.example?.response;
  return [
    `**${text["reference.exampleRequest"]}**`,
    fenced("bash", curlExample(handler, baseUrl)),
    ...(handler.kind === "write" && explainsRequestId
      ? [repeatText(text["reference.requestId"])]
      : []),
    // Also where the page explains requestId once: this call's window differs from that one.
    ...(handler.returnsSecret
      ? [
          formatApiDocsText(text["reference.requestIdSecret"], {
            seconds: SECRET_RESULT_TTL_SECONDS,
          }),
        ]
      : []),
    ...(response === undefined
      ? []
      : [
          `**${text["reference.exampleResponse"]}**`,
          formatApiDocsText(text["reference.status"], { status: response.status }),
          fenced("json", JSON.stringify(response.body, null, 2)),
        ]),
  ];
}

function isIdField(name: unknown): boolean {
  return typeof name === "string" && /^id$|Id$/.test(name);
}

/** A failed write also answers `isSuccess: false`, a failed query only `error`. `details` differs per code. */
export function failureExample(
  error: Readonly<Record<string, unknown>>,
  calls: readonly ApiDocsHandler[],
): string {
  const showsWrites = calls.some((call) => call.kind === "write");
  return fenced(
    "json",
    JSON.stringify({ ...(showsWrites && { isSuccess: false }), error }, null, 2),
  );
}

/** Errors that depend on what the call takes; the ones every call can raise are listed once. */
export function errorsOfCall(handler: ApiDocsHandler): readonly DocumentedErrorCode[] {
  const properties = handler.inputSchema?.["properties"];
  const required = handler.inputSchema?.["required"];
  // A query filtered by a foreign id may answer with an empty list instead.
  const changesNamedRecord =
    handler.kind === "write" && Array.isArray(required) && required.some(isIdField);
  const takes = (field: string): boolean => isPlainObject(properties) && field in properties;
  const codes: DocumentedErrorCode[] = ["validation_error"];
  const namesNotFound = handler.description["en"]?.includes("`not_found`") === true;
  if (takes("id") || changesNamedRecord || namesNotFound) codes.push("not_found");
  if (takes("version")) codes.push("version_conflict");
  // A plain create has no state a rule could object to, unless its description names such a rule.
  const namesRule = handler.description["en"]?.includes("`details.reason`") === true;
  if (changesNamedRecord || (handler.kind === "write" && namesRule)) codes.push("unprocessable");
  return codes;
}

export function errorsOfEveryCall(toggleable: boolean): readonly DocumentedErrorCode[] {
  return [
    "missing_token",
    "invalid_token",
    "access_denied",
    ...(toggleable ? (["feature_disabled"] as const) : []),
    "pat_rate_limited",
  ];
}

export function addressNote(texts: ApiDocsTexts, baseUrl: string): string {
  return formatApiDocsText(texts.text["address.note"], { baseUrl: codeSpan(baseUrl) });
}
