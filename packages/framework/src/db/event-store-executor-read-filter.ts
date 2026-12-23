import type { ListFilterOption } from "@cosmicdrift/kumiko-types/event-store-executor-types";
import type { EntityDefinition, FieldDefinition } from "@cosmicdrift/kumiko-types/fields";
import { isOneOf, isPlainObject } from "@cosmicdrift/kumiko-types/type-guards";
import { escapeLikePattern } from "../crypto/ciphertext-pattern.ts";
import { computeBlindIndex, configuredBlindIndexKey } from "../crypto/index.ts";
import { type OwnershipClause, shiftParams } from "../engine/ownership.ts";

import { ValidationError } from "../errors/index.ts";
import { pgTypeToSqlType } from "./dialect.ts";
import { isListFilterAllowed } from "./entity-field-encryption.ts";
import { buildFilterWhere, type Table } from "./event-store-executor-context.ts";
import { extractTableInfo } from "./table-info.ts";
import { asEntityTableMeta } from "./table-introspection.ts";

// Raw-SQL WHERE under construction: fragments are AND-joined and bound against
// one positional params list, so every step appends in statement order.
export type ListWhere = {
  readonly whereSql: string[];
  readonly params: unknown[];
  readonly colSql: (field: string) => string;
};

// Rebases a clause's local $1..$n onto `params` and returns the shifted text.
export function bindShiftedClause(
  params: unknown[],
  clause: { readonly sqlText: string; readonly params: readonly unknown[] },
): string {
  const shifted = shiftParams({ sqlText: clause.sqlText, params: clause.params }, params.length);
  for (const p of shifted.params) params.push(p);
  return shifted.sqlText;
}

export function appendShiftedClause(
  where: ListWhere,
  clause: { readonly sqlText: string; readonly params: readonly unknown[] },
): void {
  where.whereSql.push(bindShiftedClause(where.params, clause));
}

export function bindPlaceholders(params: unknown[], values: readonly unknown[]): string {
  return values
    .map((value) => {
      params.push(value);
      return `$${params.length}`;
    })
    .join(", ");
}

// One array parameter instead of one placeholder per value: Postgres rejects more than 65535 binds,
// and a long id list would also bloat the SQL text that lands in the plan cache.
function inListSql(
  table: Table,
  colSql: (field: string) => string,
  params: unknown[],
  field: string,
  values: readonly unknown[],
): string {
  const columnName = extractTableInfo(table).columnOf(field);
  const pgType = asEntityTableMeta(table)?.columns.find((c) => c.name === columnName)?.pgType;
  const arrayable =
    pgType !== undefined && pgType !== "jsonb" && pgType !== "serial" && pgType !== "bigserial";
  if (!arrayable) return `${colSql(field)} IN (${bindPlaceholders(params, values)})`;
  params.push(values);
  return `${colSql(field)} = ANY($${params.length}::${pgTypeToSqlType(pgType)}[])`;
}

// multiSelect stores its options as a jsonb array — a filter value is one
// option, not the whole array, so eq/ne/in must check array containment
// (`@>`) instead of scalar `=`/`<>`/`IN` against the jsonb column.
// lt/gt/lte/gte have no containment analogue; the boot-validator already
// blocks them for screen-declared filters (screen-filter-ops.ts
// EQUALITY_ONLY), but a client-supplied facet filter reaches here
// unvalidated, so treat it as unsatisfiable rather than emitting SQL
// Postgres would reject.
function multiSelectCondition(
  colSql: (field: string) => string,
  params: unknown[],
  f: ListFilterOption,
): string {
  if (isOneOf(["lt", "gt", "lte", "gte"], f.op)) return "FALSE";
  // Bound as text then cast: a JS array makes the driver infer boolean[]/int4[]
  // for client-supplied non-string values, and `boolean[]::jsonb` is rejected
  // (500 on client input).
  const contains = (values: readonly unknown[]): string => {
    params.push(JSON.stringify(values));
    return `${colSql(f.field)} @> $${params.length}::text::jsonb`;
  };
  if (f.op === "in") {
    // Empty or non-array `in` is unsatisfiable, like buildFilterWhere's "in".
    if (!Array.isArray(f.value) || f.value.length === 0) return "FALSE";
    return `(${f.value.map((v) => contains([v])).join(" OR ")})`;
  }
  const candidates = Array.isArray(f.value) ? f.value : [f.value];
  // `@> '[]'` is true for every non-null row, so an empty array would turn
  // the filter into a silent match-all.
  if (candidates.length === 0) return "FALSE";
  // An array value means "contains all of these".
  const containment = contains(candidates);
  // A NULL column must count as "does not contain" — plain NOT(...) yields
  // NULL and would drop those rows.
  return f.op === "ne" ? `(${colSql(f.field)} IS NULL OR NOT (${containment}))` : containment;
}

