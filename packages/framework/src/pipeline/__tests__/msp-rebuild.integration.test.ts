// Rebuilding a multi-stream projection from the log: same rows as live delivery, a cursor live
// delivery can go on from, and a refusal that leaves the live rows alone.

import { describe, expect, spyOn, test } from "bun:test";
import { updateRows, waitFor } from "@cosmicdrift/kumiko-testing/helpers";
import type { MultiStreamApplyFn } from "@cosmicdrift/kumiko-types/projection";
import * as z from "zod";
import { integer, table as pgTable, text, uuid } from "../../db/dialect.ts";
import * as projectionRebuildQueries from "../../db/queries/projection-rebuild.ts";
import { readRowLevelSecurityState } from "../../db/queries/rls-catalog.ts";
import { asRawClient, incrementCounter, insertOne } from "../../db/query.ts";
import { defineFeature } from "../../engine/index.ts";
import { archiveStream } from "../../event-store/index.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import { generateId } from "../../utils/index.ts";
import { rebuildMultiStreamProjection } from "../msp-rebuild.ts";
import { REBUILD_BATCH_SIZE } from "../projection-rebuild.ts";
import { heldOpen, passes, pipelineStage } from "./pipeline-stage.ts";

const { admin, otherTenant } = TestUsers;
const FAULTY_APPLY = "a faulty apply left the row with numbers that no event accounts for";

const balanceTable = pgTable("read_ledger_balance", {
  customer: text("customer").primaryKey(),
  tenantId: uuid("tenant_id").notNull(),
  invoicesCents: integer("invoices_cents").notNull().default(0),
  paymentsCents: integer("payments_cents").notNull().default(0),
});
const copyTable = (name: string) =>
  pgTable(name, { id: uuid("id").primaryKey(), tenantId: uuid("tenant_id").notNull() });
const doubleWriterTable = copyTable("read_ledger_dw_primary");
const doubleWriterSideTable = copyTable("read_ledger_dw_side");

const BILLED = "ledger:event:billed";
const PAID = "ledger:event:paid";
const DISPUTED = "ledger:event:disputed";

const feature = defineFeature("ledger", (r) => {
  const money = z.object({ customer: z.string(), cents: z.number().int() });
  for (const name of ["billed", "paid", "disputed"]) {
    r.defineEvent(name, money, { piiFields: "none" });
  }
  const addTo =
    (column: "invoicesCents" | "paymentsCents"): MultiStreamApplyFn =>
    async (event, tx) => {
      const { customer, cents } = money.parse(event.payload);
      const row = { customer, tenantId: event.tenantId, [column]: cents };
      await incrementCounter(tx, balanceTable, row, { [column]: cents });
    };

  r.multiStreamProjection({
    name: "balance",
    table: balanceTable,
    apply: { [BILLED]: addTo("invoicesCents"), [PAID]: addTo("paymentsCents") },
  });
  // Violates the single-table contract: during a rebuild the second write would hit a live table.
  r.multiStreamProjection({
    name: "double-writer",
    table: doubleWriterTable,
    apply: {
      [BILLED]: async ({ tenantId }, tx) => {
        await insertOne(tx, doubleWriterTable, { id: generateId(), tenantId });
        await insertOne(tx, doubleWriterSideTable, { id: generateId(), tenantId });
      },
    },
  });
  r.multiStreamProjection({ name: "webhook", apply: { [BILLED]: async () => {} } });
  r.multiStreamProjection({
    name: "saga",
    table: pgTable("read_ledger_saga", { id: uuid("id").primaryKey() }),
    apply: {
      [DISPUTED]: async (event, _tx, ctx) => {
        await ctx.unsafeAppendEvent({
          aggregateId: event.aggregateId,
          blindAppendReason: "test fixture appends an independent fact; ordering is not under test",
          aggregateType: "ledger",
          type: PAID,
          payload: event.payload,
        });
      },
    },
  });
});

