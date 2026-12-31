import { isPlainObject, propertyOf } from "@cosmicdrift/kumiko-types/type-guards";

// "long" is what a date placeholder prints without a style, "short" is the numeric 15.01.2026.
export const DOCUMENT_DATE_STYLES = ["short", "long"] as const;
export type DocumentDateStyle = (typeof DOCUMENT_DATE_STYLES)[number];

// A chip inside a repeat row is keyed `list.field`, the same key its label is registered under,
// so a date item field never marks a top-level variable of the same name.
export function dateVariableKey(listName: string | null, name: string): string {
  return listName === null ? name : `${listName}.${name}`;
}

// A non-date item field shadows a top-level date variable of its name inside its row, as the
// template validation resolves item fields first; this entry records that shadowing.
const SHADOWING_ITEM_FIELD_PREFIX = "!";
const shadowingItemFieldKey = (listName: string, name: string): string =>
  `${SHADOWING_ITEM_FIELD_PREFIX}${dateVariableKey(listName, name)}`;

// `undefined` means the editor has no variable schema, so every variable may be a date.
export function isDateVariable(
  dateVariables: readonly string[] | undefined,
  listName: string | null,
  name: string,
): boolean {
  if (dateVariables === undefined) return true;
  if (listName === null) return dateVariables.includes(name);
  if (dateVariables.includes(dateVariableKey(listName, name))) return true;
  return (
    dateVariables.includes(name) && !dateVariables.includes(shadowingItemFieldKey(listName, name))
  );
}

export function dateVariableNames(variables: Readonly<Record<string, unknown>>): readonly string[] {
  const names = new Set<string>();
  for (const [name, variable] of Object.entries(variables)) {
    if (propertyOf(variable, "type") === "date") names.add(dateVariableKey(null, name));
    const item = propertyOf(variable, "item");
    if (!isPlainObject(item)) continue;
    for (const [itemName, itemVariable] of Object.entries(item)) {
      names.add(
        propertyOf(itemVariable, "type") === "date"
          ? dateVariableKey(name, itemName)
          : shadowingItemFieldKey(name, itemName),
      );
    }
  }
  return [...names];
}
