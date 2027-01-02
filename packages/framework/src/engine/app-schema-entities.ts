import { isSqlDerivedField } from "@cosmicdrift/kumiko-types/fields";
import type { EntityDefinition } from "../ui-types/index.ts";
import {
  isJsonSafeArray,
  isJsonSafeObject,
  isJsonSafeValue,
  isPlainObject,
} from "./app-schema-json-safety.ts";
import { assertValidMultilineRows } from "./app-schema-multiline-rows.ts";
import type {
  ClientDerivedFieldDef,
  DerivedFieldDef,
  EntityFieldDefinition,
  FieldDefinition,
} from "./types/fields.ts";

export function projectEntities(
  entities: Readonly<Record<string, EntityDefinition>>,
): Readonly<Record<string, EntityDefinition>> {
  return Object.fromEntries(
    Object.entries(entities).map(([name, entity]) => [name, projectEntity(name, entity)]),
  );
}

// EntityDefinition is a discriminated union of field types, and we know the
// JSON-safe properties for each type. Rather than handling every variant
// separately, walk the field map and filter it through the whitelist. Values
// that do not pass through include server-only runtime values such as
// ZodValidate functions, computed functions, and default functions.
function projectEntity(entityName: string, entity: EntityDefinition): EntityDefinition {
  const fieldsOut: Record<string, EntityFieldDefinition> = Object.fromEntries(
    Object.entries(entity.fields).map(([fieldName, fieldDef]) => {
      assertValidMultilineRows(`Entity "${entityName}"`, fieldName, fieldDef);
      return [fieldName, projectField(fieldDef)];
    }),
  );
  // derivedFields MUST be included in the client schema (metadata only, not the
  // derive function): computeListViewModel resolves an entityList column via
  // `entity.derivedFields[field].valueType`; without the entry it throws
  // "references unknown field". The executor has already attached the value
  // server-side to the row; the client only needs valueType for rendering.
  const derivedOut: Record<string, ClientDerivedFieldDef> = Object.fromEntries(
    Object.entries(entity.derivedFields ?? {}).map(([name, derivedDef]) => [
      name,
      projectDerivedField(derivedDef),
    ]),
  );
  // EntityDefinition accepts idType/access/searchWeight as optional, but we omit
  // them because the browser renderer does not read them. `table` is included
  // in case apps reference `entity.table` directly.
  // No cast is needed: all omitted fields are optional (`?`).
  return {
    name: entity.name,
    fields: fieldsOut,
    // @cast-boundary schema-walk: EntityDefinition.derivedFields is typed for
    // the SERVER (derive required); this is the one place a client schema
    // narrows it to ClientDerivedFieldDef (valueType only) — the cast lives
    // at the actual server/client type boundary instead of inside
    // projectDerivedField, which now honestly returns the narrower type.
    ...(Object.keys(derivedOut).length > 0 && {
      derivedFields: derivedOut as unknown as Record<string, DerivedFieldDef>,
    }),
    ...(typeof entity.table === "string" && { table: entity.table }),
    ...(typeof entity.defaultCurrency === "string" && {
      defaultCurrency: entity.defaultCurrency,
    }),
    ...(entity.lockedWhen !== undefined && { lockedWhen: entity.lockedWhen }),
  };
}

// derive/sql are server-only and not JSON-safe (they would trip the output-walk guard).
function projectDerivedField(derivedDef: DerivedFieldDef): ClientDerivedFieldDef {
  return {
    valueType: derivedDef.valueType,
    ...(isSqlDerivedField(derivedDef) &&
      derivedDef.sortable === true && { sortable: true as const }),
  };
}

// Per-field whitelist. Every forwarded value must be JSON-safe (literal, or
// an array/plain-object built only from JSON-safe values) — even though the
// FieldDefinition types only type `default` as a literal, the sample-authoring
// pattern `as unknown as EntityDefinition` has already let function-valued
// defaults slip through. This whitelist is defense-in-depth that catches them
// BEFORE JSON.stringify silently drops them in the browser-injection pipeline.
// The same check gates the structured properties below (`multiline`,
// `derived`, `totals`, `totalsMatch`) — a top-level `Array.isArray`/plain-
// object check alone would let a function survive one level deep.
//
// Cast at the exit `as EntityFieldDefinition`: type-system-wise our out-map only
// satisfies the discriminated union with an unnarrowed `type` string — the
// cast bridges the variant inference TS can't recompute from a generic
// Record.
type FieldPropertyGate = (value: unknown) => boolean;

const isStringValue: FieldPropertyGate = (value) => typeof value === "string";
const isBooleanValue: FieldPropertyGate = (value) => typeof value === "boolean";
const isNumberValue: FieldPropertyGate = (value) => typeof value === "number";
const isTrueValue: FieldPropertyGate = (value) => value === true;
const isNumberOrStringValue: FieldPropertyGate = (value) =>
  typeof value === "number" || typeof value === "string";
const isBooleanOrJsonSafeObject: FieldPropertyGate = (value) =>
  typeof value === "boolean" || isJsonSafeObject(value);
const isUnitSpec: FieldPropertyGate = (value) =>
  typeof value === "string" || (isPlainObject(value) && typeof value["field"] === "string");

