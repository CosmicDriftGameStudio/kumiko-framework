// delivery:query:log — PagedRows contract, real sort, sort-whitelist
// fallback, and the notificationType/recipientAddress → type/recipient
// field-mapping the query handler now owns (see log.query.ts).

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { encodeCursor } from "@cosmicdrift/kumiko-framework/db";
import { createSystemUser, type TenantId } from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { seedRows } from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import { createConfigFeature } from "../../config/feature.ts";
import { createTenantFeature } from "../../tenant/feature.ts";
import { DeliveryQueries } from "../constants.ts";
import { createDeliveryFeature } from "../feature.ts";
import { deliveryAttemptsTable, notificationPreferencesTable } from "../tables.ts";

type LogRow = {
  readonly id: string;
  readonly tenantId?: string;
  readonly type: string;
  readonly channel: string;
  readonly recipient: string | null;
  readonly status: string;
};

let stack: TestStack;
const subjectCalls: { readonly entityId: string | undefined; readonly tenantId: TenantId }[] = [];
const tenantId = testTenantId(701);
const otherTenantId = testTenantId(702);
const admin = createTestUser({ id: 701, roles: ["TenantAdmin"], tenantId });
const systemAdmin = createTestUser({ id: 709, roles: ["SystemAdmin"], tenantId });

beforeAll(async () => {
  stack = await setupTestStack({
    features: [
      createConfigFeature(),
      createTenantFeature(),
      createDeliveryFeature({
        notificationSubjectFor: (target, args) => {
          subjectCalls.push({ entityId: target.entityId, tenantId: args.tenantId });
          if (target.entityId === "8") throw new Error("the loan list is down");
          return `Kredit Nordstraße ${target.entityId}`;
        },
      }),
    ],
  });
  await unsafePushTables(stack.db, { deliveryAttemptsTable, notificationPreferencesTable });
  await seedRows(stack.db, deliveryAttemptsTable, [
    {
      id: crypto.randomUUID(),
      tenantId,
      notificationType: "logtest:alpha",
      targetScreenId: "loan",
      targetEntityId: "7",
      channel: "email",
      recipientAddress: "alpha@example.com",
      status: "sent",
    },
    {
      id: crypto.randomUUID(),
      tenantId,
      notificationType: "logtest:beta",
      targetScreenId: "loan",
      targetEntityId: "7",
      channel: "push",
      recipientAddress: "beta@example.com",
      status: "failed",
    },
    {
      id: crypto.randomUUID(),
      tenantId,
      notificationType: "logtest:gamma",
      targetScreenId: "loan",
      targetEntityId: "8",
      channel: "inApp",
      recipientAddress: null,
      status: "queued",
    },
    {
      id: crypto.randomUUID(),
      tenantId: otherTenantId,
      notificationType: "logtest:other",
      targetScreenId: "loan",
      targetEntityId: "7",
      channel: "email",
      recipientAddress: "other@example.com",
      status: "sent",
    },
  ]);
});

afterAll(async () => {
  await stack.cleanup();
});

describe("delivery:query:log — PagedRows contract", () => {
  test("a cursor without a sort value is rejected with 400", async () => {
    const err = await stack.http.queryErr(
      DeliveryQueries.log,
      { limit: 2, cursor: encodeCursor("00000000-0000-4000-8000-000000000001") },
      admin,
    );
    expect(err.httpStatus).toBe(400);
  });

  test("a full page carries a nextCursor; the following (partial) page does not", async () => {
    const first = await stack.http.queryOk<{
      rows: readonly LogRow[];
      nextCursor: string | null;
    }>(DeliveryQueries.log, { limit: 2, sort: "type", sortDirection: "asc" }, admin);
    expect(first.rows.map((r) => r.type)).toEqual(["logtest:alpha", "logtest:beta"]);
    expect(first.nextCursor).not.toBeNull();

    const second = await stack.http.queryOk<{
      rows: readonly LogRow[];
      nextCursor: string | null;
    }>(
      DeliveryQueries.log,
      { limit: 2, sort: "type", sortDirection: "asc", cursor: first.nextCursor ?? undefined },
      admin,
    );
    expect(second.rows.map((r) => r.type)).toEqual(["logtest:gamma"]);
    expect(second.nextCursor).toBeNull();
  });

  test.each(["asc", "desc"] as const)(
    "paging by a column with duplicate values (%s) neither skips nor repeats rows at the page boundary",
    async (sortDirection) => {
      type Page = { rows: readonly LogRow[]; nextCursor: string | null };
      const everyRow = await stack.http.queryOk<Page>(
        DeliveryQueries.log,
        { limit: 50, sort: "status", sortDirection },
        systemAdmin,
      );
      // Two rows share status "sent" (one per tenant), so a page of 3 ends inside the tie.
      const seen: string[] = [];
      let cursor: string | undefined;
      do {
        const page: Page = await stack.http.queryOk<Page>(
          DeliveryQueries.log,
          { limit: 3, sort: "status", sortDirection, ...(cursor ? { cursor } : {}) },
          systemAdmin,
        );
        seen.push(...page.rows.map((r) => r.id));
        cursor = page.nextCursor ?? undefined;
      } while (cursor);

      expect(everyRow.rows.length).toBe(4);
      expect(seen).toEqual(everyRow.rows.map((r) => r.id));
    },
  );
});

