// Recurring entries: a schedule and the confirmation of its periods.
import { describe, expect, test } from "bun:test";
import { createSystemUser } from "@cosmicdrift/kumiko-framework/engine";
import { generateDeterministicId } from "@cosmicdrift/kumiko-framework/utils";
import {
  expectError,
  expectSuccess,
  setupTestStackForSuite,
} from "@cosmicdrift/kumiko-testing/helpers";
import { createLedgerFeature } from "../feature.ts";
import { type LedgerTxRow, mergeScheduleActuals, projectSchedule } from "../recurring.ts";
import { LedgerHandlers, LedgerQueries } from "../web/constants.ts";
import { LEASE_1, rentLedger, trialBalance } from "./ledger-stage.ts";

const stack = setupTestStackForSuite(() => ({ features: [createLedgerFeature()] }));
const rentBooks = () => rentLedger(stack);

type ScheduleRow = { readonly id: string; readonly version: number };

async function rentSchedule(options?: Record<string, unknown>) {
  const books = await rentBooks();
  const scheduleId = await books.createSchedule(options);
  const detail = () => books.query<ScheduleRow>(LedgerQueries.scheduleDetail, { id: scheduleId });
  const { version } = await detail();
  return {
    ...books,
    scheduleId,
    detail,
    updating: (changes: object) =>
      books.outcome(LedgerHandlers.updateSchedule, { id: scheduleId, version, changes }),
  };
}

describe("confirming a period", () => {
  test("books its entry once, also in parallel", async () => {
    const { confirm, lines, scheduleId, transactions } = await rentSchedule();
    const booking = () => confirm(scheduleId);
    const bookings = await Promise.all([booking(), booking(), booking(), booking(), booking()]);
    expect(bookings.filter(({ alreadyBooked }) => !alreadyBooked)).toHaveLength(1);
    const [{ id }] = bookings;
    expect(new Set(bookings.map((booked) => booked.id))).toEqual(new Set([id]));
    expect(await transactions()).toMatchObject([
      {
        id,
        scheduleId,
        period: "2026-01",
        description: "Miete WE1",
        reference: null,
        subjectType: null,
        subjectId: null,
        lines: lines(50000),
      },
    ]);
    expect(await confirm(scheduleId)).toEqual({ id, alreadyBooked: true });
    expect(await transactions()).toHaveLength(1);
  });

  test("takes the amount actually received and the subject of the schedule", async () => {
    const { confirm, lines, scheduleId, transactions } = await rentSchedule(LEASE_1);
    await confirm(scheduleId, "2026-02", 48000);
    expect(await transactions()).toMatchObject([{ ...LEASE_1, lines: lines(48000) }]);
  });

  test("is refused when the schedule names an unknown account", async () => {
    const { outcome, scheduleId, transactions } = await rentSchedule({
      creditAccountId: crypto.randomUUID(),
    });
    const period = { scheduleId, period: "2026-01" };
    expect(await outcome(LedgerHandlers.confirmSchedulePeriod, period)).toBe(
      "404 account_not_found",
    );
    expect(await transactions()).toEqual([]);
  });

  test("books anew after a reversal, which carries the period, and then once again", async () => {
    const { confirm, reverse, scheduleId, transactions } = await rentSchedule();
    const first = await confirm(scheduleId);
    const storno = await reverse(first.id);
    const reversed = await transactions();
    expect(reversed).toHaveLength(2);
    expect(reversed.find(({ id }) => id === storno.id)).toMatchObject({
      scheduleId,
      period: "2026-01",
      reversesTransactionId: first.id,
    });

    const second = await confirm(scheduleId, "2026-01", 48000);
    expect(second.alreadyBooked).toBe(false);
    expect(second.id).not.toBe(first.id);
    expect(await confirm(scheduleId)).toEqual({ id: second.id, alreadyBooked: true });
    const rows = await transactions();
    expect(rows).toHaveLength(3);
    expect(trialBalance(rows)).toBe(0);
  });

  test("is not blocked by an entry that only names the period as its reference", async () => {
    const { book, confirm, scheduleId } = await rentSchedule();
    const reference = `schedule:${scheduleId}:2026-03`;
    await book(50000, { ...LEASE_1, reference, period: "2026-03" });
    expect(await confirm(scheduleId, "2026-03")).toMatchObject({ alreadyBooked: false });
  });

  test("fills the actuals of its schedule only; a reversed period is open again", async () => {
    const { confirm, createSchedule, query, reverse, scheduleId } = await rentSchedule();
    const january = await confirm(scheduleId);
    const february = await confirm(scheduleId, "2026-02");
    await confirm(await createSchedule());
    const storno = await reverse(february.id);

    const { rows } = await query<{ rows: LedgerTxRow[] }>(LedgerQueries.scheduleActuals, {
      scheduleIds: [scheduleId],
    });
    const links = rows.map((row) => [row.id, row.scheduleId, row.reversesTransactionId]);
    expect(links.sort()).toEqual(
      [
        [january.id, scheduleId, null],
        [february.id, scheduleId, null],
        [storno.id, scheduleId, february.id],
      ].sort(),
    );

    const projection = projectSchedule(
      { startDate: "2026-01-01", interval: "monthly", amount: 50000 },
      { from: "2026-01", to: "2026-03" },
    );
    const months = mergeScheduleActuals(scheduleId, projection, rows, "2026-03");
    expect(months.map(({ period, status }) => [period, status])).toEqual([
      ["2026-01", "posted"],
      ["2026-02", "open"],
      ["2026-03", "open"],
    ]);
  });
});

