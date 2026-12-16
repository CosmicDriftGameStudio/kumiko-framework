import { compareByCodepoint } from "@cosmicdrift/kumiko-types/compare-by-codepoint";
export type ApiDocsDiff = {
  readonly missing: readonly string[];
  readonly changed: readonly string[];
  readonly extra: readonly string[];
};

/** `expected` is what the generator produces, `actual` what is on disk. */
export function diffApiDocsOutput(
  expected: ReadonlyMap<string, string>,
  actual: ReadonlyMap<string, string>,
): ApiDocsDiff {
  const missing = [...expected.keys()].filter((path) => !actual.has(path));
  const changed = [...expected].filter(([path, content]) => {
    const onDisk = actual.get(path);
    return onDisk !== undefined && onDisk !== content;
  });
  const extra = [...actual.keys()].filter((path) => !expected.has(path));
  return {
    missing: missing.sort(compareByCodepoint),
    changed: changed.map(([path]) => path).sort(compareByCodepoint),
    extra: extra.sort(compareByCodepoint),
  };
}