describe("delivery:query:log — sort", () => {
  test("asc vs desc on the same whitelisted field actually reverses row order", async () => {
    const asc = await stack.http.queryOk<{ rows: readonly LogRow[] }>(
      DeliveryQueries.log,
      { sort: "type", sortDirection: "asc" },
      admin,
    );
    const desc = await stack.http.queryOk<{ rows: readonly LogRow[] }>(
      DeliveryQueries.log,
      { sort: "type", sortDirection: "desc" },
      admin,
    );
    const ascTypes = asc.rows.map((r) => r.type);
    const descTypes = desc.rows.map((r) => r.type);
    expect(ascTypes).toEqual(["logtest:alpha", "logtest:beta", "logtest:gamma"]);
    expect(descTypes).toEqual([...ascTypes].reverse());
  });

  test("a sort field outside the whitelist falls back to the default order, not an ad-hoc SQL column", async () => {
    const withInvalidSort = await stack.http.queryOk<{ rows: readonly LogRow[] }>(
      DeliveryQueries.log,
      { sort: "recipient" },
      admin,
    );
    const withNoSort = await stack.http.queryOk<{ rows: readonly LogRow[] }>(
      DeliveryQueries.log,
      {},
      admin,
    );
    expect(withInvalidSort.rows.map((r) => r.id)).toEqual(withNoSort.rows.map((r) => r.id));
  });

  test("sort=tenantId is whitelisted and reverses for SystemAdmin cross-tenant", async () => {
    const asc = await stack.http.queryOk<{ rows: readonly LogRow[] }>(
      DeliveryQueries.log,
      { sort: "tenantId", sortDirection: "asc" },
      systemAdmin,
    );
    const desc = await stack.http.queryOk<{ rows: readonly LogRow[] }>(
      DeliveryQueries.log,
      { sort: "tenantId", sortDirection: "desc" },
      systemAdmin,
    );
    const ascTenants = [...new Set(asc.rows.map((r) => r.tenantId))];
    const descTenants = [...new Set(desc.rows.map((r) => r.tenantId))];
    expect(new Set(ascTenants)).toEqual(new Set([tenantId, otherTenantId]));
    expect(descTenants).toEqual([...ascTenants].reverse());
  });
});

describe("delivery:query:log — field mapping", () => {
  test("rows carry type/recipient (display names), not the raw notificationType/recipientAddress column names", async () => {
    const result = await stack.http.queryOk<{ rows: readonly Record<string, unknown>[] }>(
      DeliveryQueries.log,
      { sort: "type", sortDirection: "asc" },
      admin,
    );
    const alpha = result.rows.find((r) => r["type"] === "logtest:alpha");
    expect(alpha?.["recipient"]).toBe("alpha@example.com");
    expect(alpha).not.toHaveProperty("notificationType");
    expect(alpha).not.toHaveProperty("recipientAddress");
  });
});

describe("delivery:query:log — error masking", () => {
  const legacyTenantId = testTenantId(703);
  const legacyAdmin = createTestUser({ id: 703, roles: ["TenantAdmin"], tenantId: legacyTenantId });

  test("a stored free-text error is delivered as channel_error; codes pass through", async () => {
    await seedRows(stack.db, deliveryAttemptsTable, [
      {
        id: crypto.randomUUID(),
        tenantId: legacyTenantId,
        notificationType: "logtest:legacy",
        channel: "email",
        status: "failed",
        error: "send: POST https://hooks.example.com/services/SECRET123 failed",
      },
      {
        id: crypto.randomUUID(),
        tenantId: legacyTenantId,
        notificationType: "logtest:coded",
        channel: "slack",
        status: "failed",
        error: "http_500",
      },
    ]);

    const result = await stack.http.queryOk<{ rows: readonly Record<string, unknown>[] }>(
      DeliveryQueries.log,
      { limit: 10 },
      legacyAdmin,
    );

    const byType = new Map(result.rows.map((r) => [r["type"], r["error"]]));
    expect(byType.get("logtest:legacy")).toBe("channel_error");
    expect(byType.get("logtest:coded")).toBe("http_500");
    expect(JSON.stringify(result)).not.toContain("SECRET123");
  });
});

