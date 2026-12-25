// @runtime client

import { isPlainObject } from "@cosmicdrift/kumiko-types/type-guards";
import { TOOL_RESULT_IMAGES_KEY } from "../tool-images.ts";

export type ImportResult = {
  readonly attachmentId: string;
  readonly templateId: string;
  readonly keptAsFixedText: readonly string[];
  readonly notReproducible: readonly string[];
};

export type AgentImage = { readonly mimeType: string; readonly data: string };

export type TemplateDraft = {
  readonly slug: string;
  readonly locale: string;
  readonly content: string;
  readonly meta?: unknown;
  readonly variableSchema: Readonly<Record<string, unknown>>;
};

function isStringList(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.every((entry) => typeof entry === "string");
}

export function importResultOf(data: unknown): ImportResult | null {
  if (!isPlainObject(data)) return null;
  const { attachmentId, templateId, keptAsFixedText, notReproducible } = data;
  if (typeof attachmentId !== "string" || typeof templateId !== "string") return null;
  if (!isStringList(keptAsFixedText) || !isStringList(notReproducible)) return null;
  return { attachmentId, templateId, keptAsFixedText, notReproducible };
}

export function imageAtOf(data: unknown, index: number): AgentImage | undefined {
  if (!isPlainObject(data) || !Array.isArray(data[TOOL_RESULT_IMAGES_KEY])) return undefined;
  const image: unknown = data[TOOL_RESULT_IMAGES_KEY][index];
  if (!isPlainObject(image)) return undefined;
  const { mimeType, data: base64 } = image;
  return typeof mimeType === "string" && typeof base64 === "string"
    ? { mimeType, data: base64 }
    : undefined;
}

export function firstImageOf(data: unknown): AgentImage | undefined {
  return imageAtOf(data, 0);
}

// find-by-id returns the jsonb columns as JSON text; preview-png wants them as objects.
function parsedJsonText(value: unknown): unknown {
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value);
  } catch {
    return undefined;
  }
}

export function templateDraftOf(data: unknown): TemplateDraft | null {
  if (!isPlainObject(data)) return null;
  const { slug, locale, content } = data;
  const meta = parsedJsonText(data["meta"]);
  const variableSchema = parsedJsonText(data["variableSchema"]);
  if (typeof slug !== "string" || typeof locale !== "string" || typeof content !== "string") {
    return null;
  }
  return {
    slug,
    locale,
    content,
    ...(meta !== undefined && meta !== null && { meta }),
    variableSchema: isPlainObject(variableSchema) ? variableSchema : {},
  };
}
