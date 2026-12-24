import { describe, expect, test } from "bun:test";
import { createEntity, createNumberField, createTextField } from "../../engine/factories.ts";
import { UnprocessableError } from "../../errors/index.ts";
import {
  type DecodedKeysetCursor,
  decodeCursor,
  decodeKeysetCursor,
  encodeCursor,
  encodeKeysetCursor,
} from "../cursor.ts";
import { buildDistinctOnClause } from "../distinct-on.ts";
import { isListFilterAllowed, isListSortAllowed } from "../entity-field-encryption.ts";
import { buildFilterWhere } from "../event-store-executor-context.ts";
import { resolveListPagination } from "../event-store-executor-read-paging.ts";
import { selectMany } from "../query.ts";
import { buildEntityTable } from "../table-builder.ts";
import { extractTableInfo } from "../table-info.ts";
import { encryptedText, plainText, requiredText, unusedRunner } from "./unit-stage.ts";

type FilterOp = Parameters<typeof buildFilterWhere>[1];

describe("cursor", () => {
  const id = "0194a1b2-c3d4-7890-abcd-ef1234567890";

  test("round-trips string and numeric ids", () => {
    expect(decodeCursor(encodeCursor(id))).toBe(id);
    expect(decodeCursor(encodeCursor(42))).toBe("42");
  });

  test("decodeCursor throws on an empty payload", () => {
    expect(() => decodeCursor(encodeCursor(""))).toThrow(/Invalid cursor/);
  });

  test.each<[string, string, DecodedKeysetCursor]>([
    ["a sort value", encodeKeysetCursor("2026-03-01", id), { id, sortValue: "2026-03-01" }],
    ["a null sort value as null", encodeKeysetCursor(null, id), { id, sortValue: null }],
    ["a legacy id-only cursor", encodeCursor("abc-123"), { id: "abc-123", sortValue: undefined }],
    [
      "a JSON payload that is no keyset cursor as a legacy id",
      encodeCursor('{"nope":1}'),
      { id: '{"nope":1}', sortValue: undefined },
    ],
  ])("decodeKeysetCursor reads %s", (_name, cursor, decoded) => {
    expect(decodeKeysetCursor(cursor)).toStrictEqual(decoded);
  });
});

describe("resolveListPagination", () => {
  test.each([
    ["defaults to limit 50, offset 0", {}, { limit: 50, offset: 0 }],
    ["clamps the limit to MAX_LIST_LIMIT", { limit: 10_000 }, { limit: 200, offset: 0 }],
    ["passes valid values through", { limit: 25, offset: 100 }, { limit: 25, offset: 100 }],
  ])("%s", (_name, requested, resolved) => {
    expect(resolveListPagination(requested)).toEqual(resolved);
  });

  test.each([
    ["a non-integer limit", { limit: "50; DROP TABLE x; --" }],
    ["a negative offset", { offset: -1 }],
    ["a fractional offset", { offset: 1.5 }],
  ])("rejects %s", (_name, requested) => {
    expect(() => resolveListPagination(requested)).toThrow(UnprocessableError);
  });
});

