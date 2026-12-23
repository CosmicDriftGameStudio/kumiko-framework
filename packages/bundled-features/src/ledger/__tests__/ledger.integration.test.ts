// Ledger bundle through the real dispatcher + entity-projection + DB. The trial
// balance (Σ of every posting = 0) always holds, unlike the balance-sheet
// equation, which needs period close.

import { beforeEach, describe, expect, test } from "bun:test";
import { asRawClient } from "@cosmicdrift/kumiko-framework/db";
import { createSystemUser } from "@cosmicdrift/kumiko-framework/engine";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { createTestUser } from "@cosmicdrift/kumiko-framework/seeding";
import { generateDeterministicId } from "@cosmicdrift/kumiko-framework/utils";
import {
  expectError,
  expectSuccess,
  resetTestTables,
  setupTestStackForSuite,
} from "@cosmicdrift/kumiko-testing/helpers";
import { createLedgerFeature } from "../feature.ts";
import type { Posting } from "../schemas.ts";
import { type AccountType, LedgerHandlers, LedgerQueries } from "../web/constants.ts";

const ledgerFeature = createLedgerFeature();

const stack = setupTestStackForSuite(() => ({ features: [ledgerFeature] }));

beforeEach(async () => {
  await resetTestTables(stack.db, [
    eventsTable,
    "read_ledger_accounts",
    "read_ledger_transactions",
    "read_ledger_schedules",
  ]);
});

const admin = createTestUser({ roles: ["TenantAdmin"] });
const otherTenant = createTestUser({
  roles: ["TenantAdmin"],
  tenantId: "00000000-0000-4000-8000-0000000000aa",
});
const GHOST_ACCOUNT_ID = "00000000-0000-4000-8000-00000000dead";

type Row = Record<string, unknown>;
type Booking = { id: string; alreadyBooked: boolean };

async function createAccount(
  name: string,
  type: AccountType,
  user = admin,
  code?: string,
): Promise<string> {
  const acc = await stack.http.writeOk<{ id: string }>(
    LedgerHandlers.createAccount,
    { name, type, code },
    user,
  );
  return acc.id;
}

async function bankAndRent(user = admin): Promise<{ bank: string; rent: string }> {
  const bank = await createAccount("Bank", "asset", user);
  const rent = await createAccount("Mieterträge", "income", user);
  return { bank, rent };
}

function postings(debit: string, credit: string, amount: number): Posting[] {
  return [
    { accountId: debit, amount },
    { accountId: credit, amount: -amount },
  ];
}

async function createTransaction(
  lines: readonly Posting[],
  opts: {
    date?: string;
    description?: string;
    subjectType?: string;
    subjectId?: string;
    status?: "draft" | "posted";
    sourceRef?: string;
    reference?: string;
    period?: string;
  } = {},
  user = admin,
): Promise<Booking> {
  return stack.http.writeOk<Booking>(
    LedgerHandlers.createTransaction,
    { date: "2026-01-15", description: "Test entry", ...opts, lines },
    user,
  );
}

async function reverse(id: string): Promise<{ id: string }> {
  return stack.http.writeOk<{ id: string }>(LedgerHandlers.reverseTransaction, { id }, admin);
}

async function reverseErr(id: string) {
  return stack.http.writeErr(LedgerHandlers.reverseTransaction, { id }, admin);
}

async function listTransactions(user = admin, query: Row = {}): Promise<Row[]> {
  const res = await stack.http.queryOk<{ rows: Row[] }>(LedgerQueries.transactionList, query, user);
  return res.rows;
}

function scheduleInput(bank: string, rent: string, over: Row = {}) {
  return {
    description: "Miete WE1",
    startDate: "2026-01-01",
    interval: "monthly",
    amount: 50000,
    debitAccountId: bank,
    creditAccountId: rent,
    ...over,
  };
}

async function createSchedule(
  bank: string,
  rent: string,
  over: Row = {},
  user = admin,
): Promise<string> {
  const schedule = await stack.http.writeOk<{ id: string }>(
    LedgerHandlers.createSchedule,
    scheduleInput(bank, rent, over),
    user,
  );
  return schedule.id;
}

async function scheduleDetail(id: string): Promise<Row & { version: number }> {
  return stack.http.queryOk<Row & { version: number }>(LedgerQueries.scheduleDetail, { id }, admin);
}

