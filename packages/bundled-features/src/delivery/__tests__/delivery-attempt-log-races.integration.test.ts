// The send job and a provider report write the same attempt stream; a stop of a notification and the
// reason of a hold have their own lifetime rules.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { configurePiiSubjectKms, InMemoryKmsAdapter } from "@cosmicdrift/kumiko-framework/crypto";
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
  SYSTEM_TENANT_ID,
} from "@cosmicdrift/kumiko-framework/engine";
import { append, eventsTable, getStreamVersion } from "@cosmicdrift/kumiko-framework/event-store";
import { rebuildProjection, runProjectionsForEvent } from "@cosmicdrift/kumiko-framework/pipeline";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { getTemporal } from "@cosmicdrift/kumiko-framework/time";
import {
  expectSuccess,
  resetPiiSubjectKmsForTests,
  waitFor,
} from "@cosmicdrift/kumiko-testing/helpers";
import { unsafePushTables } from "@cosmicdrift/kumiko-testing/stack";
import { runStreamRetention } from "../../data-retention/run-stream-retention.ts";
import { ATTEMPT_STREAM_LOCK_NAMESPACE, appendAttemptEvent } from "../attempt-log.ts";
import {
  DELIVERY_ATTEMPT_AGGREGATE_TYPE,
  DELIVERY_ATTEMPT_FEEDBACK_EVENT,
  DeliveryHandlers,
  DeliveryQueries,
} from "../constants.ts";
import { recordWithdrawal, wasWithdrawn } from "../delivery-withdrawal.ts";
import {
  deliveryAttemptsTable,
  deliveryHoldEntity,
  deliveryHoldsTable,
  deliveryWithdrawalsTable,
} from "../tables.ts";
import {
  type FeedbackHarness,
  NOTICE,
  notifyMember,
  setupFeedbackHarness,
} from "./address-feedback-harness.ts";

const provider = createSystemUser(SYSTEM_TENANT_ID);
const operator = createTestUser({ roles: ["SystemAdmin"], tenantId: SYSTEM_TENANT_ID });

const pgLocksTable = pgTable("pg_locks", {
  locktype: text("locktype"),
  granted: boolean("granted"),
  classid: integer("classid"),
});

let harness: FeedbackHarness;
let counter = 0;

beforeAll(async () => {
  configurePiiSubjectKms(new InMemoryKmsAdapter());
  harness = await setupFeedbackHarness();
  await unsafePushTables(harness.stack.db, { deliveryWithdrawalsTable });
});
afterAll(async () => {
  await harness.stack.cleanup();
  resetPiiSubjectKmsForTests();
});

async function queuedAttempt() {
  counter += 1;
  const tenantId = testTenantId(960 + counter);
  const userId = await harness.newMember(tenantId, `race-${counter}@example.com`);
  await notifyMember(harness, tenantId, NOTICE, userId);
  const [row] = await harness.attemptsOf(NOTICE, tenantId);
  if (row === undefined) throw new Error("no queued attempt");
  const sent = {
    tenantId,
    notificationType: NOTICE,
    channel: "email",
    recipientId: userId,
    recipientAddress: `race-${counter}@example.com`,
    status: "sent",
    error: null,
    priority: "normal",
    confirmed: false,
  } as const;
  return { id: row.id, tenantId, sent };
}

const waitForLockWaiter = () =>
  waitFor(async () => {
    const waiting = await selectMany(harness.stack.db, pgLocksTable, {
      locktype: "advisory",
      granted: false,
      classid: ATTEMPT_STREAM_LOCK_NAMESPACE,
    });
    expect(waiting.length).toBeGreaterThan(0);
  });

async function liveAndRebuiltRow(id: string) {
  const read = async () => {
    const [row] = await selectMany<{ status: string; error: string | null; confirmed: boolean }>(
      harness.stack.db,
      deliveryAttemptsTable,
      { id },
    );
    return { status: row?.status, error: row?.error, confirmed: row?.confirmed };
  };
  const live = await read();
  await rebuildProjection("delivery:projection:delivery-log", {
    db: harness.stack.db,
    registry: harness.stack.registry,
  });
  return { live, rebuilt: await read() };
}

function report(deliveryAttemptId: string, outcome: "delivered" | "undeliverable") {
  return harness.stack.dispatcher.write(
    DeliveryHandlers.recordMailFeedback,
    { deliveryAttemptId, outcome, blocksAddress: false, providerEventId: `${outcome}-1` },
    provider,
  );
}

