import {
  type DerivedCondition,
  type DerivedRelatedMeasure,
  type DerivedValueType,
  type EntityDefinition,
  type FieldDefinition,
  isSqlDerivedField,
  type SqlDerivedFieldDef,
} from "@cosmicdrift/kumiko-types/fields";
import type { EntityRelations } from "@cosmicdrift/kumiko-types/relations";
import { holdsCiphertextOrSecret } from "../../db/entity-field-encryption.ts";
import { parseRefTargetEntityName } from "../parse-ref-target.ts";
import type { FeatureDefinition } from "../types/index.ts";
import { bootRuleError } from "./boot-rule.ts";
import { DERIVED_SQL_FIELD_RULES } from "./derived-sql-fields-rules.ts";

export function isSortableSqlDerivedField(entity: EntityDefinition, name: string): boolean {
  const def = entity.derivedFields?.[name];
  return def !== undefined && isSqlDerivedField(def) && def.sortable === true;
}

const VALUE_TYPE_OF_FIELD_TYPE: Readonly<
  Partial<Record<FieldDefinition["type"], DerivedValueType>>
> = {
  text: "text",
  longText: "text",
  select: "text",
  tz: "text",
  reference: "text",
  number: "number",
  decimal: "decimal",
  boolean: "boolean",
  date: "date",
  timestamp: "timestamp",
};

type EntityLookup = {
  readonly entities: ReadonlyMap<string, EntityDefinition>;
  readonly relations: ReadonlyMap<string, EntityRelations>;
};

function valueTypeOfField(entity: EntityDefinition, field: string): DerivedValueType | undefined {
  if (field === "id") return "text";
  const def = entity.fields[field];
  return def === undefined ? undefined : VALUE_TYPE_OF_FIELD_TYPE[def.type];
}

function requireUsableField(where: string, entity: EntityDefinition, field: string, role: string) {
  if (field !== "id" && entity.fields[field] === undefined) {
    throw bootRuleError(DERIVED_SQL_FIELD_RULES.unknownField, {
      message: `${where}: ${role} "${field}" is not a field of the entity.`,
    });
  }
  if (valueTypeOfField(entity, field) === undefined) {
    throw bootRuleError(DERIVED_SQL_FIELD_RULES.unsupportedFieldType, {
      message: `${where}: ${role} "${field}" has type "${entity.fields[field]?.type}", which a SQL derived field cannot read (compound types and bigInt are not supported, as a bigInt loses precision above 2^53 as a number; money only as the measure of a related first).`,
    });
  }
  if (holdsCiphertextOrSecret(entity, field)) {
    throw bootRuleError(DERIVED_SQL_FIELD_RULES.encryptedField, {
      message: `${where}: ${role} "${field}" is encrypted or secret; a SQL derived field would expose or order by it.`,
    });
  }
}

function requireValueType(
  where: string,
  def: SqlDerivedFieldDef,
  expected: DerivedValueType,
): void {
  if (def.valueType !== expected) {
    throw bootRuleError(DERIVED_SQL_FIELD_RULES.valueTypeMismatch, {
      message: `${where}: valueType must be "${expected}", got "${def.valueType}".`,
    });
  }
}

function requireMoneyMeasure(
  where: string,
  def: SqlDerivedFieldDef,
  related: EntityDefinition,
  measure: Extract<DerivedRelatedMeasure, { readonly kind: "first" }>,
): void {
  if (measure.label === true) {
    throw bootRuleError(DERIVED_SQL_FIELD_RULES.labelNeedsReference, {
      message: `${where}: label: true needs a reference field, not money.`,
    });
  }
  if (holdsCiphertextOrSecret(related, measure.field)) {
    throw bootRuleError(DERIVED_SQL_FIELD_RULES.encryptedField, {
      message: `${where}: measure field "${measure.field}" is encrypted or secret; a SQL derived field would expose or order by it.`,
    });
  }
  requireUsableField(where, related, measure.orderBy, "measure orderBy");
  requireValueType(where, def, "money");
}

