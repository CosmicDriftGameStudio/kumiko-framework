// The reports read accounts and entries with their own tenant filter: two tenants book different
// amounts, so a leak would change every total.
import { beforeAll, describe, expect, test } from "bun:test";
import { outcomeOf, setupTestStackForSuite } from "@cosmicdrift/kumiko-testing/helpers";
import { createLedgerFeature } from "../feature.ts";
import { LedgerQueries } from "../web/constants.ts";
import { ledgerOf, rentLedger } from "./ledger-stage.ts";

const stack = setupTestStackForSuite(() => ({ features: [createLedgerFeature()] }));
const rentBooks = () => rentLedger(stack);
type Books = Awaited<ReturnType<typeof rentBooks>>;

async function balances({ query }: Books, range = {}) {
  type Report = { accounts: { id: string; balance: number }[]; trialBalance: number };
  const { accounts, trialBalance } = await query<Report>(LedgerQueries.reportBalances, range);
  expect(trialBalance).toBe(0);
  return Object.fromEntries(accounts.map(({ id, balance }) => [id, balance]));
}

describe("the reports of a tenant", () => {
  async function bookYear(capital: number, income: number, cost: number) {
    const books = await rentBooks();
    const { account, bank, book, lines, rent } = books;
    const equity = await account("Eigenkapital", "equity");
    const expense = await account("Aufwand", "expense");
    await book(capital, { date: "2026-01-01", lines: lines(capital, bank, equity) });
    await book(income);
    await book(cost, { date: "2026-01-20", lines: lines(cost, expense, bank) });
    return { books, accounts: { bank, equity, rent, expense } };
  }
  let mine: Awaited<ReturnType<typeof bookYear>>;
  let theirs: Awaited<ReturnType<typeof bookYear>>;

  beforeAll(async () => {
    mine = await bookYear(500000, 100000, 30000);
    theirs = await bookYear(200000, 50000, 10000);
  });

  test("give each account its natural balance", async () => {
    expect(await balances(mine.books)).toEqual({
      [mine.accounts.bank]: 570000,
      [mine.accounts.equity]: 500000,
      [mine.accounts.rent]: 100000,
      [mine.accounts.expense]: 30000,
    });
    expect(await balances(theirs.books)).toEqual({
      [theirs.accounts.bank]: 240000,
      [theirs.accounts.equity]: 200000,
      [theirs.accounts.rent]: 50000,
      [theirs.accounts.expense]: 10000,
    });
  });

  test("subtract the expense from the income", async () => {
    const statement = LedgerQueries.reportIncomeStatement;
    const own = { income: 100000, expense: 30000, netIncome: 70000 };
    expect(await mine.books.query(statement)).toEqual(own);
    const other = { income: 50000, expense: 10000, netIncome: 40000 };
    expect(await theirs.books.query(statement)).toEqual(other);
  });

  test("balance the sheet with the current result in the equity", async () => {
    const sheet = LedgerQueries.reportBalanceSheet;
    const own = { assets: 570000, currentResult: 70000, equity: 570000, balances: true };
    expect(await mine.books.query(sheet)).toMatchObject(own);
    const other = { assets: 240000, currentResult: 40000, equity: 240000, balances: true };
    expect(await theirs.books.query(sheet)).toMatchObject(other);
  });

  test("include both bounds of the period and never count drafts", async () => {
    const books = await rentBooks();
    await books.book(8000, { date: "2026-01-31" });
    await books.book(1000, { date: "2026-02-01" });
    await books.book(2000, { date: "2026-02-28" });
    await books.book(4000, { date: "2026-03-01" });
    await books.book(16000, { date: "2026-02-10", status: "draft" });
    const february = { from: "2026-02-01", to: "2026-02-28" };

    const statement = await books.query(LedgerQueries.reportIncomeStatement, february);
    expect(statement).toMatchObject({ income: 3000 });
    const sheet = await books.query(LedgerQueries.reportBalanceSheet, { to: february.to });
    expect(sheet).toMatchObject({ assets: 11000 });
    expect(await balances(books, february)).toEqual({ [books.bank]: 3000, [books.rent]: 3000 });
  });

  test("refuse a bound that is no date", async () => {
    const { user } = ledgerOf(stack);
    const answer = await stack.http.query(
      LedgerQueries.reportIncomeStatement,
      { to: "2026-02" },
      user,
    );
    expect(await outcomeOf(answer)).toBe("400 validation_error");
  });
});

