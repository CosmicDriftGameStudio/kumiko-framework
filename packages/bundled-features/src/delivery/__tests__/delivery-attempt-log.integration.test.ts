// The stream of a delivery attempt: the events other features subscribe to, writers that meet on
// one attempt, and how long attempts, stops of a round and the reason of a hold are kept.

import { beforeEach, describe, expect, test } from "bun:test";
import {
  acquireNamespacedAdvisoryLock,
  boolean,
  createEventStoreExecutor,
  createTenantDb,
  integer,
  table as pgTable,
  selectMany,
  text,
  transaction,
} from "@cosmicdrift/kumiko-framework/db";
import {
  createSystemUser,
  createTextField,
  defineFeature,
  SYSTEM_TENANT_ID,
} from "@cosmicdrift/kumiko-framework/engine";
import { append, eventsTable, getStreamVersion } from "@cosmicdrift/kumiko-framework/event-store";
import {
  ConsumerLagError,
  rebuildProjection,
  runProjectionsForEvent,
} from "@cosmicdrift/kumiko-framework/pipeline";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import {
  expectSuccess,
  resetTestTables,
  storedEvents,
  subjectKeysForEachTest,
  waitFor,
} from "@cosmicdrift/kumiko-testing/helpers";
import { storedTenant } from "../../__tests__/account-stage.ts";
import { runStreamRetention } from "../../data-retention/run-stream-retention.ts";
import { ATTEMPT_STREAM_LOCK_NAMESPACE, appendAttemptEvent, logAttempt } from "../attempt-log.ts";
import { runAttemptLogRetention } from "../attempt-log-retention.ts";
import {
  DELIVERY_ATTEMPT_AGGREGATE_TYPE,
  DELIVERY_ATTEMPT_FEEDBACK_EVENT,
  DeliveryHandlers,
  DeliveryQueries,
} from "../constants.ts";
import { recordWithdrawal, wasWithdrawn } from "../delivery-withdrawal.ts";
import { deliveryAttemptSchema } from "../events.ts";
import { deliveryAttemptsTable, deliveryHoldEntity, deliveryHoldsTable } from "../tables.ts";
import {
  categoryTexts,
  deliverySuite,
  holdDelivery,
  notice,
  operator,
  REPORT,
  releaseHold,
} from "./delivery-stage.ts";

const SIGN_IN = "retention:notify:sign-in";
const FORMER_SIGN_IN = "retention:notify:old-sign-in";
const CONTRACT = "retention:notify:contract";
const FORMER_CONTRACT = "retention:notify:old-contract";
const LONG_CONTRACT = "retention:notify:long-contract";
const NEWS = "retention:notify:news";

const retentionFeature = defineFeature("retention", (r) => {
  r.requires({ features: ["delivery"] });
  r.translations(
    categoryTexts({ access: ["Access", "Sign-ins."], kept: ["Kept", "Kept for some time."] }),
  );
  r.notification({
    name: "sign-in",
    renamedFrom: [FORMER_SIGN_IN],
    catalog: notice("access", 1, { kind: "security" }),
  });
  r.notification({
    name: "contract",
    renamedFrom: [FORMER_CONTRACT],
    catalog: notice("kept", 1, { proof: {} }),
  });
  r.notification({
    name: "long-contract",
    catalog: notice("kept", 1, { proof: { keepDays: 2000 } }),
  });
  r.notification({ name: "news", catalog: notice("kept", 1) });
});

subjectKeysForEachTest();
const { stack, send, member, attemptsOf, takeSendJobs } = deliverySuite({
  features: [retentionFeature],
});

const inApp = { channels: ["inApp"], data: { title: "Title", body: "Body" } };
const inDays = (days: number) => Temporal.Now.instant().add({ hours: days * 24 });
const aggregateType = DELIVERY_ATTEMPT_AGGREGATE_TYPE;