describe("the sourceRef of a schedule", () => {
  test("finds it and survives an unrelated update", async () => {
    const { createSchedule, detail, query, scheduleId, updating } = await rentSchedule({
      sourceRef: "position-1",
    });
    const without = await createSchedule({ description: "Miete WE2" });
    const foundBy = async (value: string) => {
      const filter = { field: "sourceRef", op: "eq", value };
      return (await query<{ rows: ScheduleRow[] }>(LedgerQueries.scheduleList, { filter })).rows;
    };
    expect(await foundBy("position-1")).toMatchObject([
      { id: scheduleId, sourceRef: "position-1" },
    ]);
    expect(await foundBy("position-2")).toEqual([]);
    expect(await query(LedgerQueries.scheduleDetail, { id: without })).toMatchObject({
      sourceRef: null,
    });

    expect(await updating({ description: "Miete WE1 neu" })).toBe("200");
    const changed = { description: "Miete WE1 neu", sourceRef: "position-1" };
    expect(await detail()).toMatchObject(changed);
  });

  test("is unique in its tenant; schedules without one are not limited", async () => {
    const sourceRef = "position-1";
    const { createSchedule, outcome, schedule } = await rentSchedule({ sourceRef });
    const second = schedule({ description: "Miete 2", amount: 1, sourceRef });
    expect(await outcome(LedgerHandlers.createSchedule, second)).toBe("409 unique_violation");
    await createSchedule();
    await createSchedule();
    await (await rentBooks()).createSchedule({ sourceRef });
  });
});

describe("the subject of a schedule", () => {
  test.each([
    [{ subjectId: "lease-1" }],
    [{ subjectType: "lease" }],
    [{ subjectType: "", subjectId: "lease-1" }],
    [{ subjectType: "lease", subjectId: "x".repeat(129) }],
  ])("needs a type and an id of at most 128 characters: %j", async (subject) => {
    const { outcome, query, schedule } = await rentBooks();
    const refused = await outcome(LedgerHandlers.createSchedule, schedule(subject));
    expect(refused).toBe("400 validation_error");
    expect(await query(LedgerQueries.scheduleList)).toMatchObject({ rows: [] });
  });

  test("stays complete on an update, one value may change", async () => {
    const bare = await rentSchedule();
    expect(await bare.updating({ subjectId: "lease-1" })).toBe("400 validation_error");
    const { detail, updating } = await rentSchedule(LEASE_1);
    expect(await updating({ subjectType: null })).toBe("400 validation_error");
    expect(await updating({ subjectId: "lease-2" })).toBe("200");
    expect(await detail()).toMatchObject({ subjectType: "lease", subjectId: "lease-2" });
  });
});

describe("a chosen schedule id", () => {
  // An event-triggered job derives the id from its contract line, so redelivery creates nothing
  // twice. "system" lets the create handler honor the id, the extra role clears the access gate.
  const chosenId = generateDeterministicId("ledger:schedule", crypto.randomUUID());

  test("is honored for a job; the redelivered event is recognized", async () => {
    const { schedule, user } = await rentBooks();
    const jobUser = createSystemUser(user.tenantId, ["TenantAdmin"]);
    const deliver = () =>
      stack.dispatcher.write(LedgerHandlers.createSchedule, schedule({ id: chosenId }), jobUser);
    const created = await deliver();
    expectSuccess(created);
    expect(created.data).toMatchObject({ id: chosenId });
    expectError(await deliver(), "version_conflict");
  });

  test("is ignored for a user", async () => {
    const id = crypto.randomUUID();
    expect(await (await rentBooks()).createSchedule({ id })).not.toBe(id);
  });
});