// Subject ids are only unique within their type, and the (tenant, type, id)
// index only serves filters that carry both.
const LEASE_1_SUBJECT_FILTERS = [
  { field: "subjectType", op: "eq", value: "lease" },
  { field: "subjectId", op: "eq", value: "lease-1" },
];
const LEASE_1 = { subjectType: "lease", subjectId: "lease-1" };

// jsonb may surface as a parsed array or a string depending on the driver path —
// normalise so the assertions don't depend on it.
function linesOf(row: Row | undefined): Posting[] {
  const raw = row?.["lines"];
  return (typeof raw === "string" ? JSON.parse(raw) : raw) as Posting[]; // @cast-boundary db-row
}

function amountOn(row: Row | undefined, accountId: string): number | undefined {
  return linesOf(row).find((l) => l.accountId === accountId)?.amount;
}

// The golden double-entry invariant over ALL postings of ALL transactions.
function trialBalance(rows: Row[]): number {
  return rows.reduce((s, r) => s + linesOf(r).reduce((t, l) => t + l.amount, 0), 0);
}

describe("ledger integration — create-transaction (balance invariant)", () => {
  test("books a balanced entry; lines round-trip; status posted", async () => {
    const { bank, rent } = await bankAndRent();

    const tx = await createTransaction(postings(bank, rent, 100000), {
      description: "Miete Januar",
    });

    const rows = await listTransactions();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: tx.id, status: "posted", description: "Miete Januar" });
    expect(linesOf(rows[0])).toHaveLength(2);
  });

  test.each<[string, string | undefined, number, number]>([
    ["an unbalanced entry (Σ ≠ 0)", undefined, -90000, 400],
    ["a posting to a non-existent account", GHOST_ACCOUNT_ID, -100000, 404],
  ])("rejects %s — no transaction written", async (_name, ghost, creditAmount, status) => {
    const { bank, rent } = await bankAndRent();

    const err = await stack.http.writeErr(
      LedgerHandlers.createTransaction,
      {
        date: "2026-01-15",
        description: "rejected",
        lines: [
          { accountId: bank, amount: 100000 },
          { accountId: ghost ?? rent, amount: creditAmount },
        ],
      },
      admin,
    );
    expect(err.httpStatus).toBe(status);
    expect(await listTransactions()).toHaveLength(0);
  });
});

