// The delivery log of the combined email: when a waiting notification goes out (in the zone of
// its own administration) and how many notifications a sent combined email holds.

import { afterAll, beforeAll, describe, expect, setSystemTime, test } from "bun:test";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { seedRow, seedRows } from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import { createConfigFeature } from "../../config/feature.ts";
import { createConfigResolver } from "../../config/resolver.ts";
import { configValuesTable } from "../../config/table.ts";
import { createTenantFeature } from "../../tenant/feature.ts";
import { COLLECTED_MAIL_NOTIFICATION, DeliveryQueries } from "../constants.ts";
import { createDeliveryFeature } from "../feature.ts";
import { deliveryAttemptsTable, notificationPreferencesTable } from "../tables.ts";

type LogRow = {
  readonly id: string;
  readonly tenantId: string;
  readonly type: string;
  readonly collectedNextAt: string | null;
  readonly collectedTimeZone: string | null;
  readonly collectedCount: number | null;
  readonly collectedIntoAttemptId: string | null;
};

const berlin = testTenantId(961);
const tokyo = testTenantId(962);
const systemAdmin = createTestUser({ id: 969, roles: ["SystemAdmin"], tenantId: berlin });
const berlinAdmin = createTestUser({ id: 968, roles: ["TenantAdmin"], tenantId: berlin });
let stack: TestStack;

function attempt(tenantId: string, fields: Record<string, unknown>): Record<string, unknown> {
  return {
    id: crypto.randomUUID(),
    tenantId,
    notificationType: "logtest:deadline",
    channel: "email",
    recipientAddress: "a@example.com",
    status: "queued",
    ...fields,
  };
}

beforeAll(async () => {
  const resolver = createConfigResolver();
  stack = await setupTestStack({
    features: [createConfigFeature(), createTenantFeature(), createDeliveryFeature()],
    extraContext: () => ({ configResolver: resolver }),
  });
  await unsafePushTables(stack.db, {
    deliveryAttemptsTable,
    notificationPreferencesTable,
    configValuesTable,
  });
  await seedRow(
    stack.db,
    configValuesTable,
    {
      id: crypto.randomUUID(),
      tenantId: tokyo,
      key: "tenant:config:timezone",
      value: JSON.stringify("Asia/Tokyo"),
      userId: null,
    },
    { projectionOnly: "test gives the tenant a time zone" },
  );
});

afterAll(async () => {
  setSystemTime();
  await stack.cleanup();
});

describe("waiting rows say when the combined email goes out", () => {
  test("each row carries the next time in the zone of its own administration; held and sent rows carry none", async () => {
    // 2026-06-10 04:00 UTC = 06:00 Berlin (next 9:00) and 13:00 Tokyo (next 15:00).
    setSystemTime(new Date("2026-06-10T04:00:00Z"));
    const berlinWaiting = attempt(berlin, { error: "collected" });
    const tokyoWaiting = attempt(tokyo, { error: "collected" });
    const held = attempt(berlin, { error: "held" });
    const sent = attempt(berlin, { status: "sent", error: null });
    await seedRows(stack.db, deliveryAttemptsTable, [berlinWaiting, tokyoWaiting, held, sent]);

    const { rows } = await stack.http.queryOk<{ rows: readonly LogRow[] }>(
      DeliveryQueries.log,
      { limit: 50 },
      systemAdmin,
    );
    const byId = new Map(rows.map((row) => [row.id, row]));
    const berlinRow = byId.get(String(berlinWaiting["id"]));
    const tokyoRow = byId.get(String(tokyoWaiting["id"]));
    expect(berlinRow?.collectedTimeZone).toBe("Europe/Berlin");
    expect(berlinRow?.collectedNextAt).toBe("2026-06-10T07:00:00Z");
    expect(tokyoRow?.collectedTimeZone).toBe("Asia/Tokyo");
    expect(tokyoRow?.collectedNextAt).toBe("2026-06-10T06:00:00Z");
    for (const row of [held, sent]) {
      expect(byId.get(String(row["id"]))?.collectedNextAt).toBeNull();
    }
  });
});

describe("a sent combined email says how many notifications it holds", () => {
  test("counts its own items, not those of another administration, and not for other rows", async () => {
    const mailId = crypto.randomUUID();
    const otherMailId = crypto.randomUUID();
    await seedRows(stack.db, deliveryAttemptsTable, [
      attempt(berlin, {
        id: mailId,
        notificationType: COLLECTED_MAIL_NOTIFICATION,
        status: "sent",
        error: null,
      }),
      attempt(berlin, {
        status: "skipped",
        error: "collected_into",
        collectedIntoAttemptId: mailId,
      }),
      attempt(berlin, {
        status: "skipped",
        error: "collected_into",
        collectedIntoAttemptId: mailId,
      }),
      attempt(berlin, {
        status: "skipped",
        error: "collected_into",
        collectedIntoAttemptId: mailId,
      }),
      // Same mail id seen from another administration must not be counted.
      attempt(tokyo, {
        status: "skipped",
        error: "collected_into",
        collectedIntoAttemptId: mailId,
      }),
      attempt(tokyo, {
        id: otherMailId,
        notificationType: COLLECTED_MAIL_NOTIFICATION,
        status: "sent",
        error: null,
      }),
      attempt(tokyo, {
        status: "skipped",
        error: "collected_into",
        collectedIntoAttemptId: otherMailId,
      }),
    ]);

    const { rows } = await stack.http.queryOk<{ rows: readonly LogRow[] }>(
      DeliveryQueries.log,
      { limit: 100 },
      systemAdmin,
    );
    const byId = new Map(rows.map((row) => [row.id, row]));
    expect(byId.get(mailId)?.collectedCount).toBe(3);
    expect(byId.get(otherMailId)?.collectedCount).toBe(1);
    expect(rows.find((row) => row.type !== COLLECTED_MAIL_NOTIFICATION)?.collectedCount).toBeNull();
    // A notification sent inside a mail names that mail's time in its administration's zone.
    const zonesOfItems = rows
      .filter((row) => row.collectedIntoAttemptId !== null)
      .map((row) => `${row.tenantId === tokyo ? "tokyo" : "berlin"}:${row.collectedTimeZone}`);
    expect(new Set(zonesOfItems)).toEqual(new Set(["berlin:Europe/Berlin", "tokyo:Asia/Tokyo"]));

    const own = await stack.http.queryOk<{ rows: readonly LogRow[] }>(
      DeliveryQueries.log,
      { limit: 100 },
      berlinAdmin,
    );
    expect(own.rows.find((row) => row.id === mailId)?.collectedCount).toBe(3);
    expect(own.rows.some((row) => row.tenantId === tokyo)).toBe(false);
  });
});
