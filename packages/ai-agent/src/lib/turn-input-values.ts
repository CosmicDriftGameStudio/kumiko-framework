// @runtime client
// Only primitives read cleanly as text, so objects/arrays/null in the proposed
// tool-call input are dropped rather than stringified into noise.
export function inputValues(input: Readonly<Record<string, unknown>>): Record<string, string> {
  const values: Record<string, string> = {};
  for (const [key, value] of Object.entries(input)) {
    if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
      values[key] = String(value);
    }
  }
  return values;
}

/** What the form opens with: the primitives as text, lists as they are, so an embedded list keeps its rows. */
export function formPrefillValues(
  input: Readonly<Record<string, unknown>>,
): Readonly<Record<string, unknown>> {
  const lists = Object.entries(input).filter(([, value]) => Array.isArray(value));
  return { ...Object.fromEntries(lists), ...inputValues(input) };
}

const UPDATE_TARGET_KEYS = new Set(["id", "version"]);

// Create and action handlers may carry a business field named `changes`
// (changelog, audit diff); only the update shape addresses a record by id and version.
function isUpdateInput(input: Readonly<Record<string, unknown>>): boolean {
  return typeof input["id"] === "string" && input["version"] !== undefined;
}

// Update handlers take `{ id, version, changes }` and their schema strips any
// other top-level key, so only `changes` is written and only it is shown. The
// target (id, version) only ever comes from the top level.
export function proposedFieldValues(
  input: Readonly<Record<string, unknown>>,
): Readonly<Record<string, unknown>> {
  const changes = input["changes"];
  if (typeof changes !== "object" || changes === null || Array.isArray(changes)) return input;
  if (!isUpdateInput(input)) return input;
  const target = Object.entries(input).filter(([key]) => UPDATE_TARGET_KEYS.has(key));
  const changedFields = Object.entries(changes).filter(([key]) => !UPDATE_TARGET_KEYS.has(key));
  return Object.fromEntries([...target, ...changedFields]);
}