describe("ledger integration — reverse-transaction (Storno)", () => {
  test("books the negated mirror referencing the original; both remain", async () => {
    const { bank, rent } = await bankAndRent();
    const tx = await createTransaction(postings(bank, rent, 100000));

    await reverse(tx.id);

    const rows = await listTransactions();
    expect(rows).toHaveLength(2);
    const storno = rows.find((r) => r["reversesTransactionId"] === tx.id);
    expect(storno).toBeDefined();
    expect(storno?.["reference"]).toBeNull();
    expect(amountOn(storno, bank)).toBe(-100000);
    expect(amountOn(storno, rent)).toBe(100000);
    // Original + Storno cancel → books net to zero.
    expect(trialBalance(rows)).toBe(0);
  });

  test("reversing a draft transaction is rejected (only posted entries count)", async () => {
    const { bank, rent } = await bankAndRent();
    const draft = await createTransaction(postings(bank, rent, 5000), { status: "draft" });

    const err = await reverseErr(draft.id);
    expect(err.code).toBe("unprocessable");
    // No Storno booked — the draft is the only row.
    expect(await listTransactions()).toHaveLength(1);
  });

  test("reversing the same transaction twice is rejected on the second call", async () => {
    const { bank, rent } = await bankAndRent();
    const tx = await createTransaction(postings(bank, rent, 20000));

    await reverse(tx.id);
    const err = await reverseErr(tx.id);
    expect(err.code).toBe("conflict");
    // Original + exactly ONE Storno — a second reverse must not book again.
    expect(await listTransactions()).toHaveLength(2);
  });

  test("parallel reversals of the same transaction book exactly one Storno", async () => {
    const { bank, rent } = await bankAndRent();
    const tx = await createTransaction(postings(bank, rent, 30000));

    const responses = await Promise.all(
      Array.from({ length: 5 }, () =>
        stack.http.write(LedgerHandlers.reverseTransaction, { id: tx.id }, admin),
      ),
    );

    expect(responses.filter((r) => r.status === 200)).toHaveLength(1);
    expect(await listTransactions()).toHaveLength(2);
  });

  test("the Storno inherits the original's subject — an eq filter on subjectId finds both", async () => {
    const { bank, rent } = await bankAndRent();
    const tx = await createTransaction(postings(bank, rent, 40000), LEASE_1);

    await reverse(tx.id);

    const rows = await listTransactions(admin, { filters: LEASE_1_SUBJECT_FILTERS });
    expect(rows).toHaveLength(2);
    for (const row of rows) expect(row).toMatchObject(LEASE_1);
  });

  test("a forged reference cannot block a Storno: reversing still works and links via reversesTransactionId", async () => {
    const { bank, rent } = await bankAndRent();
    const lines = postings(bank, rent, 7000);
    const target = await createTransaction(lines);
    await createTransaction(lines, { reference: target.id, description: "forged" });

    const storno = await reverse(target.id);
    const rows = await listTransactions();
    const row = rows.find((r) => r["id"] === storno.id);
    expect(row?.["reversesTransactionId"]).toBe(target.id);
  });

  test("reversing a Storno is rejected with transaction_is_reversal", async () => {
    const { bank, rent } = await bankAndRent();
    const tx = await createTransaction(postings(bank, rent, 9000));
    const storno = await reverse(tx.id);

    const err = await reverseErr(storno.id);
    expect(err.code).toBe("unprocessable");
    expect(err.details).toMatchObject({ reason: "transaction_is_reversal" });
    expect(await listTransactions()).toHaveLength(2);
  });

  test("create-transaction with a period stores it and list/detail return it", async () => {
    const { bank, rent } = await bankAndRent();
    const tx = await createTransaction(postings(bank, rent, 1200), { period: "2026-04" });

    const rows = await listTransactions();
    expect(rows.find((r) => r["id"] === tx.id)?.["period"]).toBe("2026-04");
    const detail = await stack.http.queryOk<Row>(
      LedgerQueries.transactionDetail,
      { id: tx.id },
      admin,
    );
    expect(detail["period"]).toBe("2026-04");
  });

  test("reversing a booking without a subject leaves the Storno without one", async () => {
    const { bank, rent } = await bankAndRent();
    const tx = await createTransaction(postings(bank, rent, 15000));

    await reverse(tx.id);

    const rows = await listTransactions();
    const storno = rows.find((r) => r["reversesTransactionId"] === tx.id);
    expect(storno).toBeDefined();
    expect(storno?.["subjectType"]).toBeNull();
    expect(storno?.["subjectId"]).toBeNull();
  });
});

describe("ledger integration — trial balance (golden invariant)", () => {
  test("Σ of every posting across all entries is 0", async () => {
    const { bank, rent } = await bankAndRent();
    const expense = await createAccount("Aufwand", "expense");

    await createTransaction(postings(bank, rent, 100000));
    await createTransaction(postings(expense, bank, 30000));

    expect(trialBalance(await listTransactions())).toBe(0);
  });
});

describe("ledger integration — multi-tenant isolation", () => {
  test("tenant B sees neither tenant A's accounts nor transactions", async () => {
    const { bank, rent } = await bankAndRent();
    await createTransaction(postings(bank, rent, 100000));

    expect(await listTransactions(otherTenant)).toHaveLength(0);
    const otherAccounts = await stack.http.queryOk<{ rows: unknown[] }>(
      LedgerQueries.accountList,
      {},
      otherTenant,
    );
    expect(otherAccounts.rows).toHaveLength(0);
    expect(await listTransactions(admin)).toHaveLength(1);
  });
});