const BALANCE = { name: "ledger:projection:balance" };
const DOUBLE_WRITER = { name: "ledger:projection:double-writer" };
const SAGA = { name: "ledger:projection:saga" };

const stage = pipelineStage({ features: [feature], extraTables: [doubleWriterSideTable] });

const record = (
  type: string,
  customer: string,
  cents: number,
  event: Parameters<typeof stage.append>[1] = {},
) => stage.append(type, { payload: { customer, cents }, ...event });
const balance = (customer: string, invoicesCents: number, paymentsCents = 0, user = admin) => ({
  customer,
  tenantId: user.tenantId,
  invoicesCents,
  paymentsCents,
});
const balances = () => stage.rows(balanceTable);

describe("the rebuilt rows", () => {
  test("are the live rows, and live delivery goes on after the last replayed event", async () => {
    await record(BILLED, "alice", 10_00);
    await record(BILLED, "alice", 5_00);
    await record(DISPUTED, "alice", 1_00);
    await record(PAID, "alice", 3_00);
    const last = await record(BILLED, "bob", 7_50, { tenantId: otherTenant.tenantId });
    const lastProcessedEventId = BigInt(last.id);
    await stage.setState(SAGA, { status: "disabled" });
    await passes(stage.dispatcher, 1);
    const live = [balance("alice", 15_00, 3_00), balance("bob", 7_50, 0, otherTenant)];
    expect(await balances()).toEqual(live);

    expect(await stage.rebuild(BALANCE.name)).toMatchObject({
      projection: BALANCE.name,
      eventsProcessed: 4,
      lastProcessedEventId,
    });
    expect(await balances()).toEqual(live);
    expect(await stage.stateOf(BALANCE)).toMatchObject({ status: "idle", lastProcessedEventId });
  });

  test("replace rows a faulty apply had broken", async () => {
    await record(BILLED, "carol", 42_00);
    await passes(stage.dispatcher, 1);
    const broken = { invoicesCents: -999, paymentsCents: 999 };
    await updateRows(stage.db, balanceTable, broken, {}, { projectionOnly: FAULTY_APPLY });
    expect(await balances()).toEqual([balance("carol", -999, 999)]);

    await stage.rebuild(BALANCE.name);
    expect(await balances()).toEqual([balance("carol", 42_00)]);
  });

  test("include the events of an archived stream, like live delivery", async () => {
    const { aggregateId } = await record(BILLED, "gina", 11_00);
    await record(BILLED, "hugo", 6_00);
    const { tenantId } = admin;
    await archiveStream(stage.db, {
      tenantId,
      aggregateId,
      aggregateType: "ledger",
      archivedBy: "test",
    });

    expect((await stage.rebuild(BALANCE.name)).eventsProcessed).toBe(2);
    expect(await balances()).toEqual([balance("gina", 11_00), balance("hugo", 6_00)]);
  });

  test("hold every event once when the log is read in more than one batch", async () => {
    const eventCount = REBUILD_BATCH_SIZE + 1;
    for (let i = 0; i < eventCount; i++) await record(BILLED, "dora", 1);

    const reads = spyOn(projectionRebuildQueries, "selectEventsForMultiStreamRebuild");
    try {
      const { eventsProcessed, lastProcessedEventId } = await stage.rebuild(BALANCE.name);
      expect(eventsProcessed).toBe(eventCount);
      expect(await balances()).toEqual([balance("dora", eventCount)]);
      expect(await stage.stateOf(BALANCE)).toMatchObject({ status: "idle", lastProcessedEventId });
      expect(await stage.pendingGapsOf(BALANCE)).toEqual([]);

      const [first, second] = reads.mock.calls;
      expect(reads.mock.calls.map((call) => call[4])).toEqual([
        REBUILD_BATCH_SIZE,
        REBUILD_BATCH_SIZE,
      ]);
      expect(first?.[2]).toBe(0n);
      expect(second?.[2]).toBeGreaterThan(0n);
    } finally {
      reads.mockRestore();
    }
  });
});

