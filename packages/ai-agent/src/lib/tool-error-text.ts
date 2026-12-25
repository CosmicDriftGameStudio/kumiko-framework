// @runtime client

import { stripDisplayControlChars } from "../label.ts";
import { AGENT_REASONS, type ToolErrorParams } from "../types.ts";
import { stripRawIds } from "./markdown.ts";
import type { Translate } from "./translate.ts";
import { translateOrFallback } from "./translate.ts";

export type ToolErrorSource = {
  readonly error: string;
  readonly errorI18nKey?: string | undefined;
  readonly errorParams?: ToolErrorParams | undefined;
};

// The framework words an error without its own message as "<code>: <reason>"; that is a log line, not user text.
const FRAMEWORK_DEFAULT_MESSAGE = /^[a-z][a-z_]*: \S/;

function isFrameworkDefaultMessage(message: string): boolean {
  return FRAMEWORK_DEFAULT_MESSAGE.test(message);
}

// `errors.*` is the framework's shared error namespace (e.g. errors.unprocessable): too generic to carry params or beat a handler's own message.
const GENERIC_ERROR_KEY_PREFIX = "errors.";

export function isSpecificErrorKey(key: string): boolean {
  return key.length > 0 && !key.startsWith(GENERIC_ERROR_KEY_PREFIX);
}

function toolErrorTextWithIds(t: Translate, source: ToolErrorSource): string {
  const key = source.errorI18nKey;
  const hasSpecificKey = key !== undefined && isSpecificErrorKey(key);
  if (hasSpecificKey) {
    const translated = t(key, source.errorParams);
    if (translated !== key) return translated;
  }
  const message = stripDisplayControlChars(source.error);
  if (message.length > 0 && !isFrameworkDefaultMessage(message)) return message;
  const generic = t(AGENT_REASONS.toolFailed);
  return key === undefined || hasSpecificKey
    ? generic
    : translateOrFallback(t, key, generic, source.errorParams);
}

/** What the user reads for a failed step: a specific translated key, else the handler's own message, else the generic framework key, else the generic failure text. Raw ids never show. */
export function toolErrorText(t: Translate, source: ToolErrorSource): string {
  return stripRawIds(toolErrorTextWithIds(t, source));
}