describe("ledger integration — reports (end-to-end)", () => {
  type Balances = { accounts: Array<{ id: string; balance: number }>; trialBalance: number };

  async function report<T>(query: string, range: { from?: string; to?: string } = {}) {
    return stack.http.queryOk<T>(query, range, admin);
  }

  // Books: capital injection + rent income + an expense.
  async function seedBooks() {
    const { bank, rent } = await bankAndRent();
    const equity = await createAccount("Eigenkapital", "equity");
    const expense = await createAccount("Aufwand", "expense");
    await createTransaction(postings(bank, equity, 500000), { date: "2026-01-01" });
    await createTransaction(postings(bank, rent, 100000), { date: "2026-01-15" });
    await createTransaction(postings(expense, bank, 30000), { date: "2026-01-20" });
    return { bank };
  }

  test("balances report: natural balances + trial balance 0", async () => {
    const { bank } = await seedBooks();
    const r = await report<Balances>(LedgerQueries.reportBalances);
    expect(r.trialBalance).toBe(0);
    expect(r.accounts.find((a) => a.id === bank)?.balance).toBe(570000);
  });

  test("income statement: income − expense = net income", async () => {
    await seedBooks();
    const r = await report(LedgerQueries.reportIncomeStatement);
    expect(r).toEqual({ income: 100000, expense: 30000, netIncome: 70000 });
  });

  test("balance sheet balances with the current result in equity", async () => {
    await seedBooks();
    const r = await report(LedgerQueries.reportBalanceSheet);
    expect(r).toMatchObject({
      assets: 570000,
      currentResult: 70000,
      equity: 570000,
      balances: true,
    });
  });

  test("period bounds are inclusive and drafts never count", async () => {
    const { bank, rent } = await bankAndRent();
    const book = (amount: number, date: string, status: "draft" | "posted" = "posted") =>
      createTransaction(postings(bank, rent, amount), { date, status });
    await book(8000, "2026-01-31");
    await book(1000, "2026-02-01");
    await book(2000, "2026-02-28");
    await book(4000, "2026-03-01");
    await book(16000, "2026-02-10", "draft");
    const february = { from: "2026-02-01", to: "2026-02-28" };

    const income = await report<{ income: number }>(LedgerQueries.reportIncomeStatement, february);
    expect(income.income).toBe(3000);

    const sheet = await report<{ assets: number }>(LedgerQueries.reportBalanceSheet, {
      to: "2026-02-28",
    });
    expect(sheet.assets).toBe(11000);

    const balances = await report<Balances>(LedgerQueries.reportBalances, february);
    expect(balances.accounts.find((a) => a.id === bank)?.balance).toBe(3000);
    expect(balances.trialBalance).toBe(0);
  });

  test("a non-date period bound is rejected as a validation error", async () => {
    const err = await stack.http.queryErr(
      LedgerQueries.reportIncomeStatement,
      { to: "2026-02" },
      admin,
    );
    expect(err.httpStatus).toBe(400);
  });
});

