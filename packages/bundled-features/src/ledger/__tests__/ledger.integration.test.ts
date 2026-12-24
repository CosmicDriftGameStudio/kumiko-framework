// Accounts, entries and their reversal through the real dispatcher, projection and database. The
// trial balance (the sum of every posting) is always 0, unlike the balance-sheet equation, which
// needs period close.
import { describe, expect, test } from "bun:test";
import { setupTestStackForSuite, storedEvents } from "@cosmicdrift/kumiko-testing/helpers";
import { createLedgerFeature } from "../feature.ts";
import { LedgerHandlers, LedgerQueries } from "../web/constants.ts";
import { LEASE_1, ledgerOf, rentLedger, trialBalance } from "./ledger-stage.ts";

const stack = setupTestStackForSuite(() => ({ features: [createLedgerFeature()] }));
const rentBooks = () => rentLedger(stack);
const idsOf = (rows: readonly { id: string }[]) => rows.map(({ id }) => id);
const inParallel = <T>(run: () => Promise<T>) => Promise.all(Array.from({ length: 5 }, run));

describe("an entry", () => {
  test("is booked as given, in the own tenant only", async () => {
    const { account, bank, book, lines, transactions } = await rentBooks();
    const expense = await account("Aufwand", "expense");
    const january = { description: "Miete Januar", period: "2026-04" };
    const { id } = await book(100000, january);
    expect(await transactions()).toMatchObject([
      { id, status: "posted", lines: lines(100000), ...january },
    ]);
    await book(30000, { lines: lines(30000, expense, bank) });
    expect(trialBalance(await transactions())).toBe(0);

    const other = ledgerOf(stack);
    expect(await other.transactions()).toEqual([]);
    expect(await other.accounts()).toEqual([]);
  });

  test("shows its period in the detail too", async () => {
    const { book, query } = await rentBooks();
    const { id } = await book(1200, { period: "2026-04" });
    const detail = await query(LedgerQueries.transactionDetail, { id });
    expect(detail).toMatchObject({ id, period: "2026-04" });
  });

  test("that is unbalanced, or names an unknown account or a too long subject is not", async () => {
    const { bank, rent, entry, lines, outcome, transactions } = await rentBooks();
    const create = (options: Record<string, unknown>) =>
      outcome(LedgerHandlers.createTransaction, entry(100000, options));
    const [debit] = lines(100000);
    const unbalanced = [debit, { accountId: rent, amount: -90000 }];
    expect(await create({ lines: unbalanced })).toBe("400 validation_error");
    const ghost = lines(100000, bank, crypto.randomUUID());
    expect(await create({ lines: ghost })).toBe("404 account_not_found");
    const tooLong = { subjectType: "lease", subjectId: "x".repeat(129) };
    expect(await create(tooLong)).toBe("400 validation_error");
    expect(await transactions()).toEqual([]);
  });
});

describe("a reversal (Storno)", () => {
  test("books the negated mirror linked to the original; both remain", async () => {
    const { book, lines, reverse, transactions } = await rentBooks();
    const original = await book(100000);
    const storno = await reverse(original.id);
    const rows = await transactions();
    expect(rows).toHaveLength(2);
    expect(rows.find(({ id }) => id === storno.id)).toMatchObject({
      reversesTransactionId: original.id,
      reference: null,
      subjectType: null,
      subjectId: null,
      lines: lines(-100000),
    });
    expect(rows.find(({ id }) => id === original.id)?.lines).toEqual(lines(100000));
    expect(trialBalance(rows)).toBe(0);
  });

  test("is refused for a draft, a second time and for a reversal", async () => {
    const { book, outcome, reverse, transactions } = await rentBooks();
    const reversing = (id: string) => outcome(LedgerHandlers.reverseTransaction, { id });
    const draft = await book(5000, { status: "draft" });
    expect(await reversing(draft.id)).toBe("422 transaction_not_posted");
    const original = await book(20000);
    const storno = await reverse(original.id);
    expect(await reversing(original.id)).toBe("409 conflict");
    expect(await reversing(storno.id)).toBe("422 transaction_is_reversal");
    expect(idsOf(await transactions()).sort()).toEqual([draft.id, original.id, storno.id].sort());
  });

  test("in parallel is booked once", async () => {
    const { book, outcome, transactions } = await rentBooks();
    const { id } = await book(30000);
    const outcomes = await inParallel(() => outcome(LedgerHandlers.reverseTransaction, { id }));
    expect(outcomes.filter((outcome) => outcome === "200")).toHaveLength(1);
    expect(await transactions()).toHaveLength(2);
  });

  test("is not blocked by an entry that only names the original as its reference", async () => {
    const { book, reverse, transactions } = await rentBooks();
    const target = await book(7000);
    const forged = await book(7000, { reference: target.id, description: "forged" });
    const storno = await reverse(target.id);
    const linked = (await transactions()).filter((row) => row.reversesTransactionId === target.id);
    expect(idsOf(linked)).toEqual([storno.id]);
    expect(storno.id).not.toBe(forged.id);
  });
});

