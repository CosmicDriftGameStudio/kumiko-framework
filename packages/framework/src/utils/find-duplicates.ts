/** Every value that occurs more than once, each named once, in the order of its second occurrence. */
export function findDuplicates<T>(values: Iterable<T>): readonly T[] {
  const seen = new Set<T>();
  const duplicates = new Set<T>();
  for (const value of values) {
    if (seen.has(value)) duplicates.add(value);
    seen.add(value);
  }
  return [...duplicates];
}