describe("filter and sort permission per field", () => {
  const entity = createEntity({
    name: "entity",
    table: "read_list_filter_allowed",
    fields: {
      title: plainText,
      note: encryptedText,
      apiKey: createTextField({ personal: "tenant", find: "secret" }),
      email: createTextField({ personal: "tenant", find: "exact" }),
      nickname: createTextField({ personal: "tenant", find: "none" }),
    },
  });

  test.each<[string, string, FilterOp, unknown, boolean]>([
    ["a plain field accepts gt", "title", "gt", "a", true],
    ["a plain field accepts in", "title", "in", ["a"], true],
    ["a secret field accepts no op", "apiKey", "eq", "a", false],
    ["an encrypted field accepts no op", "note", "eq", "a", false],
    ["a non-findable personal field accepts no op", "nickname", "eq", "a", false],
    ["a blind-indexed field accepts eq with a string", "email", "eq", "a@example.com", true],
    ["a blind-indexed field rejects eq with a number", "email", "eq", 1, false],
    ["a blind-indexed field rejects ne", "email", "ne", "a", false],
    ["a blind-indexed field rejects in", "email", "in", ["a"], false],
    ["a blind-indexed field rejects gte", "email", "gte", "a", false],
    ["an unknown field is left to the caller", "ghost", "eq", "a", true],
  ])("isListFilterAllowed: %s", (_name, field, op, value, allowed) => {
    expect(isListFilterAllowed(entity, field, { op, value })).toBe(allowed);
  });

  test.each([
    ["title", true],
    ["apiKey", false],
    ["note", false],
    ["email", false],
    ["nickname", false],
  ])("isListSortAllowed: %s → %p", (field, allowed) => {
    expect(isListSortAllowed(entity, field)).toBe(allowed);
  });
});

describe("buildFilterWhere", () => {
  test.each<[FilterOp, unknown, ReturnType<typeof buildFilterWhere>]>([
    ["eq", "active", { status: "active" }],
    ["ne", "active", { status: { ne: "active" } }],
    // null becomes IS NULL and IS NOT NULL downstream.
    ["eq", null, { status: null }],
    ["ne", null, { status: { ne: null } }],
    ["lt", 100, { status: { lt: 100 } }],
    ["gt", 100, { status: { gt: 100 } }],
    ["lte", 100, { status: { lte: 100 } }],
    ["gte", 100, { status: { gte: 100 } }],
    ["in", ["active", "pending"], { status: ["active", "pending"] }],
    // null instead of a clause short-circuits to "no match".
    ["in", [], null],
    ["in", "not-an-array", null],
  ])("%s %p → %p", (op, value, where) => {
    expect(buildFilterWhere("status", op, value)).toStrictEqual(where);
  });
});

describe("distinctOn", () => {
  const table = buildEntityTable(
    createEntity({
      name: "distinct-on-unit",
      table: "read_distinct_on_units",
      fields: {
        key: requiredText,
        accountKey: plainText,
        revision: createNumberField({ required: true }),
      },
    }),
  );
  const info = extractTableInfo(table);
  const byRevision = { col: "revision", direction: "desc" } as const;

  test("returns undefined without distinctOn", () => {
    expect(buildDistinctOnClause(info, undefined, [{ col: "revision" }])).toBeUndefined();
  });

  test("defaults ORDER BY to the distinctOn columns ascending", () => {
    const clause = buildDistinctOnClause(info, ["key"], undefined);
    expect(clause?.columns).toEqual(["key"]);
    expect(clause?.orderBy).toEqual([{ col: "key" }]);
  });

  test.each([
    ["starts with the distinctOn field", "key", "key"],
    ["spells the same column in snake_case", "accountKey", "account_key"],
  ])("keeps a caller orderBy that %s", (_name, field, column) => {
    const orderBy = [{ col: column }, byRevision];
    expect(buildDistinctOnClause(info, [field], orderBy)?.orderBy).toEqual(orderBy);
  });

  test("throws on an unknown column", () => {
    expect(() => buildDistinctOnClause(info, ["nope"], undefined)).toThrow(
      /distinctOn entry "nope" is not a column/,
    );
  });

  test("throws when orderBy does not start with the distinctOn fields", () => {
    expect(() => buildDistinctOnClause(info, ["key"], [{ col: "revision" }])).toThrow(
      /orderBy must start with the distinctOn fields \[key\]/,
    );
    expect(() => buildDistinctOnClause(info, ["key"], [])).toThrow(/orderBy must start/);
  });

  test("selectMany rejects before touching the database", async () => {
    await expect(
      selectMany(unusedRunner, table, {}, { distinctOn: ["key"], orderBy: { col: "revision" } }),
    ).rejects.toThrow(/orderBy must start/);
  });
});
