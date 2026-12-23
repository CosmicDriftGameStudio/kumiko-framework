import type { Translate } from "./types.ts";

// View models omit what a spec leaves unset instead of carrying `undefined` keys.
export function definedProps<T extends object, K extends keyof T>(
  source: T,
  keys: readonly K[],
): { [P in K]?: T[P] & ({} | null) } {
  const out: { [P in K]?: T[P] & ({} | null) } = {};
  for (const key of keys) {
    const value = source[key];
    if (value !== undefined) out[key] = value;
  }
  return out;
}

export function translatedProps<K extends string>(
  source: { readonly [P in K]?: string | undefined },
  keys: readonly K[],
  translate: Translate,
): { [P in K]?: string } {
  const out: { [P in K]?: string } = {};
  for (const key of keys) {
    const value = source[key];
    if (value !== undefined) out[key] = translate(value);
  }
  return out;
}