// Forwarded in this order, so the client schema keeps its key order.
const FORWARDED_FIELD_PROPERTIES: readonly (readonly [
  key: string,
  isForwarded: FieldPropertyGate,
])[] = [
  ["type", isStringValue],
  ["required", isBooleanValue],
  ["sortable", isBooleanValue],
  // filterable controls the faceted filter dropdowns in the renderer (select/
  // boolean), so it must be included in the client schema.
  ["filterable", isBooleanValue],
  ["searchable", isBooleanValue],
  ["default", isJsonSafeValue],
  // Select: the options list is plain JSON, so forward it.
  ["options", Array.isArray],
  ["optionTones", isJsonSafeObject],
  // Select with display "radio": cards and per-option descriptions are drawn by the renderer.
  ["radioVariant", isStringValue],
  ["optionDescriptions", isJsonSafeObject],
  // Native shells only; the web badge has no icon slot.
  ["optionIcons", isJsonSafeObject],
  // Reference: entity target, labelField, and multiple are required by the
  // renderer. ReferenceInput builds the options query from refEntity/refFeature
  // and resolves the label through labelField; without these properties, the
  // dropdown is empty (the QN becomes `<feature>:query::list` → 404).
  ["entity", isStringValue],
  ["labelField", isStringValue],
  // Author-supplied picker source — without it the client falls back to the list handler.
  ["optionsQuery", isStringValue],
  // Select: tier/tenant availability of the static options, loaded by the renderer.
  ["optionsAvailabilityQuery", isStringValue],
  // Select: options only offered while a sibling-field condition holds; the renderer filters, the write path enforces.
  ["conditionalOptions", Array.isArray],
  // Conditional field state: the renderer evaluates it per row/form, the write path enforces requiredWhen.
  ["visibleWhen", isJsonSafeObject],
  ["requiredWhen", isJsonSafeObject],
  ["multiple", isBooleanValue],
  // MultiSelect: display picks checkboxes vs. combobox in the renderer,
  // columns/maxRows size the checkbox grid — without these the renderer
  // always falls back to the combobox. Select: display picks
  // "radio" | "dropdown" the same way.
  ["display", isStringValue],
  ["columns", isNumberValue],
  ["maxRows", isNumberValue],
  // text/longText: textarea row count — DefaultInput renders a single-line
  // input otherwise.
  ["multiline", isBooleanOrJsonSafeObject],
  // text: the renderer draws a file picker and drop target that fills the value.
  ["fileInput", isJsonSafeObject],
  // number: Zod write-boundary bounds. date/timestamp/locatedTimestamp:
  // ISO-string picker bounds — same keys, different literal type.
  ["min", isNumberOrStringValue],
  ["max", isNumberOrStringValue],
  // date/timestamp/locatedTimestamp: display/parsing locale override.
  ["locale", isStringValue],
  // image/images: which camera a mobile capture opens.
  ["capture", isStringValue],
  // number: display-only suffix, static or read from a sibling field of the row.
  ["unit", isUnitSpec],
  // number/decimal/bigInt: `false` drops thousands separators (e.g. a year).
  ["grouping", isBooleanValue],
  // text: "password" masks the input and blocks URL prefill in the renderer.
  ["format", isStringValue],
  // Write-response redaction stays server-side; the renderer needs the flag to
  // refuse any prefill (URL or handoff) into the field.
  ["sensitive", isTrueValue],
  // Without it the renderer shows a plain text input for a field whose value never leaves the server.
  ["writeOnly", isTrueValue],
  // timestamp: the edit view-model derives its wall-clock input mode from this.
  ["locatedBy", isStringValue],
  // timestamp: the renderer derives the lower bound and the submit check from the named field.
  ["notBefore", isStringValue],
  // file/image/images: upload picker constraints; the first variant key picks
  // the preview variant.
  ["accept", isJsonSafeArray],
  ["maxSize", isStringValue],
  ["maxCount", isNumberValue],
  ["variants", isJsonSafeObject],
  // decimal, incl. embedded sub-fields: rounding of derived embedded-list cells.
  ["scale", isNumberValue],
  // money: declared currency source (MoneyCurrencySource) — without
  // it the renderer can't tell a "currency: { kind: 'tenant' }" field apart
  // from an undeclared one and always falls back to entity.defaultCurrency.
  ["currency", isJsonSafeObject],
  // embedded lists: row-count bounds, computed cells, totals row, and the
  // sibling-money-field totals check.
  ["minItems", isNumberValue],
  ["maxItems", isNumberValue],
  ["derived", isJsonSafeObject],
  ["totals", isJsonSafeArray],
  ["totalsMatch", isJsonSafeObject],
];

function projectField(fieldDef: FieldDefinition): EntityFieldDefinition {
  const def = fieldDef as Record<string, unknown>; // @cast-boundary schema-walk
  const out: Record<string, unknown> = {};
  for (const [key, isForwarded] of FORWARDED_FIELD_PROPERTIES) {
    if (isForwarded(def[key])) out[key] = def[key];
  }
  // embedded lists: the sub-field map itself — without it the client-side
  // edit view-model iterates `undefined` and the screen crashes.
  // Recursive per sub-field, NOT a blanket isJsonSafeValue gate: a single
  // sub-field carrying a validator fn would otherwise drop the whole map,
  // and a blanket copy would ship server internals.
  if (isPlainObject(def["schema"])) {
    out["schema"] = Object.fromEntries(
      Object.entries(def["schema"]).map(([k, v]) => [k, projectField(v as FieldDefinition)]), // @cast-boundary schema-walk
    );
  }
  return out as EntityFieldDefinition; // @cast-boundary schema-walk
}