describe("what other features read", () => {
  test("one event per channel, its first, under the name they subscribe to", async () => {
    const { id: to, tenantId } = await member();
    await send(tenantId, REPORT, { to, ...inApp });
    const events = await storedEvents(stack.db, { tenantId, aggregateType: "deliveryAttempt" });
    expect(events).toMatchObject([{ type: "delivery:event:attempt", version: 1 }]);
    expect(deliveryAttemptSchema.parse(events[0]?.payload)).toMatchObject({
      notificationType: REPORT,
      channel: "inApp",
      recipientId: to,
      status: "sent",
    });
    // A replay of the event meets the same row instead of adding a second one.
    const rows = await selectMany(stack.db, deliveryAttemptsTable, { tenantId });
    expect(rows).toMatchObject([{ id: events[0]?.aggregateId, notificationType: REPORT }]);
  });

  test("no event of an attempt whose row could not be written", async () => {
    const { id: recipientId, tenantId } = await member();
    // Too long for the index on the row, while the event takes it.
    const idempotencyKey = Array.from({ length: 500 }, () => crypto.randomUUID()).join("");
    const logged = logAttempt(stack.db, stack.registry, {
      tenantId,
      notificationType: REPORT,
      channel: "inApp",
      recipientId,
      recipientAddress: null,
      status: "sent",
      error: null,
      priority: "normal",
      idempotencyKey,
    });
    await expect(logged).rejects.toThrow(/index row/);
    expect(await storedEvents(stack.db, { tenantId, aggregateType })).toEqual([]);
  });

  test("the open log hears of a new attempt", async () => {
    const log = stack.registry.getQueryHandler(DeliveryQueries.log);
    expect(log?.liveSources).toEqual([DELIVERY_ATTEMPT_AGGREGATE_TYPE]);
    // The stack collects the live signals of this tenant only.
    const { id: to, tenantId } = TestUsers.admin;
    await stack.eventDispatcher?.runOnce();
    stack.events.reset();
    await send(tenantId, REPORT, { to, ...inApp });
    await stack.eventDispatcher?.runOnce();
    const signals = stack.events.sse.map(({ data }) => data["aggregateType"]);
    expect(signals).toContain(DELIVERY_ATTEMPT_AGGREGATE_TYPE);
  });
});

describe("the send job and a provider report on one attempt", () => {
  const pgLocksTable = pgTable("pg_locks", {
    locktype: text("locktype"),
    granted: boolean("granted"),
    classid: integer("classid"),
  });

  /** A mail that waits for its job, and what that job logs once the mail is out. */
  async function queuedAttempt() {
    const person = await member();
    const { id: recipientId, tenantId } = person;
    await send(tenantId, REPORT, { to: recipientId, data: inApp.data });
    takeSendJobs();
    const [row] = await attemptsOf(person, REPORT);
    if (row === undefined) throw new Error("no queued attempt");
    const { id } = row;
    const logSent = () =>
      appendAttemptEvent(stack.db, stack.registry, id, {
        tenantId,
        notificationType: REPORT,
        channel: "email",
        recipientId,
        recipientAddress: "member@example.com",
        status: "sent",
        error: null,
        priority: "normal",
        confirmed: false,
      });
    return { id, tenantId, logSent };
  }

  const waitForLockWaiter = () =>
    waitFor(async () => {
      const waiting = await selectMany(stack.db, pgLocksTable, {
        locktype: "advisory",
        granted: false,
        classid: ATTEMPT_STREAM_LOCK_NAMESPACE,
      });
      expect(waiting.length).toBeGreaterThan(0);
    });

  const report = (deliveryAttemptId: string, outcome: "delivered" | "undeliverable") =>
    stack.dispatcher.write(
      DeliveryHandlers.recordMailFeedback,
      { deliveryAttemptId, outcome, blocksAddress: false, providerEventId: `${outcome}-1` },
      createSystemUser(SYSTEM_TENANT_ID),
    );

  const readRow = async (id: string) => {
    type State = { status: string; error: string | null; confirmed: boolean };
    const [row] = await selectMany<State>(stack.db, deliveryAttemptsTable, { id });
    return { status: row?.status, error: row?.error, confirmed: row?.confirmed };
  };
  /** The row as written; a rebuild from the events has to give the same. */
  async function rowThatRebuilds(id: string) {
    const live = await readRow(id);
    const { db, registry } = stack;
    await rebuildProjection("delivery:projection:delivery-log", { db, registry });
    expect(await readRow(id)).toEqual(live);
    return live;
  }

  test("the job waits for a report in progress and appends behind it", async () => {
    const { id, tenantId, logSent } = await queuedAttempt();
    let pending: Promise<void> | undefined;
    await transaction(stack.db, async (tx) => {
      await acquireNamespacedAdvisoryLock(tx, ATTEMPT_STREAM_LOCK_NAMESPACE, id);
      const stored = await append(tx, {
        aggregateId: id,
        aggregateType,
        tenantId,
        expectedVersion: await getStreamVersion(tx, id, tenantId),
        type: DELIVERY_ATTEMPT_FEEDBACK_EVENT,
        payload: { outcome: "undeliverable", blocksAddress: false, providerEventId: "race-1" },
        metadata: { userId: "system" },
      });
      await runProjectionsForEvent(stored, stack.registry, tx);
      pending = logSent();
      await waitForLockWaiter();
    });
    await pending;
    const row = await rowThatRebuilds(id);
    expect(row).toMatchObject({ status: "failed", error: "undeliverable" });
  });

  test("the report waits for another writer", async () => {
    const { id } = await queuedAttempt();
    let pending: ReturnType<typeof report> | undefined;
    await transaction(stack.db, async (tx) => {
      await acquireNamespacedAdvisoryLock(tx, ATTEMPT_STREAM_LOCK_NAMESPACE, id);
      pending = report(id, "undeliverable");
      await waitForLockWaiter();
    });
    if (pending === undefined) throw new Error("report was not started");
    expectSuccess(await pending);
  });

  test("a delivery confirmed before the job logs 'sent' stays confirmed", async () => {
    const { id, logSent } = await queuedAttempt();
    expectSuccess(await report(id, "delivered"));
    await logSent();
    expect(await rowThatRebuilds(id)).toMatchObject({ status: "sent", confirmed: true });
  });
});

