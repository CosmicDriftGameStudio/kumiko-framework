// The numbers of a metric: window, buckets, groups, comparison and time zone.

import { beforeAll, describe, expect, test } from "bun:test";
import { seedRow } from "@cosmicdrift/kumiko-testing/helpers";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { createConfigFeature } from "../../config/index.ts";
import { createDeliveryFeature } from "../../delivery/feature.ts";
import { deliveryAttemptsTable } from "../../delivery/tables.ts";
import { createTenantFeature } from "../../tenant/index.ts";
import { deliveriesByChannelMetric, failedDeliveriesMetric } from "../default-metrics.ts";
import type { MetricResult } from "../types.ts";
import { METRICS_FEATURE, metricQueryName } from "../web/constants.ts";
import {
  ALL_TEST_METRICS,
  amountMetric,
  averageMetric,
  byStatusMetric,
  byStatusOverTimeMetric,
  byUserMetric,
  countMetric,
  maximumMetric,
  metricsSuite,
  snapshotMetric,
  stackedMetric,
  TENANT_A,
  TENANT_B,
  TENANT_C,
  TENANT_D,
  userIn,
  usersMetric,
  usersWithoutComparisonMetric,
} from "./metrics-fixtures.ts";

const { stack, read, readAll, statusOf } = metricsSuite(
  [...ALL_TEST_METRICS, failedDeliveriesMetric, deliveriesByChannelMetric],
  [createConfigFeature(), createTenantFeature(), createDeliveryFeature()],
);

const adminA = userIn(TENANT_A);
const week = { range: "7d" };
const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const zeros = (length: number): number[] => Array(length).fill(0);

const epochMs = (iso: string) => Temporal.Instant.from(iso).epochMilliseconds;
/** The points of consecutive buckets. */
const series = (startIso: string, stepMs: number, values: readonly (number | null)[]) =>
  values.map((value, index) => ({ atMs: epochMs(startIso) + index * stepMs, value }));
/** One value per day from 4 to 10 March. */
const daily = (...values: readonly (number | null)[]) =>
  series("2026-03-04T00:00:00Z", DAY_MS, values);
const segmentsOf = (row: MetricResult["rows"][number] | undefined) =>
  row?.segments?.map(({ key, label, value }) => [key, label, value]).sort();

test("query names are feature:query:id", () => {
  expect(metricQueryName("tenant", countMetric.id)).toBe(`${METRICS_FEATURE}:query:events-count`);
});

describe("window and buckets", () => {
  test("24h: hourly points with zero gaps, delta against the previous 24h", async () => {
    const start = "2026-03-09T13:00:00Z";
    expect(await read(adminA, countMetric, { range: "24h" })).toMatchObject({
      value: 4,
      previousValue: 1,
      delta: "300 %",
      deltaDirection: "up",
      windowStartMs: epochMs(start),
      points: series(start, HOUR_MS, [...zeros(7), 1, ...zeros(13), 2, 1, 0]),
    });
  });

  test("7d: day buckets", async () => {
    expect(await read(adminA, countMetric, week)).toMatchObject({
      value: 5,
      previousValue: 1,
      points: daily(0, 0, 0, 0, 0, 2, 3),
    });
  });

  test("timeZone moves the day boundary", async () => {
    const adminC = userIn(TENANT_C);
    const utc = await read(adminC, countMetric, week);
    expect(utc.points).toEqual(daily(0, 0, 0, 0, 0, 1, 1));
    const berlin = await read(adminC, countMetric, { ...week, timeZone: "Europe/Berlin" });
    expect(berlin.points).toEqual(series("2026-03-03T23:00:00Z", DAY_MS, [...zeros(6), 2]));
  });

  test("a metric without timeField is a snapshot without window or delta", async () => {
    expect(await read(adminA, snapshotMetric)).toMatchObject({
      value: 4,
      windowStartMs: null,
      previousValue: null,
      delta: null,
      points: [],
    });
  });

  test.each([
    { timeZone: "Mars/Olympus" },
    { timeZone: "+01:00" },
    { timeZone: "-05:30" },
    { range: "1y" },
  ])("%p is rejected", async (payload) => {
    expect(await statusOf(adminA, countMetric, payload)).toBe(400);
  });
});