describe("the sourceRef of an entry", () => {
  const sourceRef = "settlement-balance:sl-1";
  const filters = [{ field: "sourceRef", op: "eq", value: sourceRef }];

  test("books once, even in parallel, and finds the entry", async () => {
    const { book, transactions } = await rentBooks();
    const booking = () => book(1000, { sourceRef });
    const bookings = await Promise.all([booking(), booking(), booking(), booking(), booking()]);
    expect(bookings.filter(({ alreadyBooked }) => !alreadyBooked)).toHaveLength(1);
    const [{ id }] = bookings;
    expect(new Set(idsOf(bookings))).toEqual(new Set([id]));
    expect(idsOf(await transactions())).toEqual([id]);
    expect(await book(1000, { sourceRef })).toEqual({ id, alreadyBooked: true });
    await book(1000, { sourceRef: "another" });
    expect(await transactions({ filters })).toMatchObject([{ id, sourceRef }]);
  });

  test("counts per tenant, and entries without one are always booked", async () => {
    const [mine, theirs] = await Promise.all([rentBooks(), rentBooks()]);
    expect(await mine.book(1000, { sourceRef })).toMatchObject({ alreadyBooked: false });
    expect(await theirs.book(1000, { sourceRef })).toMatchObject({ alreadyBooked: false });
    await mine.book(1000);
    await mine.book(1000);
    expect(await mine.transactions()).toHaveLength(3);
    expect(await theirs.transactions()).toHaveLength(1);
  });

  test("stays with a reversed entry; the reversal has none", async () => {
    const { book, reverse, transactions } = await rentBooks();
    const { id, alreadyBooked } = await book(1000, { sourceRef });
    expect(alreadyBooked).toBe(false);
    const storno = await reverse(id);
    expect(await book(1000, { sourceRef })).toEqual({ id, alreadyBooked: true });
    const rows = await transactions();
    expect(rows).toHaveLength(2);
    expect(rows.find((row) => row.id === storno.id)).toMatchObject({ sourceRef: null });
  });
});

describe("the subject of an entry", () => {
  // Subject ids are only unique within their type, and the (tenant, type, id) index only serves
  // filters that carry both.
  const filtersFor = (op: "eq" | "in", value: unknown) => [
    { field: "subjectType", op: "eq", value: "lease" },
    { field: "subjectId", op, value },
  ];

  test("finds it and its reversal, never those of another tenant", async () => {
    const [mine, theirs] = await Promise.all([rentBooks(), rentBooks()]);
    const own = await mine.book(100, LEASE_1);
    const foreign = await theirs.book(200, LEASE_1);
    await mine.book(300, { ...LEASE_1, subjectId: "lease-2" });
    const lease1 = { filters: filtersFor("eq", "lease-1") };
    expect(await mine.transactions(lease1)).toMatchObject([{ id: own.id, ...LEASE_1 }]);
    expect(idsOf(await theirs.transactions(lease1))).toEqual([foreign.id]);

    const storno = await mine.reverse(own.id);
    const both = await mine.transactions(lease1);
    expect(idsOf(both).sort()).toEqual([own.id, storno.id].sort());
    expect(both).toMatchObject([LEASE_1, LEASE_1]);
  });

  test("can be one of several", async () => {
    const { book, transactions } = await rentBooks();
    for (const subjectId of ["lease-1", "lease-2", "lease-3"]) {
      await book(10000, { subjectType: "lease", subjectId });
    }
    const rows = await transactions({ filters: filtersFor("in", ["lease-1", "lease-3"]) });
    expect(rows.map(({ subjectId }) => subjectId).sort()).toEqual(["lease-1", "lease-3"]);
  });
});