function validateCondition(where: string, related: EntityDefinition, condition: DerivedCondition) {
  if ("activeOn" in condition) validateActiveOn(where, related, condition.activeOn);
  else validateComparison(where, related, condition);
}

function validateActiveOn(
  where: string,
  related: EntityDefinition,
  { from, to }: Extract<DerivedCondition, { readonly activeOn: unknown }>["activeOn"],
): void {
  for (const field of [from, to]) {
    requireUsableField(where, related, field, "activeOn field");
    if (valueTypeOfField(related, field) !== "date") {
      throw bootRuleError(DERIVED_SQL_FIELD_RULES.activeOnNotDate, {
        message: `${where}: activeOn field "${field}" must be a date field.`,
      });
    }
  }
}

function validateComparison(
  where: string,
  related: EntityDefinition,
  condition: Exclude<DerivedCondition, { readonly activeOn: unknown }>,
): void {
  requireUsableField(where, related, condition.field, "where field");
  const { value, op } = condition;
  const isList = Array.isArray(value);
  if ((op === "in") !== isList) {
    throw bootRuleError(DERIVED_SQL_FIELD_RULES.inOperatorList, {
      message: `${where}: where "${condition.field}": op "in" takes a list, and only "in" does.`,
    });
  }
  if (value === null && op !== "eq" && op !== "ne") {
    throw bootRuleError(DERIVED_SQL_FIELD_RULES.nullOperator, {
      message: `${where}: where "${condition.field}": null is only valid with eq/ne.`,
    });
  }
  if (typeof value === "object" && value !== null && !isList) {
    const expected = "today" in value ? "date" : "timestamp";
    if (valueTypeOfField(related, condition.field) !== expected) {
      throw bootRuleError(DERIVED_SQL_FIELD_RULES.relativeDateFieldType, {
        message: `${where}: where "${condition.field}": ${expected === "date" ? "today" : "now"} needs a ${expected} field.`,
      });
    }
  }
}

// A sortable derived value runs its subquery for every row of the page, so the join column of
// the related table needs an index; buildEntityTable creates none for a plain reference field.
function requireJoinIndex(
  where: string,
  related: EntityDefinition,
  field: string,
  relations: EntityRelations | undefined,
): void {
  const type = related.fields[field]?.type;
  const isFileColumn = type === "file" || type === "image";
  const isForeignKey = Object.values(relations ?? {}).some(
    (relation) => relation.type === "belongsTo" && relation.foreignKey === field,
  );
  const leadsAnIndex = (related.indexes ?? []).some(({ columns: [first, second] }) => {
    return first === field || (first === "tenantId" && second === field);
  });
  if (!isFileColumn && !isForeignKey && !leadsAnIndex) {
    throw bootRuleError(DERIVED_SQL_FIELD_RULES.sortableNeedsJoinIndex, {
      message: `${where}: sortable needs an index on the related table's "${field}"; declare indexes: [{ columns: ["${field}"] }] (or ["tenantId", "${field}"]) on that entity.`,
    });
  }
}

function validateRelated(
  where: string,
  own: EntityDefinition,
  def: SqlDerivedFieldDef,
  spec: Extract<SqlDerivedFieldDef["sql"], { readonly kind: "related" }>,
  { entities, relations }: EntityLookup,
): void {
  const relatedName = parseRefTargetEntityName(spec.entity);
  const related = entities.get(relatedName);
  if (related === undefined) {
    throw bootRuleError(DERIVED_SQL_FIELD_RULES.unknownRelatedEntity, {
      message: `${where}: related entity "${spec.entity}" is not registered.`,
    });
  }
  requireUsableField(where, related, spec.on.field, "on.field");
  if (def.sortable === true) {
    requireJoinIndex(where, related, spec.on.field, relations.get(relatedName));
  }
  requireUsableField(where, own, spec.on.outer ?? "id", "on.outer");
  for (const condition of spec.where ?? []) validateCondition(where, related, condition);

  requireMeasureValueType(where, def, spec.measure, related);
}

