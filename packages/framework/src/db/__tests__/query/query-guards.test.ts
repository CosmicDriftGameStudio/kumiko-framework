import { describe, expect, test } from "bun:test";
import { testTenantId } from "../../../seeding/seed-users.ts";
import {
  aggregateWhere,
  asRawClient,
  countWhere,
  deleteManyBatched,
  incrementCounter,
  runnerCanBeginTransaction,
  selectMany,
  transaction,
} from "../../query.ts";
import { createTenantDb } from "../../tenant-db.ts";
import { recordingRunner, tableMeta, tenantColumn, unusedRunner } from "../unit-stage.ts";

const items = tableMeta("read_items", [
  tenantColumn,
  { name: "count", pgType: "integer", notNull: true },
  { name: "status", pgType: "text", notNull: true },
  { name: "created_at", pgType: "timestamptz", notNull: true },
]);
const tenantId = testTenantId(1);
const count = { fn: "count" } as const;

// unusedRunner throws its own message, so each expected one proves the guard came before the SQL.
describe("query guards reject before any SQL", () => {
  test.each([
    ["non-integer", 1.5],
    ["negative", -1],
  ])("selectMany and aggregateWhere reject a %s limit", async (_name, limit) => {
    await expect(selectMany(unusedRunner, items, undefined, { limit })).rejects.toThrow(
      "limit must be a non-negative integer",
    );
    await expect(aggregateWhere(unusedRunner, items, { measure: count, limit })).rejects.toThrow(
      "limit must be a non-negative integer",
    );
  });

  test("deleteManyBatched requires a non-empty where", async () => {
    await expect(deleteManyBatched(unusedRunner, items, {}, { limit: 10 })).rejects.toThrow(
      "where clause required",
    );
  });

  test("aggregateWhere rejects an unknown measure field", async () => {
    await expect(
      aggregateWhere(unusedRunner, items, { measure: { fn: "sum", field: "nope" } }),
    ).rejects.toThrow('measure field "nope" is not a column');
  });

  test("aggregateWhere rejects an unknown groupBy field instead of guessing a column", async () => {
    await expect(
      aggregateWhere(unusedRunner, items, { measure: count, groupBy: [{ field: "stat" }] }),
    ).rejects.toThrow('groupBy field "stat" is not a column');
  });

  test("aggregateWhere rejects a bucket on a non-timestamptz column", async () => {
    await expect(
      aggregateWhere(unusedRunner, items, {
        measure: count,
        groupBy: [{ field: "status", bucket: "day", timeZone: "UTC" }],
      }),
    ).rejects.toThrow("requires a timestamptz column");
  });

  test("aggregateWhere rejects a bucket unit outside the closed union", async () => {
    await expect(
      aggregateWhere(unusedRunner, items, {
        measure: count,
        groupBy: [
          // @ts-expect-error runtime guard for untyped callers
          { field: "createdAt", bucket: "day'; DROP TABLE x; --", timeZone: "UTC" },
        ],
      }),
    ).rejects.toThrow("unknown bucket");
  });
});

describe("a TenantDb has no unfiltered way through the query functions", () => {
  const tenantDb = createTenantDb({ db: unusedRunner, tenantId });

  test("incrementCounter refuses it, the tenant filter would be bypassed", async () => {
    await expect(incrementCounter(tenantDb, items, { tenantId }, { count: 1 })).rejects.toThrow(
      "does not apply the tenant filter",
    );
  });

  test("asRawClient throws and points callers at ctx.db.unsafeRaw", () => {
    expect(() => asRawClient(tenantDb)).toThrow("unsafeRaw");
  });

  test("countWhere throws before issuing any SQL", async () => {
    await expect(countWhere(tenantDb, items, {})).rejects.toThrow("unsafeRaw");
  });

  test("transaction throws before issuing any SQL", async () => {
    await expect(transaction(tenantDb, async () => "unreached")).rejects.toThrow("unsafeRaw");
  });

  test("selectMany delegates to it and issues tenant-filtered SQL", async () => {
    const { db, statements } = recordingRunner();
    await selectMany(createTenantDb({ db, tenantId }), items, {});
    expect(statements).toHaveLength(1);
    expect(statements[0]?.sql).toMatch(/tenant_id/i);
    expect(statements[0]?.params).toContain(tenantId);
  });
});

describe("runnerCanBeginTransaction", () => {
  const unsafe = async () => [];
  const begin = async () => undefined;
  const savepoint = async () => undefined;

  test("a pool can, a transaction handle with or without its own begin cannot", () => {
    expect(runnerCanBeginTransaction({ unsafe, begin })).toBe(true);
    expect(runnerCanBeginTransaction({ unsafe, begin, savepoint })).toBe(false);
    expect(runnerCanBeginTransaction({ unsafe, savepoint })).toBe(false);
  });
});