describe("how long attempts are kept", () => {
  // The clean-up runs over all tenants and counts what it deleted.
  beforeEach(() => resetTestTables(stack.db, [eventsTable, deliveryAttemptsTable]));

  async function attempts(types: readonly string[]): Promise<void> {
    const { id: to, tenantId } = await member();
    for (const type of types) await send(tenantId, type, { to, ...inApp });
  }
  // Nothing may be deleted before every consumer has seen it.
  const letConsumersCatchUp = () => stack.eventDispatcher?.runOnce();

  /** The types that are left, in the events and in the log. */
  async function remaining() {
    type Attempt = { notificationType: string };
    const rows = await selectMany<Attempt>(stack.db, deliveryAttemptsTable, {});
    const events = await storedEvents(stack.db, { aggregateType });
    return {
      events: events.map(({ payload }) => payload["notificationType"]).sort(),
      rows: rows.map(({ notificationType }) => notificationType).sort(),
    };
  }

  test.each([
    [
      "a security message outlives the 90 days of the app, also under its former name",
      [SIGN_IN, FORMER_SIGN_IN, NEWS],
      { days: 100, appKeeps: 90 },
      [FORMER_SIGN_IN, SIGN_IN],
    ],
    ["a security message goes after 3 years", [SIGN_IN, NEWS], { days: 1096, appKeeps: 90 }, []],
    [
      "a longer period of the app also holds for security messages",
      [SIGN_IN],
      { days: 1096, appKeeps: 1200 },
      [SIGN_IN],
    ],
    [
      "a message with a proof outlives them too, also under its former name",
      [CONTRACT, FORMER_CONTRACT, NEWS],
      { days: 100, appKeeps: 90 },
      [CONTRACT, FORMER_CONTRACT],
    ],
    [
      "a proof goes after its own period, by default 3 years",
      [CONTRACT, LONG_CONTRACT],
      { days: 1096, appKeeps: 90 },
      [LONG_CONTRACT],
    ],
    [
      "a longer period of the app also holds for proofs",
      [CONTRACT],
      { days: 1096, appKeeps: 1200 },
      [CONTRACT],
    ],
  ])("%s", async (_title, types, { days, appKeeps }, kept) => {
    await attempts(types);
    await letConsumersCatchUp();
    await runAttemptLogRetention(stack.db, {
      olderThanDays: appKeeps,
      registry: stack.registry,
      now: inDays(days),
    });
    expect(await remaining()).toEqual({ events: kept, rows: kept });
  });

  const TWO = [NEWS, REPORT];
  test("younger attempts stay, older ones go with event and row", async () => {
    await attempts(TWO);
    const early = await runAttemptLogRetention(stack.db, { olderThanDays: 90 });
    expect(early).toEqual({ deletedEvents: 0, deletedRows: 0 });
    expect(await remaining()).toEqual({ events: TWO, rows: TWO });

    await letConsumersCatchUp();
    const late = await runAttemptLogRetention(stack.db, { olderThan: inDays(1) });
    expect(late).toEqual({ deletedEvents: 2, deletedRows: 2 });
    expect(await remaining()).toEqual({ events: [], rows: [] });
  });

  test("an event that never got its row goes as well", async () => {
    await attempts(TWO);
    await letConsumersCatchUp();
    await resetTestTables(stack.db, [deliveryAttemptsTable]);
    await runAttemptLogRetention(stack.db, { olderThan: inDays(1) });
    expect(await remaining()).toEqual({ events: [], rows: [] });
  });

  test("nothing goes while a consumer lags", async () => {
    await attempts(TWO);
    const running = runAttemptLogRetention(stack.db, { olderThan: inDays(1) });
    await expect(running).rejects.toThrow(ConsumerLagError);
    expect(await remaining()).toEqual({ events: TWO, rows: TWO });
  });
});