describe("ledger integration — confirm-schedule-period (recurring)", () => {
  async function confirm(scheduleId: string, period: string, amount?: number): Promise<Booking> {
    return stack.http.writeOk<Booking>(
      LedgerHandlers.confirmSchedulePeriod,
      { scheduleId, period, amount },
      admin,
    );
  }

  async function bankRentSchedule(over: Row = {}) {
    const { bank, rent } = await bankAndRent();
    const scheduleId = await createSchedule(bank, rent, over);
    return { bank, rent, scheduleId };
  }

  test("sourceRef round-trips, filters the list and survives an unrelated update", async () => {
    const { bank, rent, scheduleId: withRef } = await bankRentSchedule({ sourceRef: "position-1" });
    const withoutRef = await createSchedule(bank, rent, { description: "Miete WE2" });

    const listByRef = async (value: string) =>
      (
        await stack.http.queryOk<{ rows: Row[] }>(
          LedgerQueries.scheduleList,
          { filter: { field: "sourceRef", op: "eq", value } },
          admin,
        )
      ).rows;

    const found = await listByRef("position-1");
    expect(found.map((r) => r["id"])).toEqual([withRef]);
    expect(found[0]?.["sourceRef"]).toBe("position-1");
    expect(await listByRef("position-2")).toHaveLength(0);

    const before = await scheduleDetail(withRef);
    await stack.http.writeOk(
      LedgerHandlers.updateSchedule,
      { id: withRef, version: before.version, changes: { description: "Miete WE1 neu" } },
      admin,
    );
    expect(await scheduleDetail(withRef)).toMatchObject({
      description: "Miete WE1 neu",
      sourceRef: "position-1",
    });
    expect((await scheduleDetail(withoutRef))["sourceRef"] ?? null).toBeNull();
  });

  test("confirm books a balanced entry carrying scheduleId and period", async () => {
    const { bank, rent, scheduleId } = await bankRentSchedule();

    const fresh = await confirm(scheduleId, "2026-01");
    // 684/6: fresh bookings carry alreadyBooked: false, same shape as the
    // idempotent-path response — no "does the field even exist" check needed.
    expect(fresh.alreadyBooked).toBe(false);

    const rows = await listTransactions();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ scheduleId, period: "2026-01", description: "Miete WE1" });
    expect(rows[0]?.["reference"]).toBeNull();
    expect(amountOn(rows[0], bank)).toBe(50000);
    expect(amountOn(rows[0], rent)).toBe(-50000);
    expect(trialBalance(rows)).toBe(0);
  });

  test("re-confirming the same period is an idempotent no-op (no second booking)", async () => {
    const { scheduleId } = await bankRentSchedule();

    const first = await confirm(scheduleId, "2026-01");
    const second = await confirm(scheduleId, "2026-01");

    expect(second.id).toBe(first.id);
    expect(first.alreadyBooked).toBe(false);
    expect(second.alreadyBooked).toBe(true);
    expect(await listTransactions()).toHaveLength(1);
  });

  test("parallel confirms of the same period book exactly once", async () => {
    const { scheduleId } = await bankRentSchedule();

    const results = await Promise.all(
      Array.from({ length: 5 }, () => confirm(scheduleId, "2026-01")),
    );

    expect(results.filter((r) => !r.alreadyBooked)).toHaveLength(1);
    expect(new Set(results.map((r) => r.id)).size).toBe(1);
    expect(await listTransactions()).toHaveLength(1);
  });

  test("amount override books the actual received amount", async () => {
    const { bank, scheduleId } = await bankRentSchedule({ amount: 50000 });

    await confirm(scheduleId, "2026-02", 48000);

    expect(amountOn((await listTransactions())[0], bank)).toBe(48000);
  });

  test("confirm fails (404) when the schedule names a non-existent account", async () => {
    const bank = await createAccount("Bank", "asset");
    const scheduleId = await createSchedule(bank, GHOST_ACCOUNT_ID);

    const err = await stack.http.writeErr(
      LedgerHandlers.confirmSchedulePeriod,
      { scheduleId, period: "2026-01" },
      admin,
    );
    expect(err.httpStatus).toBe(404);
    expect(await listTransactions()).toHaveLength(0);
  });

  test("a stornoed period is re-confirmable → a fresh booking is written", async () => {
    const { scheduleId } = await bankRentSchedule();

    const booked = await confirm(scheduleId, "2026-01");
    await reverse(booked.id);

    // Original + Storno present; the period now reads as un-booked → re-confirm books anew.
    expect(await listTransactions()).toHaveLength(2);
    const reconfirmed = await confirm(scheduleId, "2026-01", 48000);
    expect(reconfirmed.id).not.toBe(booked.id);

    const rows = await listTransactions();
    expect(rows).toHaveLength(3);
    // Books net to zero (original cancels Storno) plus the fresh 48000 confirmation.
    expect(trialBalance(rows)).toBe(0);
  });

  test("a forged schedule reference does not mark the period as booked", async () => {
    const { bank, rent, scheduleId } = await bankRentSchedule();
    await createTransaction(postings(bank, rent, 50000), {
      reference: `schedule:${scheduleId}:2026-03`,
      period: "2026-03",
      subjectType: "lease",
      subjectId: "lease-x",
    });

    const confirmed = await confirm(scheduleId, "2026-03");
    expect(confirmed.alreadyBooked).toBe(false);
  });

  test("a Storno of a confirmed period carries scheduleId and period; re-confirm books anew, a third confirm is a no-op", async () => {
    const { scheduleId } = await bankRentSchedule();

    const booked = await confirm(scheduleId, "2026-01");
    const storno = await reverse(booked.id);
    const stornoRow = (await listTransactions()).find((r) => r["id"] === storno.id);
    expect(stornoRow).toMatchObject({
      scheduleId,
      period: "2026-01",
      reversesTransactionId: booked.id,
    });

    const second = await confirm(scheduleId, "2026-01");
    expect(second.alreadyBooked).toBe(false);
    const third = await confirm(scheduleId, "2026-01");
    expect(third.alreadyBooked).toBe(true);
    expect(third.id).toBe(second.id);
  });

  test("confirming a period on a schedule with a subject stamps the same subject onto the transaction", async () => {
    const { scheduleId } = await bankRentSchedule(LEASE_1);

    await confirm(scheduleId, "2026-01");

    expect((await listTransactions())[0]).toMatchObject(LEASE_1);
  });

  test("confirming a period on a schedule without a subject leaves the transaction without one", async () => {
    const { scheduleId } = await bankRentSchedule();

    await confirm(scheduleId, "2026-01");

    const rows = await listTransactions();
    expect(rows[0]?.["subjectType"]).toBeNull();
    expect(rows[0]?.["subjectId"]).toBeNull();
  });
});