describe("the totals per subject", () => {
  const lease = (subjectId: string, options = {}) => ({
    subjectType: "lease",
    subjectId,
    ...options,
  });

  /** The totals as [subject, period, account, amount], in the order of the answer. */
  async function totals({ query }: Pick<Books, "query">, options: object) {
    type Total = { subjectId: string; period: string | null; accountId: string; amount: number };
    const payload = { subjectType: "lease", subjectIds: ["l1"], ...options };
    const { rows } = await query<{ rows: Total[] }>(LedgerQueries.reportSubjectTotals, payload);
    return rows.map((row) => [row.subjectId, row.period, row.accountId, row.amount]);
  }

  test("add up per subject and account, on request per period, in the own tenant", async () => {
    const books = await rentBooks();
    const { bank, book, rent } = books;
    await book(1000, lease("l1", { period: "2026-01" }));
    await book(1000, lease("l1", { period: "2026-02", date: "2026-02-01" }));
    await book(500, lease("l2", { period: "2026-01" }));
    const both = { subjectIds: ["l1", "l2"] };
    const amounts = new Map([
      [bank, 1],
      [rent, -1],
    ]);
    const accounts = [bank, rent].sort((left, right) => left.localeCompare(right));
    const signed = (accountId: string, amount: number) => amount * (amounts.get(accountId) ?? 0);

    expect(await totals(books, both)).toEqual([
      ...accounts.map((account) => ["l1", null, account, signed(account, 2000)]),
      ...accounts.map((account) => ["l2", null, account, signed(account, 500)]),
    ]);
    expect(await totals(books, { ...both, accountIds: [bank] })).toEqual([
      ["l1", null, bank, 2000],
      ["l2", null, bank, 500],
    ]);
    expect(await totals(books, { byPeriod: true, accountIds: [bank] })).toEqual([
      ["l1", "2026-01", bank, 1000],
      ["l1", "2026-02", bank, 1000],
    ]);
    expect(await totals(ledgerOf(stack), both)).toEqual([]);
  });

  test("leave out a reversed entry and a draft", async () => {
    const books = await rentBooks();
    await books.book(300, lease("l1", { status: "draft" }));
    const { id } = await books.book(800, lease("l1", { period: "2026-01" }));
    expect(await totals(books, { accountIds: [books.bank] })).toEqual([
      ["l1", null, books.bank, 800],
    ]);
    await books.reverse(id);
    expect(await totals(books, {})).toEqual([]);
    expect(await totals(books, { byPeriod: true })).toEqual([]);
  });

  test("stop at a booking date, or at a range of periods without entries that have none", async () => {
    const books = await rentBooks();
    await books.book(1, lease("l1", { period: "2026-01", date: "2026-01-10" }));
    await books.book(10, lease("l1", { period: "2026-02", date: "2026-03-10" }));
    await books.book(100, lease("l1", { period: "2026-03", date: "2026-03-10" }));
    await books.book(1000, lease("l1", { date: "2026-03-10" }));
    const onBank = async (options: Record<string, unknown>) =>
      (await totals(books, { accountIds: [books.bank], ...options })).map((row) => row.at(-1));
    expect(await onBank({})).toStrictEqual([1111]);
    expect(await onBank({ asOf: "2026-02-01" })).toStrictEqual([1]);
    expect(await onBank({ periodFrom: "2026-02", periodTo: "2026-03" })).toStrictEqual([110]);
  });
});
