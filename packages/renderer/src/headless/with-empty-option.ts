/**
 * Puts a clearing row with `emptyLabel` in front of a select's options. Not for a required field,
 * nor when the author already declared a `""` option of their own.
 */
export function withEmptyOption<T extends { readonly value: string; readonly label: string }>(
  options: readonly T[],
  emptyLabel: string | undefined,
  required: boolean | undefined,
): readonly (T | { readonly value: ""; readonly label: string })[] {
  if (emptyLabel === undefined || required === true) return options;
  if (options.some((option) => option.value === "")) return options;
  return [{ value: "", label: emptyLabel }, ...options];
}
