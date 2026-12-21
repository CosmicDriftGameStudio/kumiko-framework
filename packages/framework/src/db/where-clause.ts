import { propertyOf } from "@cosmicdrift/kumiko-types/type-guards";
import type {
  JsonTextMatch,
  WhereObject,
  WhereOperator,
} from "@cosmicdrift/kumiko-types/where-clause-types";
import { computeBlindIndex, configuredBlindIndexKey } from "../crypto/blind-index.ts";
import { escapeLikePattern } from "../crypto/ciphertext-pattern.ts";
import { prepareJsonbValue, prepareValue } from "./driver-value-preparation.ts";
import { quoteIdent } from "./sql-identifier.ts";
import type { TableInfo } from "./table-info.ts";

type WhereColumn = {
  readonly info: TableInfo;
  readonly column: string;
  readonly pgType: string | undefined;
  readonly ref: (column: string) => string;
  readonly bind: (value: unknown) => string;
};

// undefined = this operator contributes no condition
type OperatorEmitter = (target: WhereColumn, operator: WhereOperator) => string | undefined;

function isJsonTextMatchList(
  value: JsonTextMatch | readonly JsonTextMatch[],
): value is readonly JsonTextMatch[] {
  return Array.isArray(value);
}

function isWhereOperator(v: unknown): v is WhereOperator {
  if (v === null || typeof v !== "object" || Array.isArray(v)) return false;
  // Don't false-positive on Date / Temporal / other domain-objects.
  // WhereOperator is plain object literal with at most these keys.
  const keys = Object.keys(v);
  if (keys.length === 0) return false;
  return keys.every((key) => Object.hasOwn(OPERATOR_EMITTERS, key));
}

function isJsonbScalar(value: unknown): boolean {
  return value !== null && typeof value !== "object";
}

function valueList(target: WhereColumn, values: readonly unknown[]): string {
  return values
    .map((v) => {
      const p = prepareValue(v, target.pgType);
      return p.kind === "literal" ? p.literal : `${target.bind(p.bound)}${p.sql}`;
    })
    .join(", ");
}

// multiSelect (and any other jsonb-array-of-scalars column) stores an
// array — a filter value is one option, not the whole array, so eq/ne/in
// must check array containment (`@>`) instead of scalar `=`/`<>`/`IN`
// against the jsonb column, which Postgres rejects outright.
// Mirrors applyMultiSelectFilter in event-store-executor-read-filter.ts — keep in lock-step.
function jsonbContainsAny(target: WhereColumn, candidates: readonly unknown[]): string {
  const { column, ref, bind } = target;
  if (candidates.length === 0) return "FALSE";
  const parts: string[] = [];
  for (const v of candidates) {
    const p = prepareJsonbValue([v]);
    // prepareJsonbValue never returns kind:"literal" (only prepareValue's
    // isSqlExpression branch does) — narrow anyway, PreparedValue is a union.
    if (p && p.kind === "param") {
      parts.push(`${ref(column)} @> ${bind(p.bound)}${p.sql}`);
    }
    // A jsonb column holding the scalar itself is never `@>` an array of it.
    if (isJsonbScalar(v)) {
      parts.push(`${ref(column)} = ${bind(JSON.stringify(v))}::text::jsonb`);
    }
  }
  return parts.length > 0 ? `(${parts.join(" OR ")})` : "FALSE";
}

function isValidJsonTextMatch(match: unknown): match is JsonTextMatch {
  if (match === null || typeof match !== "object") return false;
  const keys = propertyOf(match, "keys");
  return (
    Array.isArray(keys) &&
    keys.length > 0 &&
    keys.every((k) => typeof k === "string") &&
    typeof propertyOf(match, "eq") === "string"
  );
}

function jsonTextMatchCondition(target: WhereColumn, match: unknown): string {
  const { column, ref, bind } = target;
  if (!isValidJsonTextMatch(match)) {
    throw new Error(
      `where: jsonText on column "${column}" needs non-empty string keys and a string eq`,
    );
  }
  const lookups = match.keys.map((key) => `${ref(column)}->>${bind(key)}::text`);
  const lhs = lookups.length === 1 ? lookups[0] : `COALESCE(${lookups.join(", ")})`;
  return `(${lhs} = ${bind(match.eq)})`;
}

function emitJsonText(target: WhereColumn, operator: WhereOperator): string | undefined {
  const { column, pgType } = target;
  const operand = operator.jsonText;
  if (operand === undefined) return undefined;
  if (Object.keys(operator).length > 1) {
    throw new Error(
      `where: jsonText on column "${column}" cannot be combined with other operators`,
    );
  }
  if (pgType !== "jsonb") {
    throw new Error(`where: jsonText requires a jsonb column, "${column}" is ${pgType}`);
  }
  const matches = isJsonTextMatchList(operand) ? operand : [operand];
  if (matches.length === 0) return "FALSE";
  return matches.map((match) => jsonTextMatchCondition(target, match)).join(" AND ");
}

