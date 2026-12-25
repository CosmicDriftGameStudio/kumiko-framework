// The lookbehind lets a match start only at the first slash of a run, so a long run of slashes that
// does not end the string is scanned once and not again from each of its positions.
const TRAILING_SLASHES = /(?<!\/)\/+$/;

export function withoutTrailingSlashes(value: string): string {
  return value.replace(TRAILING_SLASHES, "");
}
