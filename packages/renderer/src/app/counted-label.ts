import type { Translate } from "../headless/index.ts";

// A label whose text carries this count has a `{count}` placeholder.
const COUNT_PROBE = 7654321;

/** A stat's short label with its count: `hasCount` says the text already states the number, so the caller must not put the value in front again. */
export function countedLabelOf(
  translate: Translate,
  key: string,
  count?: number,
): { readonly text: string; readonly hasCount: boolean } {
  return {
    text: translate(key, count === undefined ? {} : { count }),
    hasCount: translate(key, { count: COUNT_PROBE }).includes(String(COUNT_PROBE)),
  };
}
