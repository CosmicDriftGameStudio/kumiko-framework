// Transactions written before the system links moved into their own columns (eventVersion 1: a
// reversal's reference holds the reversed id, a schedule period's "schedule:<id>:<period>") must
// read as linked after a rebuild.
import { expect, test } from "bun:test";
import { append } from "@cosmicdrift/kumiko-framework/event-store";
import { rebuildProjection } from "@cosmicdrift/kumiko-framework/pipeline";
import { setupTestStackForSuite } from "@cosmicdrift/kumiko-testing/helpers";
import { createLedgerFeature } from "../feature.ts";
import { LedgerHandlers } from "../web/constants.ts";
import { rentLedger } from "./ledger-stage.ts";

const stack = setupTestStackForSuite(() => ({ features: [createLedgerFeature()] }));

async function legacyLedger() {
  const ledger = await rentLedger(stack);
  const { tenantId, id: userId } = ledger.user;
  return {
    ...ledger,
    /** An entry as the v1 entity wrote it: a flat row, no system-link columns. */
    async legacyEntry(reference: string | null, amount = 1000) {
      const aggregateId = crypto.randomUUID();
      await append(stack.db, {
        aggregateId,
        aggregateType: "transaction",
        tenantId,
        expectedVersion: 0,
        type: "transaction.created",
        eventVersion: 1,
        payload: { ...ledger.entry(amount), reference, status: "posted" },
        metadata: { userId, requestId: `legacy:${aggregateId}` },
      });
      return aggregateId;
    },
    /** The entries by id, after a rebuild from the events. */
    async rebuiltEntries() {
      const { db, registry } = stack;
      await rebuildProjection("ledger:projection:transaction-entity", { db, registry });
      return Object.fromEntries((await ledger.transactions()).map((row) => [row.id, row]));
    },
  };
}

test("only the first of two old reversals carries the link; none can be reversed again", async () => {
  const { legacyEntry, outcome, rebuiltEntries } = await legacyLedger();
  const original = await legacyEntry(null);
  const storno = await legacyEntry(original, -1000);
  const doubleClick = await legacyEntry(original, -1000);
  expect(await rebuiltEntries()).toEqual({
    [original]: expect.objectContaining({ reversesTransactionId: null }),
    [storno]: expect.objectContaining({ reversesTransactionId: original }),
    [doubleClick]: expect.objectContaining({ reversesTransactionId: null, reference: original }),
  });
  const reversing = (id: string) => outcome(LedgerHandlers.reverseTransaction, { id });
  expect(await reversing(original)).toBe("409 conflict");
  expect(await reversing(storno)).toBe("422 transaction_is_reversal");
});

test("an old booked schedule period is not booked again, until it is reversed", async () => {
  const { confirm, createSchedule, legacyEntry, rebuiltEntries } = await legacyLedger();
  const scheduleId = await createSchedule();
  const link = { scheduleId, period: "2026-01" };
  const booked = await legacyEntry(`schedule:${scheduleId}:2026-01`);
  expect(await rebuiltEntries()).toEqual({ [booked]: expect.objectContaining(link) });
  expect(await confirm(scheduleId)).toEqual({ id: booked, alreadyBooked: true });

  const storno = await legacyEntry(booked, -1000);
  expect(await rebuiltEntries()).toEqual({
    [booked]: expect.objectContaining(link),
    [storno]: expect.objectContaining({ ...link, reversesTransactionId: booked }),
  });
  expect(await confirm(scheduleId)).toMatchObject({ alreadyBooked: false });
});

test("a reference that names no transaction stays display text", async () => {
  const { legacyEntry, rebuiltEntries } = await legacyLedger();
  const id = await legacyEntry("RE-2026-001");
  const noLinks = { reversesTransactionId: null, scheduleId: null };
  expect(await rebuiltEntries()).toEqual({
    [id]: expect.objectContaining({ reference: "RE-2026-001", ...noLinks }),
  });
});
