// PlatformComponent slots ({ react, native }) legitimately hold component
// functions — JSON.stringify drops them at inject-time and the client
// re-resolves by name, so the walker treats them as opaque.
function isPlatformComponentShape(value: object): boolean {
  const keys = Object.keys(value);
  return keys.length > 0 && keys.every((k) => k === "react" || k === "native");
}

// Returns the path of the first value JSON.stringify would drop or distort
// (function, undefined, symbol, bigint, non-finite number, class instance) —
// or null when the value is JSON-safe apart from PlatformComponent slots.
export function findNonJsonSafePath(value: unknown, path: string): string | null {
  if (value === null || typeof value === "string" || typeof value === "boolean") return null;
  if (typeof value === "number") return Number.isFinite(value) ? null : path;
  if (Array.isArray(value)) {
    // Array.from visits holes, which stringify would turn into null.
    return firstNonJsonSafePath(
      Array.from(value, (entry, i): [string, unknown] => [`${path}[${i}]`, entry]),
    );
  }
  // function, symbol, bigint, undefined
  if (typeof value !== "object") return path;
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return path;
  if (isPlatformComponentShape(value)) return null;
  return firstNonJsonSafePath(
    Object.entries(value).map(([key, entry]) => [`${path}.${key}`, entry]),
  );
}

function firstNonJsonSafePath(children: readonly (readonly [string, unknown])[]): string | null {
  for (const [path, child] of children) {
    const hit = findNonJsonSafePath(child, path);
    if (hit !== null) return hit;
  }
  return null;
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export function isJsonSafeObject(value: unknown): value is Record<string, unknown> {
  return isPlainObject(value) && isJsonSafeValue(value);
}

export function isJsonSafeArray(value: unknown): value is readonly unknown[] {
  return Array.isArray(value) && isJsonSafeValue(value);
}

// `ancestors` tracks the current path only, so a shared (non-cyclic) sub-object
// stays valid while a self-reference returns false instead of overflowing the stack.
export function isJsonSafeValue(value: unknown, ancestors: Set<object> = new Set()): boolean {
  if (value === null) return true;
  const t = typeof value;
  if (t === "string" || t === "boolean") return true;
  // NaN/Infinity serialize to null via JSON.stringify.
  if (t === "number") return Number.isFinite(value);
  if (typeof value !== "object" || !(Array.isArray(value) || isPlainObject(value))) return false;
  if (ancestors.has(value)) return false;
  ancestors.add(value);
  const children: readonly unknown[] = Array.isArray(value) ? value : Object.values(value);
  const safe = children.every((child) => isJsonSafeValue(child, ancestors));
  ancestors.delete(value);
  return safe;
}