function comparisonCondition(target: WhereColumn, symbol: string, operand: unknown): string {
  const { column, pgType, ref, bind } = target;
  const p = prepareValue(operand, pgType);
  return p.kind === "literal"
    ? `${ref(column)} ${symbol} ${p.literal}`
    : `${ref(column)} ${symbol} ${bind(p.bound)}${p.sql}`;
}

function comparisonEmitter(
  key: "gt" | "gte" | "lt" | "lte" | "like",
  symbol: string,
): OperatorEmitter {
  return (target, operator) => {
    const operand: unknown = operator[key];
    if (operand === undefined) return undefined;
    // Mirrors applyMultiSelectFilter: ordering/pattern ops have no meaning on a jsonb
    // option array (`like` would crash as `jsonb ~~ jsonb`), so match nothing.
    if (target.pgType === "jsonb") return "FALSE";
    return comparisonCondition(target, symbol, operand);
  };
}

function escapedPatternEmitter(
  key: "contains" | "startsWith",
  toPattern: (escaped: string) => string,
): OperatorEmitter {
  return (target, operator) => {
    const operand: unknown = operator[key];
    if (operand === undefined) return undefined;
    if (typeof operand !== "string") {
      throw new Error(`where: ${key} on column "${target.column}" needs a string`);
    }
    if (target.pgType === "jsonb") return "FALSE";
    return comparisonCondition(target, "LIKE", toPattern(escapeLikePattern(operand)));
  };
}

function usableBlindIndex(
  target: WhereColumn,
): { key: NonNullable<ReturnType<typeof configuredBlindIndexKey>>; column: string } | undefined {
  const key = configuredBlindIndexKey();
  const column = `${target.column}_bidx`;
  if (key === undefined || target.column.endsWith("_bidx") || !target.info.hasColumn(column)) {
    return undefined;
  }
  return { key, column };
}

// Empty when the column has no usable index or no value is a string.
function blindIndexMatch(
  target: WhereColumn,
  values: readonly unknown[],
): { column: string; hashes: string[] } | undefined {
  const bidx = usableBlindIndex(target);
  const strings = values.filter((value) => typeof value === "string");
  if (bidx === undefined || strings.length === 0) return undefined;
  const hashes = strings.map((value) => target.bind(computeBlindIndex(bidx.key, value)));
  return { column: target.ref(bidx.column), hashes };
}

function inCondition(target: WhereColumn, values: readonly unknown[]): string {
  const plaintextArm = `${target.ref(target.column)} IN (${valueList(target, values)})`;
  const match = blindIndexMatch(target, values);
  if (match === undefined) return plaintextArm;
  return `(${plaintextArm} OR ${match.column} IN (${match.hashes.join(", ")}))`;
}

// Mirrors applyMultiSelectFilter: an array `ne` means "does not contain all of these".
function jsonbNotEqualCondition(target: WhereColumn, operand: unknown): string | undefined {
  const { column, ref, bind } = target;
  if (Array.isArray(operand)) {
    if (operand.length === 0) return "FALSE";
    const p = prepareJsonbValue(operand);
    if (p && p.kind === "param") {
      return `(${ref(column)} IS NULL OR NOT (${ref(column)} @> ${bind(p.bound)}${p.sql}))`;
    }
  }
  if (isJsonbScalar(operand)) {
    const p = prepareJsonbValue([operand]);
    if (p && p.kind === "param") {
      return `(${ref(column)} IS NULL OR NOT (${ref(column)} @> ${bind(p.bound)}${p.sql} OR ${ref(column)} = ${bind(JSON.stringify(operand))}::text::jsonb))`;
    }
  }
  return undefined;
}

function emitNotEqual(target: WhereColumn, operator: WhereOperator): string | undefined {
  const operand = operator.ne;
  if (operand === undefined) return undefined;
  if (operand === null && Object.keys(operator).length === 1) {
    return `${target.ref(target.column)} IS NOT NULL`;
  }
  if (target.pgType === "jsonb") {
    const jsonbCondition = jsonbNotEqualCondition(target, operand);
    if (jsonbCondition !== undefined) return jsonbCondition;
  }
  const plaintextArm = comparisonCondition(target, "<>", operand);
  const match = target.pgType === "jsonb" ? undefined : blindIndexMatch(target, [operand]);
  if (match === undefined) return plaintextArm;
  // Plaintext legacy rows have no hash and must survive the exclusion.
  return `(${plaintextArm} AND (${match.column} IS NULL OR ${match.column} <> ${match.hashes.join()}))`;
}

function emitIn(target: WhereColumn, operator: WhereOperator): string | undefined {
  const operand = operator.in;
  if (operand === undefined) return undefined;
  if (!Array.isArray(operand))
    throw new Error(`where: in on column "${target.column}" needs an array`);
  if (target.pgType === "jsonb") return jsonbContainsAny(target, operand);
  if (operand.length === 0) return "FALSE";
  return inCondition(target, operand);
}

