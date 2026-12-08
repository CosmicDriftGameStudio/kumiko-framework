// Content-derived keys collide for identical entries; the occurrence count keeps them unique.
export function withOccurrenceKeys<T>(
  entries: readonly T[],
  contentKey: (entry: T) => string,
): { readonly entry: T; readonly key: string }[] {
  const seen = new Map<string, number>();
  return entries.map((entry) => {
    const content = contentKey(entry);
    const occurrence = seen.get(content) ?? 0;
    seen.set(content, occurrence + 1);
    return { entry, key: `${content}#${occurrence}` };
  });
}
