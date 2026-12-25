import { isPlainObject } from "@cosmicdrift/kumiko-types/type-guards";
import {
  TEMPLATE_IMPORT_CLIENT_ACTION,
  TEMPLATE_IMPORT_INVALID_REQUEST_KEY,
} from "../template-import/constants.ts";
import { publishAgentRequest } from "./agent-request-channel.ts";

export type TemplateImportRequest = {
  readonly slug: string;
  readonly locale: string;
  readonly title: string;
};

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

export function parseTemplateImportRequest(payload: unknown): TemplateImportRequest | null {
  if (!isPlainObject(payload)) return null;
  const { slug, locale, title } = payload;
  if (!isNonEmptyString(slug) || !isNonEmptyString(locale) || !isNonEmptyString(title)) return null;
  return { slug, locale, title };
}

export async function handleImportTemplateAction(
  payload: Readonly<Record<string, unknown>>,
): Promise<{ readonly ok: true } | { readonly ok: false; readonly message: string }> {
  const request = parseTemplateImportRequest(payload);
  if (request === null) return { ok: false, message: TEMPLATE_IMPORT_INVALID_REQUEST_KEY };
  publishAgentRequest({ kind: "template-import", ...request });
  return { ok: true };
}

export const templateImportClientActions = {
  [TEMPLATE_IMPORT_CLIENT_ACTION]: handleImportTemplateAction,
} as const;
