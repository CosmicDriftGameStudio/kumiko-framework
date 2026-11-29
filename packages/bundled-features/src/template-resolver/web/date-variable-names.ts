import { isPlainObject, propertyOf } from "@cosmicdrift/kumiko-types/type-guards";

// A chip inside a repeat row is keyed `list.field`, the same key its label is registered under,
// so a date item field never marks a top-level variable of the same name.
export function dateVariableKey(listName: string | null, name: string): string {
  return listName === null ? name : `${listName}.${name}`;
}

// `undefined` means the editor has no variable schema, so every variable may be a date.
export function isDateVariable(
  dateVariables: readonly string[] | undefined,
  listName: string | null,
  name: string,
): boolean {
  return dateVariables === undefined || dateVariables.includes(dateVariableKey(listName, name));
}

export function dateVariableNames(variables: Readonly<Record<string, unknown>>): readonly string[] {
  const names = new Set<string>();
  for (const [name, variable] of Object.entries(variables)) {
    if (propertyOf(variable, "type") === "date") names.add(dateVariableKey(null, name));
    const item = propertyOf(variable, "item");
    if (!isPlainObject(item)) continue;
    for (const [itemName, itemVariable] of Object.entries(item)) {
      if (propertyOf(itemVariable, "type") === "date") names.add(dateVariableKey(name, itemName));
    }
  }
  return [...names];
}