const COMPARISON_SQL = { gt: ">", gte: ">=", lt: "<", lte: "<=", ne: "<>" } as const;

// Blind-index OR rewrite, lock-step with buildWhereClause in db/where-clause.ts —
// equality on lookupable fields matches the plaintext arm OR the HMAC arm.
function equalityCondition(
  table: Table,
  colSql: (field: string) => string,
  params: unknown[],
  field: string,
  value: unknown,
): string {
  const bidxKey = configuredBlindIndexKey();
  if (bidxKey !== undefined && typeof value === "string" && table[`${field}Bidx`]) {
    params.push(value, computeBlindIndex(bidxKey, value));
    return `(${colSql(field)} = $${params.length - 1} OR ${colSql(`${field}Bidx`)} = $${params.length})`;
  }
  params.push(value);
  return `${colSql(field)} = $${params.length}`;
}

// The screen-filter WHERE builder shared with screen-declared filters — buildFilterWhere
// flattens the op into a WhereObject, which this then lowers to raw SQL fragments.
function screenConditions(
  table: Table,
  colSql: (field: string) => string,
  params: unknown[],
  f: ListFilterOption,
  op: Exclude<ListFilterOption["op"], "containsIgnoreCase">,
): string[] {
  const screen = buildFilterWhere(f.field, op, f.value);
  if (screen === null) return ["FALSE"];
  return Object.entries(screen).flatMap(([field, value]) => {
    // `x <> NULL` is never true — mirror buildWhereClause's IS [NOT] NULL handling in db/where-clause.ts.
    if (value === null) return [`${colSql(field)} IS NULL`];
    if (Array.isArray(value)) return [inListSql(table, colSql, params, field, value)];
    if (!isPlainObject(value)) return [equalityCondition(table, colSql, params, field, value)];
    if (value["ne"] === null && Object.keys(value).length === 1) {
      return [`${colSql(field)} IS NOT NULL`];
    }
    return Object.entries(COMPARISON_SQL)
      .filter(([opKey]) => opKey in value)
      .map(([opKey, opSym]) => {
        params.push(value[opKey]);
        return `${colSql(field)} ${opSym} $${params.length}`;
      });
  });
}

function containsCondition(
  where: ListWhere,
  f: ListFilterOption,
  field: FieldDefinition | undefined,
): string {
  // A non-text column (jsonb, number, ...) or non-string needle matches nothing.
  if (field?.type !== "text" || typeof f.value !== "string") return "FALSE";
  where.params.push(`%${escapeLikePattern(f.value)}%`);
  return `lower(${where.colSql(f.field)}) LIKE lower($${where.params.length})`;
}

// A `filter`/`filters` entry that already pins the parentRef's entityType
// field is a real subset of the parent-ref clause's own OR-branches — the
// client-supplied filter can't widen the result, only narrow which branches
// the SQL even needs to consider. Skipped for multiSelect fields, where `eq`
// means containment (see multiSelectCondition) rather than equality.
export function deriveParentNarrowTypes(
  entity: EntityDefinition,
  payload: { readonly filter?: ListFilterOption; readonly filters?: readonly ListFilterOption[] },
): ReadonlySet<string> | undefined {
  return pinnedParentFieldValues(entity, payload, entity.parentRef?.entityTypeField);
}

