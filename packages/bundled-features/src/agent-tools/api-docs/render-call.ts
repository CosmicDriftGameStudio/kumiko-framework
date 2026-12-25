import { IDEMPOTENCY_TTL_SECONDS } from "@cosmicdrift/kumiko-framework/pipeline";
import { isPlainObject } from "@cosmicdrift/kumiko-types/type-guards";
import { curlExample } from "./curl.ts";
import { codeSpan, fenced } from "./markdown.ts";
import type { ApiDocsGrantLevel, ApiDocsHandler, ApiDocsScope } from "./model.ts";
import { type ApiDocsTexts, type DocumentedErrorCode, formatApiDocsText } from "./texts/index.ts";

export function repeatText(template: string): string {
  return formatApiDocsText(template, { seconds: IDEMPOTENCY_TTL_SECONDS });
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
): readonly string[] {
  const text = texts.text;
  const response = handler.example?.response;
  return [
    `**${text["reference.exampleRequest"]}**`,
    fenced("bash", curlExample(handler, baseUrl)),
    ...(handler.kind === "write" ? [repeatText(text["reference.requestId"])] : []),
    ...(response === undefined
      ? []
      : [
          `**${text["reference.exampleResponse"]}**`,
          formatApiDocsText(text["reference.status"], { status: response.status }),
          fenced("json", JSON.stringify(response.body, null, 2)),
        ]),
  ];
}

/** Errors that depend on what the call takes; the ones every call can raise are listed once. */
export function errorsOfCall(handler: ApiDocsHandler): readonly DocumentedErrorCode[] {
  const properties = handler.inputSchema?.["properties"];
  const takes = (field: string): boolean => isPlainObject(properties) && field in properties;
  const codes: DocumentedErrorCode[] = ["validation_error"];
  if (takes("id")) codes.push("not_found");
  if (takes("version")) codes.push("version_conflict");
  if (handler.kind === "write") codes.push("unprocessable");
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