describe("the code of an account", () => {
  // A refused write must not leave an event behind: a later rebuild would replay it into the
  // duplicate the unique index prevents.
  const eventTypes = async ({ user: { tenantId } }: ReturnType<typeof ledgerOf>) =>
    (await storedEvents(stack.db, { tenantId })).map(({ type }) => type);

  test("is unique in its tenant when an account is created", async () => {
    const ledger = ledgerOf(stack);
    const { account, accounts, outcome } = ledger;
    await account("Bank", "asset", "1000");
    const second = { name: "Bank 2", type: "asset", code: "1000" };
    expect(await outcome(LedgerHandlers.createAccount, second)).toBe("409 unique_violation");
    expect(await accounts()).toMatchObject([{ code: "1000" }]);
    expect(await eventTypes(ledger)).toEqual(["account.created"]);

    await ledgerOf(stack).account("Bank", "asset", "1000");
    await account("Without a code", "asset");
    await account("Without a code too", "asset");
    expect(await accounts()).toHaveLength(3);
  });

  test("is unique in its tenant when an account is changed", async () => {
    const ledger = ledgerOf(stack);
    const { account, outcome, query } = ledger;
    await account("Bank", "asset", "1000");
    const id = await account("Rent", "income", "2000");
    const before = await query<{ version: number }>(LedgerQueries.accountDetail, { id });
    const change = { id, version: before.version, changes: { code: "1000" } };
    expect(await outcome(LedgerHandlers.updateAccount, change)).toBe("409 unique_violation");
    expect(await eventTypes(ledger)).toEqual(["account.created", "account.created"]);
    expect(await query(LedgerQueries.accountDetail, { id })).toEqual(before);
    expect(before).toMatchObject({ code: "2000" });
  });
});

describe("ensuring accounts", () => {
  const CHART = [
    { code: "1200", name: "Bank", type: "asset" },
    { code: "8400", name: "Mieterträge", type: "income" },
    { code: "4000", name: "Aufwand", type: "expense" },
  ];

  test("creates each once, even in parallel, and answers with the id per code", async () => {
    const { accounts, write } = ledgerOf(stack);
    const ensure = () =>
      write<{ accounts: Record<string, string> }>(LedgerHandlers.ensureAccounts, {
        accounts: CHART,
      });
    const [first, parallel] = await Promise.all([ensure(), ensure()]);
    const idByCode = Object.fromEntries((await accounts()).map(({ code, id }) => [code, id]));
    expect(Object.keys(idByCode).sort()).toEqual(["1200", "4000", "8400"]);
    expect(await accounts()).toHaveLength(3);
    expect(first.accounts).toEqual(idByCode);
    expect(parallel).toEqual(first);
    expect(await ensure()).toEqual(first);
    expect(await accounts()).toHaveLength(3);
  });

  test("creates none when a code has another type or comes twice", async () => {
    const { accounts, outcome, write } = ledgerOf(stack);
    const [bank] = CHART;
    await write(LedgerHandlers.ensureAccounts, { accounts: [bank] });
    const newAccount = { code: "9999", name: "Neu", type: "asset" };
    const ensuring = (...rows: object[]) =>
      outcome(LedgerHandlers.ensureAccounts, { accounts: [newAccount, ...rows] });
    expect(await ensuring({ ...bank, type: "liability" })).toBe("409 conflict");
    expect(await ensuring({ ...newAccount, name: "Neu 2" })).toBe("400 validation_error");
    expect(await accounts()).toMatchObject([{ code: "1200" }]);
  });
});