describe("ledger integration — createSchedule with a caller-chosen id (idempotent job creates)", () => {
  // An event-triggered job derives the schedule id deterministically from its
  // contract line. It acts as createSystemUser(tenantId, extraRoles): extraRoles
  // clears the access gate while "system" lets the create handler honor the id.
  const jobUser = createSystemUser(admin.tenantId, ["TenantAdmin"]);
  const chosenId = (contract: string) =>
    generateDeterministicId(`ledger:schedule:${admin.tenantId}`, contract);

  test("the chosen id is honored; redelivering the same event is recognized, not duplicated", async () => {
    const { bank, rent } = await bankAndRent();
    const scheduleId = chosenId("contract-42");
    const payload = scheduleInput(bank, rent, { id: scheduleId });

    const created = await stack.dispatcher.write(LedgerHandlers.createSchedule, payload, jobUser);
    expectSuccess(created);
    expect(created.data).toMatchObject({ id: scheduleId });

    const redelivered = await stack.dispatcher.write(
      LedgerHandlers.createSchedule,
      payload,
      jobUser,
    );
    expectError(redelivered, "version_conflict");
  });

  test("an ordinary tenant user's chosen id is ignored — create still succeeds with a fresh id", async () => {
    const { bank, rent } = await bankAndRent();
    const id = chosenId("contract-99");

    expect(await createSchedule(bank, rent, { id })).not.toBe(id);
  });
});

describe("ledger integration — account code uniqueness", () => {
  async function eventCount(): Promise<number | undefined> {
    const [row] = await asRawClient(stack.db).unsafe<{ count: number }>(
      "SELECT count(*)::int AS count FROM kumiko_events WHERE tenant_id = $1",
      [admin.tenantId],
    );
    return row?.count;
  }

  async function accountDetail(id: string) {
    return stack.http.queryOk<{ code: string; version: number }>(
      LedgerQueries.accountDetail,
      { id },
      admin,
    );
  }

  test("a second account with the same code in the same tenant is rejected", async () => {
    await createAccount("Bank", "asset", admin, "1000");

    const err = await stack.http.writeErr(
      LedgerHandlers.createAccount,
      { name: "Bank 2", type: "asset", code: "1000" },
      admin,
    );
    expect(err.code).toBe("unique_violation");

    // The rejected create must not leave an event behind that a later rebuild
    // would replay into a duplicate.
    const accounts = await stack.http.queryOk<{ rows: { code?: string }[] }>(
      LedgerQueries.accountList,
      {},
      admin,
    );
    expect(accounts.rows.filter((row) => row.code === "1000")).toHaveLength(1);
    expect(await eventCount()).toBe(1);
  });

  test("two accounts without a code in the same tenant both succeed", async () => {
    await createAccount("Bank", "asset");
    expect(await createAccount("Bank 2", "asset")).toBeDefined();
  });

  test("the same code in two different tenants both succeed", async () => {
    const a = await createAccount("Bank", "asset", admin, "1000");
    const b = await createAccount("Bank", "asset", otherTenant, "1000");
    expect(a).not.toBe(b);
  });

  test("updating an account's code to an existing code in the same tenant is rejected", async () => {
    await createAccount("Bank", "asset", admin, "1000");
    const otherId = await createAccount("Rent", "income", admin, "2000");
    const { version } = await accountDetail(otherId);

    const err = await stack.http.writeErr(
      LedgerHandlers.updateAccount,
      { id: otherId, version, changes: { code: "1000" } },
      admin,
    );
    expect(err.code).toBe("unique_violation");

    // A rejected update must leave no event behind: a later rebuild would replay
    // it into the duplicate the unique index prevents.
    expect(await eventCount()).toBe(2);
    expect(await accountDetail(otherId)).toMatchObject({ code: "2000", version });
  });
});

