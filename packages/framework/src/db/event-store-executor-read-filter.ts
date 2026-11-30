import type { ListFilterOption } from "@cosmicdrift/kumiko-types/event-store-executor-types";
import type { EntityDefinition, FieldDefinition } from "@cosmicdrift/kumiko-types/fields";
import { isPlainObject } from "@cosmicdrift/kumiko-types/type-guards";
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
function applyMultiSelectFilter(
  colSql: (field: string) => string,
  whereSql: string[],
  params: unknown[],
  f: ListFilterOption,
): void {
  if (f.op === "lt" || f.op === "gt" || f.op === "lte" || f.op === "gte") {
    whereSql.push("FALSE");
    // skip: lt/gt/lte/gte is unsatisfiable on a multiSelect column
    return;
  }
  if (f.op === "in") {
    if (!Array.isArray(f.value) || f.value.length === 0) {
      whereSql.push("FALSE");
      // skip: empty/non-array `in` is unsatisfiable, mirrors buildFilterWhere's "in" short-circuit
      return;
    }
    const parts = f.value.map((v) => {
      params.push(JSON.stringify([v]));
      return `${colSql(f.field)} @> $${params.length}::text::jsonb`;
    });
    whereSql.push(`(${parts.join(" OR ")})`);
    // skip: containment condition already pushed — don't fall through to the eq/ne branch below
    return;
  }
  const candidates = Array.isArray(f.value) ? f.value : [f.value];
  // `@> '[]'` is true for every non-null row, so an empty array would turn
  // the filter into a silent match-all.
  if (candidates.length === 0) {
    whereSql.push("FALSE");
    // skip: empty candidate list is unsatisfiable
    return;
  }
  // Bound as text then cast: a JS array makes the driver infer boolean[]/int4[]
  // for client-supplied non-string values, and `boolean[]::jsonb` is rejected
  // (500 on client input). An array value means "contains all of these".
  params.push(JSON.stringify(candidates));
  const containment = `${colSql(f.field)} @> $${params.length}::text::jsonb`;
  // A NULL column must count as "does not contain" — plain NOT(...) yields
  // NULL and would drop those rows.
  whereSql.push(
    f.op === "ne" ? `(${colSql(f.field)} IS NULL OR NOT (${containment}))` : containment,
  );
}

// Falls through to the screen-filter WHERE builder shared with
// screen-declared filters — buildFilterWhere flattens the op into a
// WhereObject, which this then lowers to raw SQL fragments.
function applyScreenFilter(
  table: Table,
  colSql: (field: string) => string,
  whereSql: string[],
  params: unknown[],
  f: ListFilterOption,
  op: Exclude<ListFilterOption["op"], "containsIgnoreCase">,
): void {
  const screen = buildFilterWhere(f.field, op, f.value);
  if (screen === null) {
    whereSql.push("FALSE");
    // skip: filter is unsatisfiable → emit FALSE, no params to bind
    return;
  }
  for (const [field, value] of Object.entries(screen)) {
    // `x <> NULL` is never true — mirror buildWhereClause's IS [NOT] NULL handling in db/where-clause.ts.
    if (value === null) {
      whereSql.push(`${colSql(field)} IS NULL`);
    } else if (Array.isArray(value)) {
      whereSql.push(inListSql(table, colSql, params, field, value));
    } else if (isPlainObject(value)) {
      if (value["ne"] === null && Object.keys(value).length === 1) {
        whereSql.push(`${colSql(field)} IS NOT NULL`);
        continue;
      }
      const opMap: Record<string, string> = {
        gt: ">",
        gte: ">=",
        lt: "<",
        lte: "<=",
        ne: "<>",
      };
      for (const [opKey, opSym] of Object.entries(opMap)) {
        if (!(opKey in value)) continue;
        params.push(value[opKey]);
        whereSql.push(`${colSql(field)} ${opSym} $${params.length}`);
      }
    } else {
      // Blind-index OR rewrite, lock-step with buildWhereClause
      // in db/where-clause.ts — equality on lookupable fields matches the
      // plaintext arm OR the HMAC arm.
      const bidxKey = configuredBlindIndexKey();
      if (bidxKey !== undefined && typeof value === "string" && table[`${field}Bidx`]) {
        params.push(value, computeBlindIndex(bidxKey, value));
        whereSql.push(
          `(${colSql(field)} = $${params.length - 1} OR ${colSql(`${field}Bidx`)} = $${params.length})`,
        );
      } else {
        params.push(value);
        whereSql.push(`${colSql(field)} = $${params.length}`);
      }
    }
  }
}

// A `filter`/`filters` entry that already pins the parentRef's entityType
// field is a real subset of the parent-ref clause's own OR-branches — the
// client-supplied filter can't widen the result, only narrow which branches
// the SQL even needs to consider. Skipped for multiSelect fields, where `eq`
// means containment (see applyMultiSelectFilter) rather than equality.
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

function pinnedParentFieldValues(
  entity: EntityDefinition,
  payload: { readonly filter?: ListFilterOption; readonly filters?: readonly ListFilterOption[] },
  parentField: string | undefined,
): ReadonlySet<string> | undefined {
  if (parentField === undefined) return undefined;
  if (entity.fields[parentField]?.type === "multiSelect") return undefined;

  const fieldFilters = [
    ...(payload.filter ? [payload.filter] : []),
    ...(payload.filters ?? []),
  ].filter((f) => f.field === parentField);

  let narrowed: Set<string> | undefined;
  for (const f of fieldFilters) {
    let values: readonly string[] | undefined;
    if (f.op === "eq" && typeof f.value === "string") {
      values = [f.value];
    } else if (
      f.op === "in" &&
      Array.isArray(f.value) &&
      f.value.every((v) => typeof v === "string")
    ) {
      values = f.value;
    }
    if (values === undefined) continue;
    narrowed =
      narrowed === undefined
        ? new Set(values)
        : new Set([...narrowed].filter((v) => values.includes(v)));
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
  if (op === "containsIgnoreCase") {
    const isMatchable = entity.fields[f.field]?.type === "text" && typeof f.value === "string";
    if (!isMatchable) {
      where.whereSql.push("FALSE");
      // skip: non-text column (jsonb, number, ...) or non-string needle matches nothing
      return;
    }
    where.params.push(`%${escapeLikePattern(f.value)}%`);
    where.whereSql.push(`lower(${where.colSql(f.field)}) LIKE lower($${where.params.length})`);
    // skip: pattern condition pushed — buildFilterWhere has no contains op
    return;
  }
  if (isJsonbArrayField(entity.fields[f.field])) {
    applyMultiSelectFilter(where.colSql, where.whereSql, where.params, f);
    // skip: jsonb-array field already handled — don't fall through to applyScreenFilter
    return;
  }
  applyScreenFilter(table, where.colSql, where.whereSql, where.params, f, op);
}
