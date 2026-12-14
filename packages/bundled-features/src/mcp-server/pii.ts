import { collectPiiSubjectFields } from "@cosmicdrift/kumiko-framework/crypto";
import type { EntityDefinition } from "@cosmicdrift/kumiko-framework/engine";
import { type DerivedFieldDef, isSqlDerivedField } from "@cosmicdrift/kumiko-types/fields";

/** Whether a derived field reads personal data. A JS `derive` is opaque, so it counts as personal
 *  whenever its entity holds any personal field; a SQL one is resolved to the fields it reads
 *  (`coalesce.fields`, `related.measure.field` and a label of the target entity). */
function derivedReadsPii(
  def: DerivedFieldDef,
  own: ReadonlySet<string>,
  entities: ReadonlyMap<string, EntityDefinition>,
): boolean {
  if (!isSqlDerivedField(def)) return own.size > 0;
  const { sql } = def;
  if (sql.kind === "coalesce") return sql.fields.some((field) => own.has(field));
  const target = entities.get(sql.entity);
  // An unknown target cannot be checked, so it fails closed.
  if (target === undefined) return true;
  const targetPii = new Set(collectPiiSubjectFields(target));
  const { measure } = sql;
  if (measure.kind === "count") return false;
  if (measure.kind === "first" && measure.label === true) return targetPii.size > 0;
  return targetPii.has(measure.field);
}

/** Every field name that holds personal data in any entity of the app: `pii`, `userOwned`,
 *  `tenantOwned` and `recordOwned` (the fields the framework encrypts per subject), plus the
 *  derived fields that read them. `subjectRef` is left out on purpose: it is only a foreign key
 *  into `user` with no content of its own. */
export function collectPiiFieldNames(
  entities: ReadonlyMap<string, EntityDefinition>,
): ReadonlySet<string> {
  const names = new Set<string>();
  for (const entity of entities.values()) {
    const own = new Set(collectPiiSubjectFields(entity));
    for (const fieldName of own) names.add(fieldName);
    for (const [derivedName, def] of Object.entries(entity.derivedFields ?? {})) {
      if (derivedReadsPii(def, own, entities)) names.add(derivedName);
    }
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