// Same subset argument for the host id field: a list pinned to some hosts only needs those
// hosts resolved.
export function deriveParentNarrowHostIds(
  entity: EntityDefinition,
  payload: { readonly filter?: ListFilterOption; readonly filters?: readonly ListFilterOption[] },
): ReadonlySet<string> | undefined {
  return pinnedParentFieldValues(entity, payload, entity.parentRef?.entityIdField);
}

// The values a filter pins its field to; undefined when it does not pin it.
function pinnedValuesOf(f: ListFilterOption): readonly string[] | undefined {
  if (f.op === "eq") return typeof f.value === "string" ? [f.value] : undefined;
  if (f.op !== "in" || !Array.isArray(f.value)) return undefined;
  return f.value.every((v) => typeof v === "string") ? f.value : undefined;
}

function pinnedParentFieldValues(
  entity: EntityDefinition,
  payload: { readonly filter?: ListFilterOption; readonly filters?: readonly ListFilterOption[] },
  parentField: string | undefined,
): ReadonlySet<string> | undefined {
  if (parentField === undefined) return undefined;
  if (entity.fields[parentField]?.type === "multiSelect") return undefined;

  let narrowed: Set<string> | undefined;
  for (const f of collectListFilters(payload)) {
    const values = f.field === parentField ? pinnedValuesOf(f) : undefined;
    if (values === undefined) continue;
    narrowed = new Set(narrowed ? [...narrowed].filter((v) => values.includes(v)) : values);
  }
  return narrowed;
}

export function collectListFilters(payload: {
  readonly filter?: ListFilterOption | undefined;
  readonly filters?: readonly ListFilterOption[] | undefined;
}): readonly ListFilterOption[] {
  const single = payload.filter !== undefined ? [payload.filter] : [];
  return payload.filters !== undefined ? [...single, ...payload.filters] : single;
}

function isJsonbArrayField(field: FieldDefinition | undefined): boolean {
  return field?.type === "multiSelect" || (field?.type === "reference" && field.multiple === true);
}

export function applyListFilter(
  where: ListWhere,
  f: ListFilterOption,
  table: Table,
  entity: EntityDefinition,
  fieldReadClause: (field: string) => OwnershipClause,
): void {
  if (!Object.hasOwn(table, f.field)) {
    // skip: unknown field — not a real column, drop the filter (injection guard)
    return;
  }
  const readClause = fieldReadClause(f.field);
  if (readClause.kind === "empty") {
    where.whereSql.push("FALSE");
    // skip: no role grants read on this field, so no row may be probed
    // through it — an unsatisfiable filter beats an error, which would
    // itself confirm the field exists (field-access.ts strips silently)
    return;
  }
  if (!isListFilterAllowed(entity, f.field, f)) {
    throw new ValidationError({
      fields: [
        {
          path: `filter.${f.field}`,
          code: "field_not_filterable",
          i18nKey: "errors.validation.invalid_value",
          params: {
            field: f.field,
            op: f.op,
            hint: "Encrypted, personal and secret fields cannot be filtered; only equality on a field with find: exact or fuzzy.",
          },
        },
      ],
    });
  }
  if (readClause.kind === "sql") appendShiftedClause(where, readClause);
  const { op } = f;
  const field = entity.fields[f.field];
  if (op === "containsIgnoreCase") {
    where.whereSql.push(containsCondition(where, f, field));
  } else if (isJsonbArrayField(field)) {
    where.whereSql.push(multiSelectCondition(where.colSql, where.params, f));
  } else {
    where.whereSql.push(...screenConditions(table, where.colSql, where.params, f, op));
  }
}