describe("measures", () => {
  test("countDistinct counts users, not events, per day", async () => {
    expect(await read(adminA, usersMetric)).toMatchObject({
      value: 3,
      previousValue: 1,
      points: daily(0, 0, 0, 0, 0, 2, 2),
    });
  });

  test("comparePrevious: false skips the previous period and its delta", async () => {
    const result = await read(adminA, usersWithoutComparisonMetric);
    expect(result).toMatchObject({ value: 3, previousValue: null, delta: null });
  });

  test("sum adds the amount column", async () => {
    const result = await read(adminA, amountMetric, week);
    expect(result).toMatchObject({ value: 150, previousValue: 5 });
  });

  test.each([
    ["avg", averageMetric, { value: 30, points: daily(null, null, null, null, null, 45, 20) }],
    ["max", maximumMetric, { value: 50, points: daily(null, null, null, null, null, 50, 30) }],
  ])("%s per day leaves empty buckets null instead of zero", async (_fn, metric, expected) => {
    expect(await read(adminA, metric)).toMatchObject(expected);
  });
});

describe("groups", () => {
  test("groupBy yields ranked rows with fractions and i18n-key labels", async () => {
    const { rows } = await read(adminA, byStatusMetric, week);
    expect(rows.map((row) => [row.key, row.value, row.label])).toEqual([
      ["ok", 3, "metrics:jobStatus.completed"],
      ["failed", 2, "failed"],
    ]);
    expect(rows[0]?.fraction).toBeCloseTo(0.6);
    expect(rows[1]?.fraction).toBeCloseTo(0.4);
  });

  test("groupBy with bucket yields one gap-filled series per group", async () => {
    const result = await read(adminA, byStatusOverTimeMetric, week);
    expect(result.points).toEqual([]);
    const failed = result.series.find(({ key }) => key === "failed");
    expect(failed?.points).toEqual(daily(0, 0, 0, 0, 0, 1, 1));
  });

  test("stackBy attaches status segments to every group row", async () => {
    const { rows } = await read(adminA, stackedMetric, week);
    const u2 = rows.find(({ key }) => key === "u2");
    expect(u2?.value).toBe(2);
    expect(segmentsOf(u2)).toEqual([
      ["failed", "failed", 1],
      ["ok", "ok", 1],
    ]);
  });

  test("group rows are capped", async () => {
    const result = await read(userIn(TENANT_D), byUserMetric, week);
    expect(result.value).toBe(55);
    expect(result.rows).toHaveLength(50);
  });
});

describe("default delivery metrics over the real table", () => {
  beforeAll(async () => {
    const attempts = [
      [TENANT_A, "email", "sent", "2026-03-10T10:10:00Z"],
      [TENANT_A, "email", "failed", "2026-03-10T10:20:00Z"],
      [TENANT_A, "in-app", "sent", "2026-03-10T09:00:00Z"],
      [TENANT_A, "email", "failed", "2026-03-01T09:00:00Z"],
      [TENANT_B, "email", "failed", "2026-03-10T10:30:00Z"],
      [TENANT_B, "email", "failed", "2026-03-10T11:30:00Z"],
    ] as const;
    for (const [tenantId, channel, status, createdAt] of attempts) {
      await seedRow(stack.db, deliveryAttemptsTable, {
        id: crypto.randomUUID(),
        tenantId,
        notificationType: "metrics:test",
        channel,
        status,
        createdAt: Temporal.Instant.from(createdAt),
      });
    }
  });

  test("failed-deliveries counts the last 24h, of the caller or of all tenants", async () => {
    const own = await read(adminA, failedDeliveriesMetric);
    expect(own.value).toBe(1);
    expect(own.points).toHaveLength(24);
    expect((await readAll(failedDeliveriesMetric)).value).toBe(3);
  });

  test("deliveries-by-channel ranks channels and stacks statuses with translated labels", async () => {
    const { rows } = await read(adminA, deliveriesByChannelMetric, week);
    expect(rows.map((row) => [row.key, row.value])).toEqual([
      ["email", 2],
      ["in-app", 1],
    ]);
    expect(segmentsOf(rows[0])).toEqual([
      ["failed", "metrics:deliveryStatus.failed", 1],
      ["sent", "metrics:deliveryStatus.sent", 1],
    ]);
  });
});
