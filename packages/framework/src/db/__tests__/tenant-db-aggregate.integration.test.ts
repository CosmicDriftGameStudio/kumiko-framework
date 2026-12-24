// TenantDb.aggregate against Postgres: measures, groups and time buckets over the own rows only.

import { beforeEach, describe, expect, test } from "bun:test";
import { seedRows } from "@cosmicdrift/kumiko-testing/helpers";
import type { AggregateSpec } from "@cosmicdrift/kumiko-types/aggregate-types";
import { TestUsers } from "../../seeding/seed-users.ts";
import { createTenantDb } from "../tenant-db.ts";
import { dbStage, labelTable, TENANT_LAYERS, tenantDbOf } from "./db-stage.ts";

const { admin, otherTenant } = TestUsers;
const items = labelTable("store_aggregate_items_it", {
  columns: [
    { name: "status", pgType: "text", notNull: true },
    { name: "user_ref", pgType: "text", notNull: true },
    { name: "amount", pgType: "integer", notNull: true },
    { name: "created_at", pgType: "timestamptz", notNull: true },
  ],
});

const at = (time: string) => Temporal.Instant.from(`2026-03-10T${time}:00Z`);
const hourOf = (time: string) => at(time).epochMilliseconds;
const row = (tenantId: string, status: string, userRef: string, amount: number, time: string) => ({
  tenantId,
  status,
  userRef,
  amount,
  createdAt: at(time),
});
const total = (value: number | null) => [{ keys: [], value }];

const count = { fn: "count" } as const;
const sum = { fn: "sum", field: "amount" } as const;
const avg = { fn: "avg", field: "amount" } as const;
const min = { fn: "min", field: "amount" } as const;
const max = { fn: "max", field: "amount" } as const;
const percentile = (fraction: number) => ({ fn: "percentile", field: "amount", fraction }) as const;
const median = percentile(0.5);
const byStatus: AggregateSpec["groupBy"] = [{ field: "status" }];
const by = (bucket: "hour" | "day", timeZone: string): AggregateSpec["groupBy"] => [
  { field: "createdAt", bucket, timeZone },
];

describe.each(TENANT_LAYERS)("$layer", ({ applicationRole }) => {
  const stage = dbStage({ applicationRole, tables: [items] });
  const ownDb = () => tenantDbOf(stage.db, admin);
  beforeEach(() =>
    seedRows(stage.db, items, [
      row(admin.tenantId, "ok", "u1", 10, "10:15"),
      row(admin.tenantId, "ok", "u1", 20, "10:45"),
      row(admin.tenantId, "failed", "u2", 30, "11:05"),
      row(admin.tenantId, "ok", "u2", 40, "22:30"),
      row(admin.tenantId, "failed", "u3", 50, "23:30"),
      row(otherTenant.tenantId, "ok", "u9", 1000, "10:15"),
    ]),
  );

  test.each([
    [count, 5],
    [{ fn: "countDistinct", field: "userRef" } as const, 3],
    [sum, 150],
    [avg, 30],
    [min, 10],
    [max, 50],
    [median, 30],
    [percentile(0.95), expect.closeTo(48, 9)],
  ])("%o over the own rows is %p", async (measure, value) => {
    expect(await ownDb().aggregate(items, { measure })).toEqual(total(value));
  });

  test.each([
    [sum, 0],
    [avg, null],
    [min, null],
    [max, null],
    [median, null],
  ])("%o over no row is %p", async (measure, value) => {
    const none = { status: "nonexistent" };
    expect(await ownDb().aggregate(items, { measure }, none)).toEqual(total(value));
  });

  test.each([
    [percentile(1.5), "aggregateWhere: percentile fraction must be between 0 and 1, got 1.5"],
    [percentile(Number.NaN), "aggregateWhere: percentile fraction must be between 0 and 1"],
    [
      { fn: "max", field: "status" } as const,
      'aggregateWhere: max needs a numeric column, "status" is text',
    ],
  ])("%o is refused", async (measure, message) => {
    await expect(ownDb().aggregate(items, { measure })).rejects.toThrow(message);
  });

  test("groups by a field, ordered by value and limited on demand", async () => {
    const failed = { keys: ["failed"], value: 40 };
    expect(await ownDb().aggregate(items, { measure: median, groupBy: byStatus })).toEqual([
      failed,
      { keys: ["ok"], value: 20 },
    ]);
    const largestFirst = { measure: count, groupBy: byStatus, orderByValue: "desc" } as const;
    const ok = { keys: ["ok"], value: 3 };
    expect(await ownDb().aggregate(items, largestFirst)).toEqual([ok, { ...failed, value: 2 }]);
    expect(await ownDb().aggregate(items, { ...largestFirst, limit: 1 })).toEqual([ok]);
  });

  test("buckets by hour, also together with a condition", async () => {
    const hourly = { measure: count, groupBy: by("hour", "UTC") };
    const eleven = { keys: [hourOf("11:00")], value: 1 };
    const lastHour = { keys: [hourOf("23:00")], value: 1 };

    expect(await ownDb().aggregate(items, hourly)).toEqual([
      { keys: [hourOf("10:00")], value: 2 },
      eleven,
      { keys: [hourOf("22:00")], value: 1 },
      lastHour,
    ]);
    const failedSinceEleven = { status: "failed", createdAt: { gte: at("11:00") } };
    expect(await ownDb().aggregate(items, hourly, failedSinceEleven)).toEqual([eleven, lastHour]);
  });

  test("buckets by the day of the time zone", async () => {
    const daily = (timeZone: string) =>
      ownDb().aggregate(items, { measure: count, groupBy: by("day", timeZone) });

    expect(await daily("UTC")).toEqual([{ keys: [hourOf("00:00")], value: 5 }]);
    expect(await daily("Europe/Berlin")).toEqual([
      { keys: [Temporal.Instant.from("2026-03-09T23:00:00Z").epochMilliseconds], value: 4 },
      { keys: [hourOf("23:00")], value: 1 },
    ]);
  });

  test("another tenant counts and sums its own rows only, whatever it asks for", async () => {
    const foreignDb = tenantDbOf(stage.db, otherTenant);
    const { tenantId } = admin;

    expect(await foreignDb.aggregate(items, { measure: count })).toEqual(total(1));
    expect(await foreignDb.aggregate(items, { measure: sum }, { tenantId })).toEqual(total(1000));
  });

  test("system mode counts every tenant's rows", async () => {
    const systemDb = createTenantDb({
      db: stage.db,
      tenantId: admin.tenantId,
      mode: "system",
      reason: "test aggregates across tenants in system mode",
    });
    expect(await systemDb.aggregate(items, { measure: count })).toEqual(total(6));
  });
});
