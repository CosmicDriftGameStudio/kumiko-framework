// Stricter than a "non-null object" guard: a Date, Map or class instance must stay an identity comparison.
function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

type RowWithId = Record<string, unknown> & { readonly id: string | number };

function hasIdentity(value: unknown): value is RowWithId {
  return (
    isPlainObject(value) && (typeof value["id"] === "string" || typeof value["id"] === "number")
  );
}

// Rows are matched by id only when every row of both arrays has a unique one; otherwise position decides.
function idIndexOf(items: readonly unknown[]): Map<string | number, unknown> | undefined {
  const byId = new Map<string | number, unknown>();
  for (const item of items) {
    if (!hasIdentity(item) || byId.has(item.id)) return undefined;
    byId.set(item.id, item);
  }
  return byId;
}

function shareArray(previous: readonly unknown[], next: readonly unknown[]): unknown {
  const previousById = idIndexOf(previous);
  const nextById = previousById === undefined ? undefined : idIndexOf(next);
  const matched = next.map((item, index) => {
    const counterpart =
      previousById !== undefined && nextById !== undefined && hasIdentity(item)
        ? previousById.get(item.id)
        : previous[index];
    return shareStructure(counterpart, item);
  });
  const equal = matched.length === previous.length && matched.every((v, i) => v === previous[i]);
  return equal ? previous : matched;
}

function shareObject(previous: Record<string, unknown>, next: Record<string, unknown>): unknown {
  const keys = Object.keys(next);
  const entries = keys.map(
    (key) =>
      [
        key,
        shareStructure(Object.hasOwn(previous, key) ? previous[key] : undefined, next[key]),
      ] as const,
  );
  const equal =
    keys.length === Object.keys(previous).length &&
    entries.every(
      ([key, value]) => Object.hasOwn(previous, key) && Object.is(previous[key], value),
    );
  // fromEntries defines own properties, so a JSON key like "__proto__" cannot reach the prototype.
  return equal ? previous : Object.fromEntries(entries);
}

/**
 * Reuses every subtree of `next` that equals the same place in `previous` and returns the
 * `previous` reference itself when nothing differs. Only plain JSON objects and arrays are
 * compared by value; anything else (Date, class instances, functions) by identity. Arrays of
 * rows with an `id` are matched by id, so an inserted row does not cost the others their identity.
 */
export function shareStructure(previous: unknown, next: unknown): unknown {
  if (Object.is(previous, next)) return next;
  if (Array.isArray(previous) && Array.isArray(next)) {
    return shareArray(previous, next);
  }
  if (isPlainObject(previous) && isPlainObject(next)) {
    return shareObject(previous, next);
  }
  return next;
}