function emitNotIn(target: WhereColumn, operator: WhereOperator): string | undefined {
  const operand = operator.notIn;
  if (operand === undefined) return undefined;
  if (!Array.isArray(operand)) {
    throw new Error(`where: notIn on column "${target.column}" needs an array`);
  }
  if (target.pgType === "jsonb") {
    throw new Error(`where: notIn is not supported on jsonb column "${target.column}"`);
  }
  if (operand.length === 0) return "TRUE";
  const plaintextArm = `${target.ref(target.column)} NOT IN (${valueList(target, operand)})`;
  const match = blindIndexMatch(target, operand);
  if (match === undefined) return plaintextArm;
  return `(${plaintextArm} AND (${match.column} IS NULL OR ${match.column} NOT IN (${match.hashes.join(", ")})))`;
}

function emitEqualsIgnoreCase(target: WhereColumn, operator: WhereOperator): string | undefined {
  const operand: unknown = operator.equalsIgnoreCase;
  if (operand === undefined) return undefined;
  if (typeof operand !== "string") {
    throw new Error(`where: equalsIgnoreCase on column "${target.column}" needs a string`);
  }
  if (target.pgType === "jsonb") return "FALSE";
  return `lower(${target.ref(target.column)}) = lower(${target.bind(operand)}::text)`;
}

// Insertion order is the SQL emission order. jsonText comes first so its "cannot be combined" error wins over any other
// operator's error; the rest keep the historical order gt, gte, lt, lte, ne, like, contains, startsWith, equalsIgnoreCase, in, notIn.
const OPERATOR_EMITTERS: Readonly<Record<keyof WhereOperator, OperatorEmitter>> = {
  jsonText: emitJsonText,
  gt: comparisonEmitter("gt", ">"),
  gte: comparisonEmitter("gte", ">="),
  lt: comparisonEmitter("lt", "<"),
  lte: comparisonEmitter("lte", "<="),
  ne: emitNotEqual,
  like: comparisonEmitter("like", "LIKE"),
  contains: escapedPatternEmitter("contains", (escaped) => `%${escaped}%`),
  startsWith: escapedPatternEmitter("startsWith", (escaped) => `${escaped}%`),
  equalsIgnoreCase: emitEqualsIgnoreCase,
  in: emitIn,
  notIn: emitNotIn,
};

function operatorConditions(target: WhereColumn, operator: WhereOperator): string[] {
  const conditions: string[] = [];
  for (const emit of Object.values(OPERATOR_EMITTERS)) {
    const condition = emit(target, operator);
    if (condition !== undefined) conditions.push(condition);
  }
  // An empty result would drop the WHERE and turn deleteMany/selectMany into whole-table operations.
  if (conditions.length === 0) {
    throw new Error(`where: operator on column "${target.column}" has no defined operand`);
  }
  return conditions;
}

// Blind-index OR rewrite: if the column has a bidx
// counterpart (suffix convention `<col>_bidx`, framework-reserved)
// and a key is configured, equality matches both arms —
// plaintext legacy rows via the plaintext arm, encrypted rows
// via the HMAC. The `kumiko-pii:` prefix on ciphertexts makes
// a random match on the plaintext arm practically impossible.
function equalityCondition(target: WhereColumn, value: unknown): string {
  const { column, pgType, ref, bind } = target;
  const p = prepareValue(value, pgType);
  if (p.kind === "literal") return `${ref(column)} = ${p.literal}`;
  const bidx = usableBlindIndex(target);
  if (bidx !== undefined && typeof value === "string") {
    return `(${ref(column)} = ${bind(p.bound)} OR ${ref(bidx.column)} = ${bind(computeBlindIndex(bidx.key, value))})`;
  }
  return `${ref(column)} = ${bind(p.bound)}${p.sql}`;
}

function arrayCondition(target: WhereColumn, values: readonly unknown[]): string {
  if (values.length === 0) return "FALSE";
  if (target.pgType === "jsonb") return jsonbContainsAny(target, values);
  return inCondition(target, values);
}

function conditionsForValue(target: WhereColumn, value: unknown): string[] {
  if (value === null) return [`${target.ref(target.column)} IS NULL`];
  if (Array.isArray(value)) return [arrayCondition(target, value)];
  if (isWhereOperator(value)) return operatorConditions(target, value);
  if (target.pgType === "jsonb" && isJsonbScalar(value)) {
    return [jsonbContainsAny(target, [value])];
  }
  return [equalityCondition(target, value)];
}

export function buildWhereClause(
  info: TableInfo,
  where: WhereObject,
  startIndex: number,
  qualifier?: string,
): { sqlText: string; values: unknown[] } {
  const values: unknown[] = [];
  // Single place that renders a column reference, so a join qualifier reaches
  // every arm (blind index, jsonb containment, IS NULL, jsonText) alike.
  const ref = (column: string): string =>
    qualifier === undefined ? quoteIdent(column) : `${quoteIdent(qualifier)}.${quoteIdent(column)}`;
  const bind = (value: unknown): string => {
    values.push(value);
    return `$${startIndex + values.length - 1}`;
  };
  const conditions = Object.entries(where).flatMap(([field, value]) => {
    const column = info.columnOf(field);
    return conditionsForValue({ info, column, pgType: info.pgTypeOf(column), ref, bind }, value);
  });
  return { sqlText: conditions.join(" AND "), values };
}
