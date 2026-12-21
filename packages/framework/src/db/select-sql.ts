import type { SelectOptions, WhereObject } from "@cosmicdrift/kumiko-types/where-clause-types";
import { buildDistinctOnClause } from "./distinct-on.ts";
import { quoteIdent } from "./sql-identifier.ts";
import type { TableInfo } from "./table-info.ts";
import { buildWhereClause } from "./where-clause.ts";

function selectColumnList(info: TableInfo, fields: readonly string[] | undefined): string {
  if (fields === undefined) return "*";
  if (fields.length === 0) {
    throw new Error(`selectMany: fields must not be empty for "${info.name}"`);
  }
  return fields
    .map((field) => {
      if (!info.hasColumn(field)) {
        throw new Error(`selectMany: fields entry "${field}" is not a column of "${info.name}"`);
      }
      return quoteIdent(info.columnOf(field));
    })
    .join(", ");
}

function orderByClause(info: TableInfo, orderBy: SelectOptions["orderBy"]): string {
  if (!orderBy) return "";
  const clauses = Array.isArray(orderBy) ? orderBy : [orderBy];
  const parts = clauses.map((c) => {
    const col = info.columnOf(c.col);
    const dir = c.direction === "desc" ? "DESC" : "ASC";
    return `${quoteIdent(col)} ${dir}`;
  });
  return parts.length > 0 ? ` ORDER BY ${parts.join(", ")}` : "";
}

// Interpolated, not bound — guard against a non-integer slipping in via an
// `any`-typed call site and injecting SQL.
function rowBoundClause(keyword: "LIMIT" | "OFFSET", value: number | undefined): string {
  if (value === undefined) return "";
  if (!Number.isInteger(value) || value < 0) {
    throw new Error(
      `selectMany: ${keyword.toLowerCase()} must be a non-negative integer, got ${value}`,
    );
  }
  return ` ${keyword} ${value}`;
}

export function buildSelectSql(
  info: TableInfo,
  where: WhereObject | undefined,
  options: SelectOptions | undefined,
): { readonly sqlText: string; readonly values: readonly unknown[] } {
  const distinctOn = buildDistinctOnClause(info, options?.distinctOn, options?.orderBy);
  const distinctPrefix =
    distinctOn === undefined
      ? ""
      : `DISTINCT ON (${distinctOn.columns.map(quoteIdent).join(", ")}) `;
  let sqlText = `SELECT ${distinctPrefix}${selectColumnList(info, options?.fields)} FROM ${quoteIdent(info.name)}`;
  let values: readonly unknown[] = [];
  if (where && Object.keys(where).length > 0) {
    const w = buildWhereClause(info, where, 1);
    sqlText += ` WHERE ${w.sqlText}`;
    values = w.values;
  }
  sqlText += orderByClause(info, distinctOn?.orderBy ?? options?.orderBy);
  sqlText += rowBoundClause("LIMIT", options?.limit);
  sqlText += rowBoundClause("OFFSET", options?.offset);
  return { sqlText, values };
}
