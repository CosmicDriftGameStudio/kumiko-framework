import type { SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import { outcomeOf, userOfNewTenant } from "@cosmicdrift/kumiko-testing/helpers";
import type { TestStack } from "@cosmicdrift/kumiko-testing/stack";
import type { Posting } from "../schemas.ts";
import { type AccountType, LedgerHandlers, LedgerQueries } from "../web/constants.ts";

type Payload = Readonly<Record<string, unknown>>;
type Booking = { readonly id: string; readonly alreadyBooked: boolean };
type TransactionRow = {
  readonly id: string;
  readonly subjectId: string | null;
  readonly reversesTransactionId: string | null;
  readonly lines: readonly Posting[];
};

export const LEASE_1 = { subjectType: "lease", subjectId: "lease-1" };

/** The golden double-entry invariant: the sum of every posting of all entries is 0. */
export const trialBalance = (rows: readonly TransactionRow[]): number =>
  rows.flatMap(({ lines }) => lines).reduce((sum, { amount }) => sum + amount, 0);

/** What a user does in the ledger of their tenant, a new one unless a user is given. */
export function ledgerOf(stack: TestStack, user: SessionUser = userOfNewTenant()) {
  const write = <T = { readonly id: string }>(handler: string, payload: Payload) =>
    stack.http.writeOk<T>(handler, payload, user);
  const list = async <T>(query: string, payload: Payload) =>
    (await stack.http.queryOk<{ rows: T[] }>(query, payload, user)).rows;
  return {
    user,
    write,
    /** How a write ends: "200", or the status with the refusal. */
    outcome: async (handler: string, payload: Payload) =>
      outcomeOf(await stack.http.write(handler, payload, user)),
    query: <T>(query: string, payload: Payload = {}) => stack.http.queryOk<T>(query, payload, user),
    account: async (name: string, type: AccountType, code?: string) =>
      (await write(LedgerHandlers.createAccount, { name, type, code })).id,
    accounts: () => list<{ id: string; code?: string }>(LedgerQueries.accountList, {}),
    transactions: (query: Payload = {}) =>
      list<TransactionRow>(LedgerQueries.transactionList, query),
    reverse: (id: string) => write(LedgerHandlers.reverseTransaction, { id }),
    confirm: (scheduleId: string, period = "2026-01", amount?: number) =>
      write<Booking>(LedgerHandlers.confirmSchedulePeriod, { scheduleId, period, amount }),
  };
}

/** A ledger with a bank and a rent account, and what books from one to the other. */
export async function rentLedger(stack: TestStack, user?: SessionUser) {
  const ledger = ledgerOf(stack, user);
  const bank = await ledger.account("Bank", "asset");
  const rent = await ledger.account("Mieterträge", "income");

  const lines = (amount: number, debit = bank, credit = rent): Posting[] => [
    { accountId: debit, amount },
    { accountId: credit, amount: -amount },
  ];
  const entry = (amount: number, options: Payload = {}) => ({
    date: "2026-01-15",
    description: "Test entry",
    lines: lines(amount),
    ...options,
  });
  const schedule = (options: Payload = {}) => ({
    description: "Miete WE1",
    startDate: "2026-01-01",
    interval: "monthly",
    amount: 50000,
    debitAccountId: bank,
    creditAccountId: rent,
    ...options,
  });
  return {
    ...ledger,
    bank,
    rent,
    lines,
    entry,
    schedule,
    book: (amount: number, options?: Payload) =>
      ledger.write<Booking>(LedgerHandlers.createTransaction, entry(amount, options)),
    createSchedule: async (options?: Payload) =>
      (await ledger.write(LedgerHandlers.createSchedule, schedule(options))).id,
  };
}