describe("delivery:query:attempts-by-keys", () => {
  const rowsOfCaller = async (caller: typeof systemAdmin): Promise<readonly unknown[]> => {
    // In-process: JWT verification strips the system role, so a job identity cannot come over HTTP.
    const answer = await stack.dispatcher.query(
      DeliveryQueries.attemptsByKeys,
      { keys: ["once:1"] },
      caller,
    );
    return (answer as { rows: { status: string }[] }).rows.map((row) => row.status);
  };

  test("a job reads the attempts of its own tenant, also skipped ones; a SystemAdmin reads all", async () => {
    const attempt = {
      notificationType: "logtest:keyed",
      channel: "inApp",
      idempotencyKey: "once:1",
    };
    await seedRows(stack.db, deliveryAttemptsTable, [
      { ...attempt, id: crypto.randomUUID(), tenantId, status: "skipped" },
      { ...attempt, id: crypto.randomUUID(), tenantId: otherTenantId, status: "sent" },
    ]);
    expect(await rowsOfCaller(createSystemUser(tenantId))).toEqual(["skipped"]);
    expect([...(await rowsOfCaller(systemAdmin))].sort()).toEqual(["sent", "skipped"]);
  });

  test("a TenantAdmin is refused", async () => {
    const error = await stack.http.queryErr(
      DeliveryQueries.attemptsByKeys,
      { keys: ["once:1"] },
      admin,
    );
    expect(error.httpStatus).toBe(403);
  });
});

describe("delivery:query:log — canOpenProof", () => {
  type ProofRow = LogRow & { readonly canOpenProof: boolean };
  const proofFlags = async (user: typeof admin) => {
    const page = await stack.http.queryOk<{ rows: readonly ProofRow[] }>(
      DeliveryQueries.log,
      { limit: 50 },
      user,
    );
    return new Map(page.rows.map((row) => [row.type, row.canOpenProof]));
  };

  test("only an own email can be opened; other channels cannot", async () => {
    const flags = await proofFlags(admin);
    expect(flags.get("logtest:alpha")).toBe(true);
    expect(flags.get("logtest:beta")).toBe(false);
    expect(flags.get("logtest:gamma")).toBe(false);
  });

  test("a SystemAdmin sees the email of another workspace but cannot open its proof", async () => {
    const flags = await proofFlags(systemAdmin);
    expect(flags.get("logtest:alpha")).toBe(true);
    expect(flags.get("logtest:other")).toBe(false);
  });
});

describe("delivery:query:log — what a mail concerns", () => {
  type SubjectRow = LogRow & { readonly notes: readonly unknown[] | null };
  const subjectNotes = async (user: typeof admin) => {
    subjectCalls.length = 0;
    const page = await stack.http.queryOk<{ rows: readonly SubjectRow[] }>(
      DeliveryQueries.log,
      { limit: 50 },
      user,
    );
    return new Map(page.rows.map((row) => [row.type, row.notes]));
  };

  test("the app's name for the record is shown, looked up once per record, and a failing lookup costs only its row", async () => {
    const notes = await subjectNotes(admin);

    const named = {
      key: "delivery.log.subject",
      params: { subject: "Kredit Nordstraße 7" },
      muted: true,
    };
    expect(notes.get("logtest:alpha")).toEqual([named]);
    expect(notes.get("logtest:beta")).toEqual([named]);
    expect(notes.get("logtest:gamma")).toBeNull();
    expect(subjectCalls.map((call) => call.entityId).sort()).toEqual(["7", "8"]);
  });

  test("another administration is never looked up, not even for a SystemAdmin", async () => {
    const notes = await subjectNotes(systemAdmin);

    expect(notes.get("logtest:other")).toBeNull();
    expect(notes.get("logtest:alpha")).not.toBeNull();
    expect(subjectCalls.every((call) => call.tenantId === tenantId)).toBe(true);
  });
});