function requireMeasureValueType(
  where: string,
  def: SqlDerivedFieldDef,
  measure: DerivedRelatedMeasure,
  related: EntityDefinition,
): void {
  if (measure.kind === "count") {
    requireValueType(where, def, "number");
    // skip: count measures no field
    return;
  }
  if (measure.kind === "first" && related.fields[measure.field]?.type === "money") {
    requireMoneyMeasure(where, def, related, measure);
    // skip: money is checked in full above
    return;
  }
  requireUsableField(where, related, measure.field, "measure field");
  if (measure.kind === "countDistinct") {
    requireValueType(where, def, "number");
    // skip: countDistinct has no orderBy or label
    return;
  }
  requireUsableField(where, related, measure.orderBy, "measure orderBy");
  if (measure.label === true) {
    const measured = related.fields[measure.field];
    if (measured?.type !== "reference" || measured.labelField === undefined) {
      throw bootRuleError(DERIVED_SQL_FIELD_RULES.labelNeedsReference, {
        message: `${where}: label: true needs a reference field with a labelField.`,
      });
    }
    requireValueType(where, def, "text");
    // skip: a label is always text, the measured field's own type does not apply
    return;
  }
  const expected = valueTypeOfField(related, measure.field);
  if (expected !== undefined) requireValueType(where, def, expected);
}

function validateCoalesce(
  where: string,
  own: EntityDefinition,
  def: SqlDerivedFieldDef,
  fields: readonly string[],
): void {
  if (fields.length === 0)
    throw bootRuleError(DERIVED_SQL_FIELD_RULES.coalesceEmpty, {
      message: `${where}: coalesce needs at least one field.`,
    });
  const types = new Set<DerivedValueType | undefined>();
  for (const field of fields) {
    requireUsableField(where, own, field, "coalesce field");
    types.add(valueTypeOfField(own, field));
  }
  if (types.size !== 1) {
    throw bootRuleError(DERIVED_SQL_FIELD_RULES.coalesceMixedTypes, {
      message: `${where}: coalesce fields must all have the same type.`,
    });
  }
  const [only] = types;
  if (only !== undefined) requireValueType(where, def, only);
}

function rejectSqlOnlyFeatures(where: string, def: { readonly valueType: DerivedValueType }) {
  if (def.valueType === "money") {
    throw bootRuleError(DERIVED_SQL_FIELD_RULES.moneyNeedsSql, {
      message: `${where}: valueType "money" needs a sql derived field (related first on a money field); a JS derive has no currency column.`,
    });
  }
  if ("sortable" in def) {
    throw bootRuleError(DERIVED_SQL_FIELD_RULES.sortableNeedsSql, {
      message: `${where}: sortable needs a sql derived field; a JS derive cannot order in SQL.`,
    });
  }
}

export function validateSqlDerivedFields(features: readonly FeatureDefinition[]): void {
  const allEntities = new Map<string, EntityDefinition>();
  const relations = new Map<string, EntityRelations>();
  for (const feature of features) {
    for (const [name, entity] of Object.entries(feature.entities ?? {})) {
      allEntities.set(name, entity);
      const entityRelations = feature.relations[name];
      if (entityRelations !== undefined) relations.set(name, entityRelations);
    }
  }
  const lookup: EntityLookup = { entities: allEntities, relations };
  for (const [entityName, entity] of allEntities) {
    for (const [key, def] of Object.entries(entity.derivedFields ?? {})) {
      const where = `Entity "${entityName}" derived field "${key}"`;
      if (!isSqlDerivedField(def)) rejectSqlOnlyFeatures(where, def);
      else if (def.sql.kind === "coalesce") validateCoalesce(where, entity, def, def.sql.fields);
      else validateRelated(where, entity, def, def.sql, lookup);
    }
  }
}
