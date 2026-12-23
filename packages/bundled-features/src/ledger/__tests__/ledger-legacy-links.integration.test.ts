// Transactions written before the system links moved into their own columns
// (eventVersion 1: Storno = reference holds the reversed id, schedule period =
// reference "schedule:<id>:<period>") must read as linked after a rebuild.

import { beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { createRegistry } from "@cosmicdrift/kumiko-framework/engine";
import { append, eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import {
  createProjectionStateTable,
  rebuildProjection,
} from "@cosmicdrift/kumiko-framework/pipeline";
import { createTestUser } from "@cosmicdrift/kumiko-framework/seeding";
import { generateId } from "@cosmicdrift/kumiko-framework/utils";
import { resetTestTables, setupTestStackForSuite } from "@cosmicdrift/kumiko-testing/helpers";
import { createLedgerFeature } from "../feature.ts";
import { LedgerHandlers, LedgerQueries } from "../web/constants.ts";

const ledgerFeature = createLedgerFeature();
const TRANSACTION_PROJECTION = "ledger:projection:transaction-entity";

const stack = setupTestStackForSuite(() => ({ features: [ledgerFeature] }));

beforeAll(async () => {
  await createProjectionStateTable(stack.db);
});

beforeEach(async () => {
  await resetTestTables(stack.db, [
    eventsTable,
    "read_ledger_accounts",
    "read_ledger_transactions",
    "read_ledger_schedules",
  ]);
});

const admin = createTestUser({ roles: ["TenantAdmin"] });

// Payload as the v1 entity wrote it: flat row, no system-link columns.
async function appendLegacyTransaction(row: {
  readonly id: string;
  readonly reference: string | null;
  readonly lines: readonly { accountId: string; amount: number }[];
  readonly description: string;
}): Promise<void> {
  await append(stack.db, {
    aggregateId: row.id,
    aggregateType: "transaction",
    tenantId: admin.tenantId,
    expectedVersion: 0,
    type: "transaction.created",
    eventVersion: 1,
    payload: {
      date: "2026-01-15",
      description: row.description,
      reference: row.reference,
      status: "posted",
      lines: row.lines,
    },
    metadata: { userId: admin.id, requestId: `legacy:${row.id}` },
  });
}

async function rebuildTransactions(): Promise<void> {
  await rebuildProjection(TRANSACTION_PROJECTION, {
    db: stack.db,
    registry: createRegistry([ledgerFeature]),
  });
}

async function listTransactions(): Promise<Array<Record<string, unknown>>> {
  const res = await stack.http.queryOk<{ rows: Array<Record<string, unknown>> }>(
    LedgerQueries.transactionList,
    {},
    admin,
  );
  return res.rows;
}

async function createAccount(name: string, type: "asset" | "income"): Promise<string> {
  const acc = await stack.http.writeOk<{ id: string }>(
    LedgerHandlers.createAccount,
    { name, type },
    admin,
  );
  return acc.id;
}

// Rent is booked bank against income; `reversed` is what a Storno of it books.
async function setupRentAccounts() {
  const bank = await createAccount("Bank", "asset");
  const rent = await createAccount("Mieterträge", "income");
  const lines = [
    { accountId: bank, amount: 1000 },
    { accountId: rent, amount: -1000 },
  ];
  const reversed = lines.map((l) => ({ ...l, amount: -l.amount }));
  return { bank, rent, lines, reversed };
}

async function createRentSchedule(debitAccountId: string, creditAccountId: string) {
  return stack.http.writeOk<{ id: string }>(
    LedgerHandlers.createSchedule,
    {
      description: "Miete",
      startDate: "2026-01-01",
      interval: "monthly",
      amount: 1000,
      debitAccountId,
      creditAccountId,
    },
    admin,
  );
}

async function confirmPeriod(scheduleId: string) {
  return stack.http.writeOk<{ id: string; alreadyBooked: boolean }>(
    LedgerHandlers.confirmSchedulePeriod,
    { scheduleId, period: "2026-01" },
    admin,
  );
}

describe("ledger legacy events (eventVersion 1) after a rebuild", () => {
  test("an old Storno links to its original and the original cannot be reversed again", async () => {
    const { lines, reversed } = await setupRentAccounts();
    const originalId = generateId();
    const stornoId = generateId();
    await appendLegacyTransaction({ id: originalId, reference: null, lines, description: "Miete" });
    await appendLegacyTransaction({
      id: stornoId,
      reference: originalId,
      lines: reversed,
      description: "Storno: Miete",
    });

    await rebuildTransactions();

    const rows = await listTransactions();
    expect(rows.find((r) => r["id"] === stornoId)?.["reversesTransactionId"]).toBe(originalId);
    expect(rows.find((r) => r["id"] === originalId)?.["reversesTransactionId"] ?? null).toBeNull();

    const reverse = (id: string) =>
      stack.http.writeErr(LedgerHandlers.reverseTransaction, { id }, admin);
    expect((await reverse(originalId)).httpStatus).toBe(409);
    expect((await reverse(stornoId)).httpStatus).toBe(422);
  });

  test("an old booked schedule period is not booked again", async () => {
    const { bank, rent, lines } = await setupRentAccounts();
    const schedule = await createRentSchedule(bank, rent);
    const bookedId = generateId();
    await appendLegacyTransaction({
      id: bookedId,
      reference: `schedule:${schedule.id}:2026-01`,
      lines,
      description: "Miete",
    });

    await rebuildTransactions();

    const row = (await listTransactions()).find((r) => r["id"] === bookedId);
    expect(row?.["scheduleId"]).toBe(schedule.id);
    expect(row?.["period"]).toBe("2026-01");
    expect(await confirmPeriod(schedule.id)).toEqual({ id: bookedId, alreadyBooked: true });
    expect(await listTransactions()).toHaveLength(1);
  });

  test("an old Storno of a schedule period copies scheduleId and period, so the period is re-confirmable", async () => {
    const { bank, rent, lines, reversed } = await setupRentAccounts();
    const schedule = await createRentSchedule(bank, rent);
    const bookedId = generateId();
    const stornoId = generateId();
    await appendLegacyTransaction({
      id: bookedId,
      reference: `schedule:${schedule.id}:2026-01`,
      lines,
      description: "Miete",
    });
    await appendLegacyTransaction({
      id: stornoId,
      reference: bookedId,
      lines: reversed,
      description: "Storno: Miete",
    });

    await rebuildTransactions();

    const storno = (await listTransactions()).find((r) => r["id"] === stornoId);
    expect(storno?.["reversesTransactionId"]).toBe(bookedId);
    expect(storno?.["scheduleId"]).toBe(schedule.id);
    expect(storno?.["period"]).toBe("2026-01");
    expect((await confirmPeriod(schedule.id)).alreadyBooked).toBe(false);
  });

  test("two old Stornos of one original: the rebuild completes and only the first carries the link", async () => {
    const { lines, reversed } = await setupRentAccounts();
    const originalId = generateId();
    const firstStornoId = generateId();
    const doubleClickStornoId = generateId();
    await appendLegacyTransaction({ id: originalId, reference: null, lines, description: "Miete" });
    for (const id of [firstStornoId, doubleClickStornoId]) {
      await appendLegacyTransaction({
        id,
        reference: originalId,
        lines: reversed,
        description: "Storno: Miete",
      });
    }

    await rebuildTransactions();

    const rows = await listTransactions();
    expect(rows).toHaveLength(3);
    const linked = rows.filter((r) => r["reversesTransactionId"] === originalId);
    expect(linked.map((r) => r["id"])).toEqual([firstStornoId]);
    const duplicate = rows.find((r) => r["id"] === doubleClickStornoId);
    expect(duplicate?.["reference"]).toBe(originalId);
    expect(duplicate?.["reversesTransactionId"] ?? null).toBeNull();
  });

  test("a v1 reference that names no transaction stays display text", async () => {
    const { lines } = await setupRentAccounts();
    const id = generateId();
    await appendLegacyTransaction({
      id,
      reference: "RE-2026-001",
      lines,
      description: "Rechnung",
    });

    await rebuildTransactions();

    const row = (await listTransactions()).find((r) => r["id"] === id);
    expect(row?.["reference"]).toBe("RE-2026-001");
    expect(row?.["reversesTransactionId"] ?? null).toBeNull();
    expect(row?.["scheduleId"] ?? null).toBeNull();
  });
});
