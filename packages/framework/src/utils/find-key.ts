/** The first key whose value matches, e.g. the name of the file field of an entity. */
export function findKey<T>(
  record: Readonly<Record<string, T>>,
  matches: (value: T) => boolean,
): string | undefined {
  return Object.keys(record).find((key) => matches(record[key] as T)); // @cast-boundary known-key
}