describe("ledger integration — subject dimension (filterable business-object reference)", () => {
  test("a booking with subjectType/subjectId round-trips and is findable via an eq filter", async () => {
    const { bank, rent } = await bankAndRent();
    const tx = await createTransaction(postings(bank, rent, 100000), LEASE_1);
    await createTransaction(postings(bank, rent, 60000), {
      subjectType: "lease",
      subjectId: "lease-2",
    });

    const rows = await listTransactions(admin, { filters: LEASE_1_SUBJECT_FILTERS });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: tx.id, ...LEASE_1 });
  });

  test("an in-filter over multiple subjectId values returns exactly the matching bookings", async () => {
    const { bank, rent } = await bankAndRent();
    for (const subjectId of ["lease-1", "lease-2", "lease-3"]) {
      await createTransaction(postings(bank, rent, 10000), { subjectType: "lease", subjectId });
    }

    const rows = await listTransactions(admin, {
      filters: [
        { field: "subjectType", op: "eq", value: "lease" },
        { field: "subjectId", op: "in", value: ["lease-1", "lease-3"] },
      ],
    });
    expect(rows.map((r) => r["subjectId"]).sort()).toEqual(["lease-1", "lease-3"]);
  });

  test("a subjectId over 128 characters is rejected on createTransaction and createSchedule", async () => {
    const { bank, rent } = await bankAndRent();
    const tooLong = { subjectType: "lease", subjectId: "x".repeat(129) };

    const txErr = await stack.http.writeErr(
      LedgerHandlers.createTransaction,
      {
        date: "2026-01-15",
        description: "too long",
        lines: postings(bank, rent, 100),
        ...tooLong,
      },
      admin,
    );
    expect(txErr.httpStatus).toBe(400);

    const scheduleErr = await stack.http.writeErr(
      LedgerHandlers.createSchedule,
      scheduleInput(bank, rent, tooLong),
      admin,
    );
    expect(scheduleErr.httpStatus).toBe(400);
    expect(await listTransactions()).toHaveLength(0);
  });

  describe("a schedule's subjectType and subjectId are set together", () => {
    async function expectRejected(handler: string, payload: Row) {
      const err = await stack.http.writeErr(handler, payload, admin);
      expect(err.httpStatus).toBe(400);
      expect(err.code).toBe("validation_error");
    }

    async function scheduleWithVersion(over: Row = {}) {
      const { bank, rent } = await bankAndRent();
      const id = await createSchedule(bank, rent, over);
      return { id, version: (await scheduleDetail(id)).version };
    }

    test("create rejects a lone subjectId and a lone subjectType", async () => {
      const { bank, rent } = await bankAndRent();

      for (const subject of [
        { subjectId: "lease-1" },
        { subjectType: "lease" },
        { subjectType: "", subjectId: "lease-1" },
      ]) {
        await expectRejected(LedgerHandlers.createSchedule, scheduleInput(bank, rent, subject));
      }
    });

    test("update cannot add just one of the two to a schedule that has neither", async () => {
      const bare = await scheduleWithVersion();

      await expectRejected(LedgerHandlers.updateSchedule, {
        ...bare,
        changes: { subjectId: "lease-1" },
      });
    });

    test("update cannot clear just one of the two, but may change one value", async () => {
      const withSubject = await scheduleWithVersion(LEASE_1);

      await expectRejected(LedgerHandlers.updateSchedule, {
        ...withSubject,
        changes: { subjectType: null },
      });

      await stack.http.writeOk(
        LedgerHandlers.updateSchedule,
        { ...withSubject, changes: { subjectId: "lease-2" } },
        admin,
      );
    });
  });

  test("the subject filter is tenant-isolated: the same subjectId in another tenant never leaks", async () => {
    const own = await bankAndRent();
    const foreign = await bankAndRent(otherTenant);
    const mine = await createTransaction(postings(own.bank, own.rent, 100), LEASE_1);
    const theirs = await createTransaction(
      postings(foreign.bank, foreign.rent, 200),
      LEASE_1,
      otherTenant,
    );

    const mineRows = await listTransactions(admin, { filters: LEASE_1_SUBJECT_FILTERS });
    expect(mineRows.map((r) => r["id"])).toEqual([mine.id]);
    const theirRows = await listTransactions(otherTenant, { filters: LEASE_1_SUBJECT_FILTERS });
    expect(theirRows.map((r) => r["id"])).toEqual([theirs.id]);
  });
});

