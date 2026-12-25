// @runtime client
import { isPlainObject } from "@cosmicdrift/kumiko-types/type-guards";
import type { ClarifyOption } from "./types.ts";

function isClarifyOption(value: unknown): value is ClarifyOption {
  if (typeof value === "string") return true;
  if (!isPlainObject(value) || typeof value["label"] !== "string") return false;
  return value["preview"] === undefined || typeof value["preview"] === "string";
}

/** Model-supplied ask_user options; undefined unless every entry is a string or a label with an optional preview. */
export function parseClarifyOptions(value: unknown): readonly ClarifyOption[] | undefined {
  if (!Array.isArray(value) || !value.every(isClarifyOption)) return undefined;
  return value.map((option) =>
    typeof option === "string"
      ? option
      : { label: option.label, ...(option.preview !== undefined && { preview: option.preview }) },
  );
}

export function clarifyOptionLabel(option: ClarifyOption): string {
  return typeof option === "string" ? option : option.label;
}

export function clarifyOptionPreview(option: ClarifyOption): string | undefined {
  return typeof option === "string" ? undefined : option.preview;
}