describe("delivery attempt stream", () => {
  test("the send job waits for a report in progress and appends behind it", async () => {
    const { id, tenantId, sent } = await queuedAttempt();
    let pending: Promise<void> | undefined;

    await transaction(harness.stack.db, async (tx) => {
      await acquireNamespacedAdvisoryLock(tx, ATTEMPT_STREAM_LOCK_NAMESPACE, id);
      const stored = await append(tx, {
        aggregateId: id,
        aggregateType: DELIVERY_ATTEMPT_AGGREGATE_TYPE,
        tenantId,
        expectedVersion: await getStreamVersion(tx, id, tenantId),
        type: DELIVERY_ATTEMPT_FEEDBACK_EVENT,
        payload: { outcome: "undeliverable", blocksAddress: false, providerEventId: "race-1" },
        metadata: { userId: "system" },
      });
      await runProjectionsForEvent(stored, harness.stack.registry, tx);
      pending = appendAttemptEvent(harness.stack.db, harness.stack.registry, id, sent);
      await waitForLockWaiter();
    });
    await pending;

    const { live, rebuilt } = await liveAndRebuiltRow(id);
    expect(live).toMatchObject({ status: "failed", error: "undeliverable" });
    expect(rebuilt).toEqual(live);
  });

  test("a provider report waits for a writer of the same attempt", async () => {
    const { id } = await queuedAttempt();
    let pending: ReturnType<typeof report> | undefined;

    await transaction(harness.stack.db, async (tx) => {
      await acquireNamespacedAdvisoryLock(tx, ATTEMPT_STREAM_LOCK_NAMESPACE, id);
      pending = report(id, "undeliverable");
      await waitForLockWaiter();
    });

    if (pending === undefined) throw new Error("report was not started");
    expectSuccess(await pending);
  });

  test("a delivery confirmed before the job logs 'sent' stays confirmed", async () => {
    const { id, sent } = await queuedAttempt();
    expectSuccess(await report(id, "delivered"));

    await appendAttemptEvent(harness.stack.db, harness.stack.registry, id, sent);

    const { live, rebuilt } = await liveAndRebuiltRow(id);
    expect(live).toMatchObject({ status: "sent", confirmed: true });
    expect(rebuilt).toEqual(live);
  });
});

describe("withdrawal retention", () => {
  test("a stop holds while a round can still be queued and is pruned after 90 days", async () => {
    const tenantId = testTenantId(990);
    const db = createTenantDb({ db: harness.stack.db, tenantId, mode: "tenant" });
    const queuedAt = Date.now() - 1000;
    expect((await recordWithdrawal(db, tenantId, "round-1")).isSuccess).toBe(true);
    await harness.stack.eventDispatcher?.runOnce();
    const prune = (days: number) =>
      runStreamRetention({
        db: harness.stack.db,
        registry: harness.stack.registry,
        now: getTemporal()
          .Now.instant()
          .add({ hours: days * 24 }),
      });

    await prune(89);
    expect(await wasWithdrawn(harness.stack.db, tenantId, "round-1", queuedAt)).toBe(true);

    await prune(91);
    expect(await wasWithdrawn(harness.stack.db, tenantId, "round-1", queuedAt)).toBe(false);
    expect((await recordWithdrawal(db, tenantId, "round-1")).isSuccess).toBe(true);
  });
});

describe("hold reason", () => {
  test("is not stored as clear text in the event", async () => {
    const reason = "Ms Example asked us to stop";

    const { id } = await harness.stack.http.writeOk<{ id: string }>(
      DeliveryHandlers.holdDelivery,
      { everything: true, reason },
      operator,
    );

    const events = await selectMany(harness.stack.db, eventsTable, { aggregateId: id });
    expect(events).toHaveLength(1);
    expect(JSON.stringify(events[0]?.["payload"])).not.toContain("Ms Example");
    await harness.stack.http.writeOk(
      DeliveryHandlers.releaseHold,
      { id, mode: "discard" },
      operator,
    );
  });

  test("is listed as clear text, also for a hold stored before it was encrypted", async () => {
    const { reason: _encrypted, ...otherFields } = deliveryHoldEntity.fields;
    const plainEntity = {
      ...deliveryHoldEntity,
      fields: {
        ...otherFields,
        reason: createTextField({ required: true, personal: false, reason: "technical_reference" }),
      },
    };
    const legacy = await createEventStoreExecutor(deliveryHoldsTable, plainEntity, {
      entityName: "delivery-hold",
    }).create(
      {
        heldTenantId: testTenantId(991),
        reason: "Written before encryption",
        status: "active",
      },
      createSystemUser(SYSTEM_TENANT_ID),
      createTenantDb({ db: harness.stack.db, tenantId: SYSTEM_TENANT_ID, mode: "tenant" }),
    );
    expect(legacy.isSuccess).toBe(true);
    const { id } = await harness.stack.http.writeOk<{ id: string }>(
      DeliveryHandlers.holdDelivery,
      { heldTenantId: testTenantId(992), reason: "Provider incident" },
      operator,
    );

    const listed = await harness.stack.http.queryOk<{
      rows: { reason: string; reasonText: string }[];
    }>(DeliveryQueries.holds, {}, operator);

    for (const reason of ["Written before encryption", "Provider incident"]) {
      const row = listed.rows.find((hold) => hold.reason === reason);
      expect(row?.reasonText).toStartWith(reason);
    }
    await harness.stack.http.writeOk(
      DeliveryHandlers.releaseHold,
      { id, mode: "discard" },
      operator,
    );
  });
});