describe("ledger integration — schedule sourceRef uniqueness", () => {
  async function createScheduleWithSourceRef(user: typeof admin, sourceRef: string | undefined) {
    const { bank, rent } = await bankAndRent(user);
    return createSchedule(bank, rent, { sourceRef }, user);
  }

  test("a second schedule with the same sourceRef in the same tenant is rejected", async () => {
    await createScheduleWithSourceRef(admin, "position-1");
    const { bank, rent } = await bankAndRent();
    const err = await stack.http.writeErr(
      LedgerHandlers.createSchedule,
      scheduleInput(bank, rent, { description: "Miete 2", amount: 1, sourceRef: "position-1" }),
      admin,
    );
    expect(err.code).toBe("unique_violation");
  });

  test("the same sourceRef in another tenant and schedules without sourceRef are allowed", async () => {
    await createScheduleWithSourceRef(admin, "position-1");
    await createScheduleWithSourceRef(otherTenant, "position-1");
    await createScheduleWithSourceRef(admin, undefined);
    await createScheduleWithSourceRef(admin, undefined);
  });
});

describe("ledger integration — transaction sourceRef (idempotent booking)", () => {
  async function bankRentLines(user = admin) {
    const { bank, rent } = await bankAndRent(user);
    return postings(bank, rent, 1000);
  }

  test("the same sourceRef books once and returns the existing entry", async () => {
    const lines = await bankRentLines();
    const sourceRef = "settlement-balance:sl-1";

    const first = await createTransaction(lines, { sourceRef });
    const second = await createTransaction(lines, { sourceRef });

    expect(first.alreadyBooked).toBe(false);
    expect(second.alreadyBooked).toBe(true);
    expect(second.id).toBe(first.id);

    const rows = await listTransactions();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.["sourceRef"]).toBe(sourceRef);

    const filtered = await listTransactions(admin, {
      filters: [{ field: "sourceRef", op: "eq", value: sourceRef }],
    });
    expect(filtered.map((r) => r["id"])).toEqual([first.id]);
  });

  test("parallel creates with the same sourceRef book exactly once", async () => {
    const lines = await bankRentLines();

    const results = await Promise.all(
      Array.from({ length: 5 }, () => createTransaction(lines, { sourceRef: "race-1" })),
    );

    expect(results.filter((r) => !r.alreadyBooked)).toHaveLength(1);
    expect(new Set(results.map((r) => r.id)).size).toBe(1);
    expect(await listTransactions()).toHaveLength(1);
  });

  test("the same sourceRef in another tenant and entries without sourceRef are booked", async () => {
    const adminLines = await bankRentLines();
    const otherLines = await bankRentLines(otherTenant);

    const mine = await createTransaction(adminLines, { sourceRef: "k-1" });
    const theirs = await createTransaction(otherLines, { sourceRef: "k-1" }, otherTenant);
    expect(mine.alreadyBooked).toBe(false);
    expect(theirs.alreadyBooked).toBe(false);
    expect(await listTransactions(admin)).toHaveLength(1);
    expect(await listTransactions(otherTenant)).toHaveLength(1);

    await createTransaction(adminLines);
    await createTransaction(adminLines);
    expect(await listTransactions(admin)).toHaveLength(3);
  });

  test("a reversed entry keeps its sourceRef, so the same key still returns the original", async () => {
    const lines = await bankRentLines();
    const original = await createTransaction(lines, { sourceRef: "k-storno" });

    await reverse(original.id);
    const again = await createTransaction(lines, { sourceRef: "k-storno" });

    expect(again.alreadyBooked).toBe(true);
    expect(again.id).toBe(original.id);

    const rows = await listTransactions();
    expect(rows).toHaveLength(2);
    const storno = rows.find((r) => r["reversesTransactionId"] === original.id);
    expect(storno?.["sourceRef"] ?? null).toBeNull();
  });
});
