import { collectPiiSubjectFields } from "@cosmicdrift/kumiko-framework/crypto";
import type { EntityDefinition } from "@cosmicdrift/kumiko-framework/engine";

/** Every field name that holds personal data in any entity of the app: `pii`, `userOwned`,
 *  `tenantOwned` and `recordOwned` (the fields the framework encrypts per subject). `subjectRef`
 *  is left out on purpose: it is only a foreign key into `user` with no content of its own. */
export function collectPiiFieldNames(
  entities: ReadonlyMap<string, EntityDefinition>,
): ReadonlySet<string> {
  const names = new Set<string>();
  for (const entity of entities.values()) {
    for (const fieldName of collectPiiSubjectFields(entity)) names.add(fieldName);
  }
  return names;
}

function hasToJson(value: object): value is { toJSON: () => unknown } {
  return "toJSON" in value && typeof value.toJSON === "function";
}

function strip(value: unknown, names: ReadonlySet<string>): unknown {
  if (Array.isArray(value)) return value.map((item) => strip(item, names));
  if (typeof value !== "object" || value === null) return value;
  // Strip what JSON.stringify would write: a Date or Temporal value becomes its ISO string through
  // toJSON instead of `{}`, and a class instance without toJSON is still copied key by key, so a
  // personal-data field on it cannot pass.
  if (hasToJson(value)) {
    const json = value.toJSON();
    if (json !== value) return strip(json, names);
  }
  const out: Record<string, unknown> = {};
  for (const [key, inner] of Object.entries(value)) {
    if (!names.has(key)) out[key] = strip(inner, names);
  }
  return out;
}

/** Removes personal-data keys at any depth, whatever entity the object belongs to, so a nested
 *  object of another entity cannot carry a value out. A name clash with a harmless field costs a
 *  visible key, never a leaked value. */
export function stripPii(data: unknown, names: ReadonlySet<string>): unknown {
  return names.size === 0 ? data : strip(data, names);
}