test("the stop of a round holds 90 days, as long as the round can still be queued", async () => {
  const tenantId = await storedTenant(stack);
  const db = createTenantDb({ db: stack.db, tenantId, mode: "tenant" });
  const queuedAt = Date.now() - 1000;
  expectSuccess(await recordWithdrawal(db, tenantId, "round-1"));
  await stack.eventDispatcher?.runOnce();
  const stoppedAfter = async (days: number) => {
    await runStreamRetention({ db: stack.db, registry: stack.registry, now: inDays(days) });
    return wasWithdrawn(stack.db, tenantId, "round-1", queuedAt);
  };
  expect(await stoppedAfter(89)).toBe(true);
  expect(await stoppedAfter(91)).toBe(false);
  expectSuccess(await recordWithdrawal(db, tenantId, "round-1"));
});

describe("the reason of a hold", () => {
  // Every test has its own keys, and the list reads all holds.
  beforeEach(() => resetTestTables(stack.db, [deliveryHoldsTable]));

  test("is not readable in the event", async () => {
    const reason = "Ms Example asked us to stop";
    const { id } = await holdDelivery(stack, { everything: true, reason });
    const events = await storedEvents(stack.db, { aggregateId: id });
    expect(events).toHaveLength(1);
    expect(JSON.stringify(events[0]?.payload)).not.toContain("Ms Example");
    await releaseHold(stack, id, "discard");
  });

  test("is listed as written, also for a hold stored before it was encrypted", async () => {
    const reason = createTextField({
      required: true,
      personal: false,
      reason: "technical_reference",
    });
    const plainEntity = { ...deliveryHoldEntity, fields: { ...deliveryHoldEntity.fields, reason } };
    const options = { entityName: "delivery-hold" };
    const holds = createEventStoreExecutor(deliveryHoldsTable, plainEntity, options);
    const legacy = await holds.create(
      {
        heldTenantId: await storedTenant(stack),
        reason: "Written before encryption",
        status: "active",
      },
      createSystemUser(SYSTEM_TENANT_ID),
      createTenantDb({ db: stack.db, tenantId: SYSTEM_TENANT_ID, mode: "tenant" }),
    );
    expect(legacy.isSuccess).toBe(true);
    const { id } = await holdDelivery(stack, { heldTenantId: await storedTenant(stack) });

    type Hold = { reason: string; reasonText: string };
    const { rows } = await stack.http.queryOk<{ rows: Hold[] }>(
      DeliveryQueries.holds,
      {},
      operator,
    );
    for (const written of ["Written before encryption", "Provider incident"]) {
      const hold = rows.find((row) => row.reason === written);
      expect(hold?.reasonText).toStartWith(written);
    }
    await releaseHold(stack, id, "discard");
  });
});