test("a lower id still uncommitted during the replay is delivered live, exactly once", async () => {
  const lowerId = await heldOpen(stage.db, (db) => record(BILLED, "frank", 1_00, { db }));
  const visible = await record(BILLED, "frank", 100_00);
  try {
    expect((await stage.rebuild(BALANCE.name)).lastProcessedEventId).toBe(BigInt(visible.id));
    expect(await balances()).toEqual([balance("frank", 100_00)]);
    expect(await stage.pendingGapsOf(BALANCE)).not.toEqual([]);
  } finally {
    await lowerId.commit();
  }

  await waitFor(
    async () => {
      await passes(stage.dispatcher, 1);
      expect(await stage.pendingGapsOf(BALANCE)).toEqual([]);
    },
    { delays: [20, 100, 500, 1000, 3000] },
  );
  expect(await balances()).toEqual([balance("frank", 101_00)]);
});

test("the table keeps its row level security", async () => {
  await record(BILLED, "erin", 20_00);
  await passes(stage.dispatcher, 1);

  const raw = asRawClient(stage.db);
  await raw.unsafe(`CREATE POLICY ledger_probe ON "read_ledger_balance" USING (true)`);
  try {
    const policiesOf = () => readRowLevelSecurityState(stage.db, "public", "read_ledger_balance");
    const before = await policiesOf();
    expect(before).toMatchObject({ enabled: true, forced: true });
    expect(before?.policies.map(({ name }) => name)).toEqual([
      "kumiko_tenant_isolation",
      "ledger_probe",
    ]);

    await stage.rebuild(BALANCE.name);
    expect(await policiesOf()).toEqual(before);
    expect(await balances()).toEqual([balance("erin", 20_00)]);
  } finally {
    await raw.unsafe(`DROP POLICY IF EXISTS ledger_probe ON "read_ledger_balance"`);
  }
});

describe("a rebuild is refused", () => {
  test("when the apply writes a second table, which it names", async () => {
    await record(BILLED, "ivan", 2_00);
    await passes(stage.dispatcher, 1);
    const live = await stage.rows(doubleWriterTable);
    expect(live).toHaveLength(1);

    await expect(stage.rebuild(DOUBLE_WRITER.name)).rejects.toThrow(/read_ledger_dw_side/);
    expect(await stage.stateOf(DOUBLE_WRITER)).toMatchObject({
      status: "dead",
      lastError: expect.stringContaining("read_ledger_dw_side"),
    });
    expect(await stage.rows(doubleWriterTable)).toEqual(live);
  });

  test("when the apply appends an event, which is already in the log", async () => {
    await record(DISPUTED, "dave", 1_00);

    await expect(stage.rebuild(SAGA.name)).rejects.toThrow(
      /appendEvent.*not supported during rebuild/,
    );
    expect(await stage.stateOf(SAGA)).toMatchObject({
      status: "dead",
      lastError: expect.stringContaining("appendEvent"),
    });
  });

  test.each([
    ["the projection has no table", "ledger:projection:webhook", /no backing table|side-effect/i],
    ["the name is unknown", "does:not:exist", /not registered/i],
  ])("when %s", async (_reason, name, message) => {
    const { db, registry } = stage.stack;
    await expect(rebuildMultiStreamProjection(name, { db, registry })).rejects.toThrow(message);
  });

  test("when it is cancelled, with the live rows and the cursor as before", async () => {
    await record(BILLED, "fay", 9_00);
    await passes(stage.dispatcher, 1);
    const before = await stage.stateOf(BALANCE);

    const cancelled = { markDeadOnFailure: false, signal: AbortSignal.abort() };
    await expect(stage.rebuild(BALANCE.name, cancelled)).rejects.toMatchObject({
      name: "AbortError",
    });
    expect(await balances()).toEqual([balance("fay", 9_00)]);
    expect(await stage.stateOf(BALANCE)).toMatchObject({
      status: "idle",
      lastProcessedEventId: before?.lastProcessedEventId,
    });
  });
});
