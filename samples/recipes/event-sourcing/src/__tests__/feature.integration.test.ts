// Event Sourcing Showcase — Integration Test
//
// Exercises every Sprint-E Marten gold-standard API end-to-end:
//   - r.defineEvent with version + migrations (sync + async upcaster)
//   - ctx.events.append onto the aggregate stream (incl. headers metadata)
//   - r.projection (single-stream, inline)
//   - r.multiStreamProjection (async)
//   - ctx.events.load with { asOf }
//   - ctx.events.archive
//   - ctx.dispatch.queryProjection
//   - streamAllEventsByType (memory-bounded ops iteration)

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import {
  configurePiiSubjectKms,
  decryptPiiValueForSubject,
  InMemoryKmsAdapter,
} from "@cosmicdrift/kumiko-framework/crypto";
import type { DbTx } from "@cosmicdrift/kumiko-framework/db";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import type { SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import {
  append,
  loadAggregate as loadAggregateRaw,
  makeUpcastCtx,
  streamAllEventsByType,
  upcastStoredEvent,
} from "@cosmicdrift/kumiko-framework/event-store";
import { rebuildProjection } from "@cosmicdrift/kumiko-framework/pipeline";
import { createTestUser } from "@cosmicdrift/kumiko-framework/seeding";
import { resetPiiSubjectKmsForTests, seedRow } from "@cosmicdrift/kumiko-testing/helpers";
import {
  resetEventStore,
  setupTestStack,
  type TestStack,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import { invoiceFeature, receiptTable } from "../feature";
import { approverDirectoryTable, invoiceDetailTable } from "../schema";

let stack: TestStack;
const kms = new InMemoryKmsAdapter();
const admin = createTestUser({ roles: ["Admin"] });

beforeAll(async () => {
  // Without a KMS personal fields stay plaintext and grouping by one would look correct.
  configurePiiSubjectKms(kms);
  stack = await setupTestStack({ features: [invoiceFeature], systemHooks: [] });
  await unsafePushTables(stack.db, { read_showcase_approver_directory: approverDirectoryTable });
});

afterAll(async () => {
  await stack.cleanup();
  resetPiiSubjectKmsForTests();
});

beforeEach(async () => {
  await resetEventStore(stack, [
    "read_showcase_invoices",
    "read_showcase_invoice_detail",
    "read_showcase_receipts",
    "read_showcase_customer_revenue",
    "read_showcase_approver_directory",
  ]);
  // Reset Redis namespace too — invoice:pay declares a per-user
  // rate limit, so leftover bucket state from a previous test would
  // throttle the next test's pay-calls.
  await stack.redis.flushNamespace();
  await stack.eventDispatcher?.ensureRegistered();
});

type FastState = {
  state: { status: string; amountCents: number };
  version: number;
  snapshotHit: boolean;
};

const otherTenantAdmin = createTestUser({
  id: 99,
  roles: ["Admin"],
  tenantId: "00000000-0000-4000-8000-000000000042",
});

const customerIds = new Map<string, string>();

function customerIdOf(customer: string): string {
  const id = customerIds.get(customer) ?? crypto.randomUUID();
  customerIds.set(customer, id);
  return id;
}

function decryptedDisplayName(value: unknown): Promise<string> {
  const stored = String(value);
  expect(stored).toStartWith("kumiko-pii:");
  return decryptPiiValueForSubject(
    kms,
    stored,
    { requestId: "event-sourcing-test" },
    "approverDisplayName",
  );
}

function createInvoice(customer: string, amountCents = 100, by: SessionUser = admin) {
  return stack.http.writeOk<{ id: string }>(
    "showcase:write:invoice:create",
    { customerId: customerIdOf(customer), customer, amountCents },
    by,
  );
}

function approve(id: string, by: SessionUser = admin) {
  return stack.http.writeOk("showcase:write:invoice:approve", { id }, by);
}

function pay(id: string, by: SessionUser = admin) {
  return stack.http.writeOk("showcase:write:invoice:pay", { id }, by);
}

function queryInvoice<Result>(query: string, id: string, extra: Record<string, unknown> = {}) {
  return stack.http.queryOk<Result>(`showcase:query:invoice:${query}`, { id, ...extra }, admin);
}

function listRevenue(by: SessionUser) {
  return stack.http.queryOk<
    Array<{ customerId: string; paidInvoices: number; totalCents: number }>
  >("showcase:query:revenue:list", {}, by);
}

// Writes the history of a legacy invoice with the raw event store: ctx.events.append
// always writes the current version, so older shapes can only be put on disk this way.
async function seedDraftInvoice(invoiceId: string, customer: string) {
  await stack.db.begin(async (tx: DbTx) => {
    await seedRow(tx, invoiceDetailTable, {
      invoiceId,
      tenantId: admin.tenantId,
      customerId: customerIdOf(customer),
      status: "draft",
      amountCents: 0,
    });
    await append(tx, {
      aggregateId: invoiceId,
      aggregateType: "showcase-invoice",
      tenantId: admin.tenantId,
      expectedVersion: 0,
      type: "showcase-invoice.created",
      payload: { id: invoiceId, customerId: customerIdOf(customer), customer, status: "draft" },
      metadata: { userId: admin.id },
    });
  });
}

async function appendV1Event(invoiceId: string, type: string, payload: Record<string, unknown>) {
  await stack.db.begin(async (tx: DbTx) => {
    await append(tx, {
      aggregateId: invoiceId,
      aggregateType: "showcase-invoice",
      tenantId: admin.tenantId,
      expectedVersion: 1,
      type,
      eventVersion: 1,
      payload,
      metadata: { userId: admin.id },
    });
  });
}

describe("Event Sourcing Showcase", () => {
  test("create → approve → pay: inline projection reflects each step", async () => {
    const { id } = await createInvoice("Acme", 2500);
    await approve(id);
    await pay(id);

    const [row] = await selectMany(stack.db, invoiceDetailTable, { invoiceId: id });
    expect(row).toMatchObject({
      customerId: customerIdOf("Acme"),
      status: "paid",
      amountCents: 2500,
    });

    const receipts = await selectMany(stack.db, receiptTable, { invoiceId: id });
    expect(receipts).toHaveLength(1);
    expect(receipts[0]).toMatchObject({ invoiceId: id, version: 1 });

    await rebuildProjection("showcase:projection:showcase-receipt-entity", {
      db: stack.db,
      registry: stack.registry,
    });
    const rebuilt = await selectMany(stack.db, receiptTable, { invoiceId: id });
    expect(rebuilt).toHaveLength(1);
    expect(rebuilt[0]).toMatchObject({ id: receipts[0]?.["id"], invoiceId: id, version: 1 });
  });

  test("async MSP: customer-revenue accumulates across paid invoices", async () => {
    const inv1 = await createInvoice("Acme", 1000);
    const inv2 = await createInvoice("Acme", 500);
    const inv3 = await createInvoice("Globex", 300);
    for (const { id } of [inv1, inv2, inv3]) {
      await approve(id);
      await pay(id);
    }

    await stack.eventDispatcher?.runOnce();

    const revenue = await listRevenue(admin);

    expect(revenue).toHaveLength(2);
    const byCustomer = new Map(revenue.map((r) => [r.customerId, r]));
    expect(byCustomer.get(customerIdOf("Acme"))).toMatchObject({
      paidInvoices: 2,
      totalCents: 1500,
    });
    expect(byCustomer.get(customerIdOf("Globex"))).toMatchObject({
      paidInvoices: 1,
      totalCents: 300,
    });
  });

  test("loadByTypes: statuses of the requested invoices from approved/paid events only", async () => {
    const requestedPaid = await createInvoice("Acme");
    const requestedApproved = await createInvoice("Acme");
    const notRequested = await createInvoice("Globex");
    for (const invoice of [requestedPaid, requestedApproved, notRequested]) {
      await approve(invoice.id);
    }
    await pay(requestedPaid.id);
    await pay(notRequested.id);
    await stack.http.writeOk(
      "showcase:write:invoice:acknowledge",
      { id: requestedApproved.id },
      admin,
    );

    const { statuses } = await stack.http.queryOk<{
      statuses: Array<{ id: string; status: string }>;
    }>(
      "showcase:query:invoice:payment-statuses",
      { ids: [requestedPaid.id, requestedApproved.id] },
      admin,
    );

    expect(statuses).toEqual([
      { id: requestedPaid.id, status: "paid" },
      { id: requestedApproved.id, status: "approved" },
    ]);
  });

  test("asOf point-in-time read: invoice state before the pay event", async () => {
    const { id } = await createInvoice("TimeTraveler", 900);
    await approve(id);
    // Cutoff from DB event timestamp — host Date() drifts vs Postgres now()
    // under Docker and excluded the approve event (fw#2425).
    const beforePay = await loadAggregateRaw(stack.db, id, admin.tenantId);
    expect(beforePay).toHaveLength(2);
    const cutoff = beforePay.at(-1)!.createdAt;
    await new Promise((r) => setTimeout(r, 10));
    await pay(id);

    const now = await queryInvoice<{ status: string; paid: boolean }>("state", id);
    expect(now.status).toBe("paid");
    expect(now.paid).toBe(true);

    const past = await queryInvoice<{ status: string; paid: boolean }>("state", id, {
      asOf: cutoff.toString(),
    });
    expect(past.status).toBe("approved");
    expect(past.paid).toBe(false);
  });

  test("upcaster: v1 approved event on disk reaches the reducer as v2", async () => {
    // Simulate a pre-migration event shape by appending directly at
    // eventVersion=1. This is what stored v1 approval events look like
    // on disk today — the upcaster walks them to v2 on read.
    const invoiceId = "00000000-0000-4000-8000-00000000f001";
    await seedDraftInvoice(invoiceId, "Legacy Co");
    await appendV1Event(invoiceId, "showcase:event:invoice-approved", {
      amount: "15.50",
      approvedBy: "legacy-cfo",
    });

    const state = await queryInvoice<{
      status: string;
      amountCents: number;
      approvedBy: string | null;
    }>("state", invoiceId);

    // v1 payload { amount: "15.50" } upcasts to v2 { amountCents: 1550 }
    expect(state.status).toBe("approved");
    expect(state.amountCents).toBe(1550);
    expect(state.approvedBy).toBe("legacy-cfo");

    // On-disk row is untouched — upcaster is read-time only.
    const raw = await loadAggregateRaw(stack.db, invoiceId, admin.tenantId);
    const rawApproved = raw.find((e) => e.type === "showcase:event:invoice-approved");
    expect(rawApproved?.eventVersion).toBe(1);
    expect(rawApproved?.payload).toEqual({ amount: "15.50", approvedBy: "legacy-cfo" });
  });

  test("archiveStream: loadAggregate returns empty after archive, ops bypass surfaces events", async () => {
    const { id } = await createInvoice("ArchivePal");
    await stack.http.writeOk("showcase:write:invoice:archive", { id }, admin);

    const state = await queryInvoice<{ status: string }>("state", id);
    expect(state.status).toBe("missing"); // loadAggregate returned [] → reducer starts clean

    const raw = await loadAggregateRaw(stack.db, id, admin.tenantId, {
      includeArchived: true,
    });
    expect(raw.length).toBeGreaterThan(0); // events are still on disk for ops
  });

  test("streamVersion: 0 for an unknown id, counts appended events, keeps the version after archive", async () => {
    const versionOf = (id: string, user: typeof admin) =>
      stack.http.queryOk<{ version: number }>(
        "showcase:query:invoice:stream-version",
        { id },
        user,
      );

    expect((await versionOf(crypto.randomUUID(), admin)).version).toBe(0);

    const { id } = await createInvoice("VersionPal", 1000);
    await approve(id);
    expect((await versionOf(id, admin)).version).toBe(2);

    await stack.http.writeOk("showcase:write:invoice:archive", { id }, admin);
    expect((await versionOf(id, admin)).version).toBe(2);
    const state = await queryInvoice<{ status: string }>("state", id);
    expect(state.status).toBe("missing");

    expect((await versionOf(id, otherTenantAdmin)).version).toBe(0);
  });

  test("snapshot: fast-state uses the snapshot + upcaster-wrapped delta replay", async () => {
    // Seed a full invoice lifecycle so there are three events on the
    // stream (created, approved, paid).
    const { id } = await createInvoice("Snapco", 3300);
    await approve(id);
    await pay(id);

    // Without a snapshot: fast-state still returns the correct state
    // (falls back to full replay, snapshotHit=false).
    const beforeSnapshot = await queryInvoice<FastState>("fast-state", id);
    expect(beforeSnapshot.snapshotHit).toBe(false);
    expect(beforeSnapshot.state.status).toBe("paid");
    expect(beforeSnapshot.state.amountCents).toBe(3300);

    // Take a snapshot after the pay event. ctx.events.snapshot writes
    // kumiko_snapshots with the committed state + version.
    const snapResult = await stack.http.writeOk<{ id: string; snapshotVersion: number }>(
      "showcase:write:invoice:take-snapshot",
      { id },
      admin,
    );
    expect(snapResult.snapshotVersion).toBe(3);

    // After the snapshot: fast-state sees the cache (snapshotHit=true) and
    // no delta events beyond it. Same final state.
    const afterSnapshot = await queryInvoice<FastState>("fast-state", id);
    expect(afterSnapshot.snapshotHit).toBe(true);
    expect(afterSnapshot.state.status).toBe("paid");
    expect(afterSnapshot.state.amountCents).toBe(3300);
  });

  test("snapshot: upcaster runs on delta events past the snapshot", async () => {
    // Seed only v1-shaped events directly to prove upcasting walks delta.
    const invoiceId = "00000000-0000-4000-8000-00000000f002";
    await seedDraftInvoice(invoiceId, "Upcast Co");

    // Snapshot the "just-created" state at v1 — before any v1-shaped
    // approval event lands on the stream.
    await stack.http.writeOk("showcase:write:invoice:take-snapshot", { id: invoiceId }, admin);

    // Now append a v1-shape approval event (raw) — this becomes a delta
    // past the snapshot. fast-state must upcast it before the reducer.
    await appendV1Event(invoiceId, "showcase:event:invoice-approved", {
      amount: "27.50",
      approvedBy: "legacy-cfo",
    });

    const state = await stack.http.queryOk<{
      state: { status: string; amountCents: number; approvedBy: string | null };
      snapshotHit: boolean;
    }>("showcase:query:invoice:fast-state", { id: invoiceId }, admin);

    expect(state.snapshotHit).toBe(true);
    expect(state.state.status).toBe("approved");
    // v1 { amount: "27.50" } upcasted → v2 { amountCents: 2750 }
    expect(state.state.amountCents).toBe(2750);
    expect(state.state.approvedBy).toBe("legacy-cfo");
  });

  test("tenant isolation: queryProjection auto-filters by tenant_id", async () => {
    const mine = await createInvoice("Mine", 100);
    const theirs = await createInvoice("Theirs", 200, otherTenantAdmin);
    await approve(mine.id);
    await pay(mine.id);
    await approve(theirs.id, otherTenantAdmin);
    await pay(theirs.id, otherTenantAdmin);
    await stack.eventDispatcher?.runOnce();

    const adminView = await listRevenue(admin);
    expect(adminView.map((r) => r.customerId)).toEqual([customerIdOf("Mine")]);
    expect(adminView[0]?.totalCents).toBe(100);

    const otherView = await listRevenue(otherTenantAdmin);
    expect(otherView.map((r) => r.customerId)).toEqual([customerIdOf("Theirs")]);
    expect(otherView[0]?.totalCents).toBe(200);
  });

  test("the customer name is stored encrypted, revenue still adds up per customer id", async () => {
    const first = await createInvoice("Acme", 100);
    const second = await createInvoice("Acme", 200);
    for (const { id } of [first, second]) {
      await approve(id);
      await pay(id);
    }
    await stack.eventDispatcher?.runOnce();

    const [created] = await loadAggregateRaw(stack.db, first.id, admin.tenantId);
    expect(created?.payload["customer"]).toStartWith("kumiko-pii:");
    expect(await listRevenue(admin)).toMatchObject([
      { customerId: customerIdOf("Acme"), paidInvoices: 2, totalCents: 300 },
    ]);
  });

  test("two tenants with the same customer id keep separate revenue", async () => {
    const mine = await createInvoice("Acme", 100);
    const theirs = await createInvoice("Acme", 200, otherTenantAdmin);
    await approve(mine.id);
    await pay(mine.id);
    await approve(theirs.id, otherTenantAdmin);
    await pay(theirs.id, otherTenantAdmin);
    await stack.eventDispatcher?.runOnce();

    expect(await listRevenue(admin)).toMatchObject([
      { customerId: customerIdOf("Acme"), paidInvoices: 1, totalCents: 100 },
    ]);
    expect(await listRevenue(otherTenantAdmin)).toMatchObject([
      { customerId: customerIdOf("Acme"), paidInvoices: 1, totalCents: 200 },
    ]);
  });

  test("another tenant's invoice is not found for approve, pay, acknowledge and archive", async () => {
    const { id } = await createInvoice("Acme");

    for (const action of ["approve", "pay", "acknowledge", "archive"]) {
      const error = await stack.http.writeErr(
        `showcase:write:invoice:${action}`,
        { id },
        otherTenantAdmin,
      );
      expect(error.code).toBe("not_found");
    }
    expect(await loadAggregateRaw(stack.db, id, admin.tenantId)).toHaveLength(1);
  });

  test("amount and approver come from the invoice and the session, not from the caller", async () => {
    const { id } = await createInvoice("Acme", 1550);
    // Same approver id in another tenant's directory: its name must not show up.
    await seedRow(stack.db, approverDirectoryTable, {
      tenantId: otherTenantAdmin.tenantId,
      approverId: admin.id,
      displayName: "Foreign Name",
    });
    const forged = { id, amountCents: 1, approvedBy: "someone-else", approverId: "someone-else" };
    for (const action of ["approve", "pay", "acknowledge"]) {
      await stack.http.writeOk(`showcase:write:invoice:${action}`, forged, admin);
    }

    const events = await loadAggregateRaw(stack.db, id, admin.tenantId);
    expect(events.slice(1).map((e) => e.payload)).toEqual([
      { amountCents: 1550, approvedBy: admin.id },
      { amountCents: 1550 },
      { approverId: admin.id, approverDisplayName: expect.any(String) },
    ]);
    expect(await decryptedDisplayName(events[3]?.payload["approverDisplayName"])).toBe(
      `unknown:${admin.id}`,
    );
  });

  test("a second approval and a second payment are rejected, as is paying a draft", async () => {
    const { id } = await createInvoice("Acme");
    const draftPay = await stack.http.writeErr("showcase:write:invoice:pay", { id }, admin);
    await approve(id);
    const secondApproval = await stack.http.writeErr(
      "showcase:write:invoice:approve",
      { id },
      admin,
    );
    await pay(id);
    const secondPay = await stack.http.writeErr("showcase:write:invoice:pay", { id }, admin);

    expect(draftPay.details).toMatchObject({ reason: "not_payable" });
    expect(secondApproval.details).toMatchObject({ reason: "already_approved" });
    expect(secondPay.details).toMatchObject({ reason: "not_payable" });
    expect(await loadAggregateRaw(stack.db, id, admin.tenantId)).toHaveLength(3);
  });

  test("ctx.events.append with headers: Marten free key/value metadata lands in stored event", async () => {
    const { id } = await createInvoice("MetaCo", 700);
    await stack.http.writeOk(
      "showcase:write:invoice:approve",
      { id, geoRegion: "EU", abTestBucket: "B" },
      admin,
    );

    const events = await loadAggregateRaw(stack.db, id, admin.tenantId);
    const approved = events.find((e) => e.type === "showcase:event:invoice-approved");
    expect(approved?.metadata.headers).toEqual({ geoRegion: "EU", abTestBucket: "B" });

    // Headers stay opt-in: omitting them keeps the field absent (no empty
    // object surface). Verifies we don't pollute every event with a {}.
    const { id: bareId } = await createInvoice("BareCo");
    await approve(bareId);
    const bareEvents = await loadAggregateRaw(stack.db, bareId, admin.tenantId);
    const bareApproved = bareEvents.find((e) => e.type === "showcase:event:invoice-approved");
    expect(bareApproved?.metadata.headers).toBeUndefined();
  });

  test("async upcaster: invoice-acknowledged v1 enriches via directory DB lookup at read time", async () => {
    // Seed the directory so the async upcaster can find a name.
    await seedRow(stack.db, approverDirectoryTable, {
      tenantId: admin.tenantId,
      approverId: "u-42",
      displayName: "Quincy Acknowledger",
    });
    await seedRow(stack.db, approverDirectoryTable, {
      tenantId: admin.tenantId,
      approverId: admin.id,
      displayName: "Signed-in Admin",
    });

    // Append a v1 acknowledged event directly to simulate a pre-migration
    // payload on disk. ctx.events.append always writes the current version,
    // so the only way to test the read-time upcaster is to write the older
    // shape via the raw event-store.
    const invoiceId = "00000000-0000-4000-8000-00000000ac01";
    await seedDraftInvoice(invoiceId, "AckCo");
    await appendV1Event(invoiceId, "showcase:event:invoice-acknowledged", { approverId: "u-42" });

    // Raw on-disk row keeps the v1 shape — upcasters never rewrite history.
    const rawEvents = await loadAggregateRaw(stack.db, invoiceId, admin.tenantId);
    const rawAck = rawEvents.find((e) => e.type === "showcase:event:invoice-acknowledged");
    expect(rawAck?.eventVersion).toBe(1);
    expect(rawAck?.payload).toEqual({ approverId: "u-42" });

    // The actual proof: run the v1 row through the upcaster chain and
    // verify the async DB lookup populated approverDisplayName. This is
    // exactly what dispatcher.loadAggregate / projection-rebuild do
    // internally — calling the primitive directly here lets the sample
    // assert the read-path enrichment without an extra wrapper handler.
    if (!rawAck) throw new Error("seed failed");
    const enriched = await upcastStoredEvent(
      rawAck,
      stack.registry.getEventUpcasters(),
      makeUpcastCtx(stack.db, admin.tenantId),
    );
    expect(enriched.eventVersion).toBe(2);
    expect(enriched.payload).toMatchObject({
      approverId: "u-42",
      approverDisplayName: "Quincy Acknowledger",
    });

    // Sanity check the ctx.events.append path too: it writes the current
    // shape directly (handler resolved displayName synchronously), so
    // the upcaster is a no-op on these events.
    const { id: liveId } = await createInvoice("AckCo2");
    await stack.http.writeOk("showcase:write:invoice:acknowledge", { id: liveId }, admin);
    const liveEvents = await loadAggregateRaw(stack.db, liveId, admin.tenantId);
    const liveAck = liveEvents.find((e) => e.type === "showcase:event:invoice-acknowledged");
    expect(liveAck?.eventVersion).toBe(2);
    expect(liveAck?.payload).toMatchObject({ approverId: admin.id });
    expect(await decryptedDisplayName(liveAck?.payload["approverDisplayName"])).toBe(
      "Signed-in Admin",
    );
  });

  test("streamAllEventsByType: ops iteration walks all events without buffering", async () => {
    // Seed 25 invoices with create + approve = 50 events across the
    // showcaseInvoice aggregate type.
    for (let i = 0; i < 25; i++) {
      const { id } = await createInvoice(`C${i}`, 100 + i);
      await approve(id);
    }

    // batchSize=10 forces 5 batches (10+10+10+10+10) — proves cursor
    // advance across multiple round-trips, not just a single load.
    let count = 0;
    const types = new Set<string>();
    for await (const evt of streamAllEventsByType(stack.db, "showcase-invoice", 10)) {
      count++;
      types.add(evt.type);
    }
    expect(count).toBe(50);
    expect([...types].sort()).toEqual([
      "showcase-invoice.created",
      "showcase:event:invoice-approved",
    ]);
  });

  test("AllConsumerProgress: MSP cursor catches up to HWM after dispatcher run", async () => {
    const { getAllConsumerProgress } = await import("@cosmicdrift/kumiko-framework/pipeline");
    const consumerName = "showcase:projection:customer-revenue";

    const baseline = await getAllConsumerProgress(stack.db, [consumerName]);
    expect(baseline[0]?.lag).toBe(0n);

    // Drive a full create→approve→pay → 1 event log entry per write,
    // plus the inline projection writes = 3 events on the stream.
    // The MSP only reacts to invoice-paid, but its cursor still has
    // to catch up to the latest events.id to be "current".
    const { id } = await createInvoice("ConsumerLag", 400);
    await approve(id);
    await pay(id);

    // Before runOnce: events on the log, MSP cursor untouched → lag > 0.
    const lagged = await getAllConsumerProgress(stack.db, [consumerName]);
    expect(lagged[0]?.highWaterMark).toBeGreaterThan(0n);
    expect(lagged[0]?.lag).toBe(lagged[0]?.highWaterMark);

    // runOnce drains the dispatcher → cursor advances to HWM → lag = 0.
    await stack.eventDispatcher?.runOnce();
    const caughtUp = await getAllConsumerProgress(stack.db, [consumerName]);
    expect(caughtUp[0]?.lag).toBe(0n);
    expect(caughtUp[0]?.lastProcessedEventId).toBe(caughtUp[0]?.highWaterMark);
  });

  test("ctx.signal: long-running query handler honors abort from HTTP client", async () => {
    // 50 chunks × 10ms = ~500ms total. Abort after ~80ms — handler
    // should observe signal.aborted via throwIfAborted() inside the
    // loop, throw, and the response surfaces an error. Without the
    // signal honour, the handler would run all 500ms regardless.
    const token = await stack.jwt.sign(admin);
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 80);

    const start = Date.now();
    let outcome: "completed" | "aborted" | "error-response" = "completed";
    try {
      const res = await stack.app.request(
        new Request("http://test.local/api/query", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            type: "showcase:query:ops:slow-export",
            payload: { chunks: 50 },
          }),
          signal: controller.signal,
        }),
      );
      // If the server completed before abort landed, status is 200.
      // If the handler observed abort and threw, the dispatcher wraps
      // it as an internal error response.
      if (res.status >= 400) outcome = "error-response";
    } catch (e) {
      // Outer fetch may surface AbortError when abort is observed at
      // the transport layer.
      if (e instanceof Error && e.name === "AbortError") outcome = "aborted";
      else throw e;
    }
    const elapsed = Date.now() - start;

    // Either way, we should be done well before the full 500ms — proves
    // the handler did NOT run all 50 chunks. A handler ignoring signal
    // would always take ≥500ms.
    expect(elapsed).toBeLessThan(400);
    expect(outcome).not.toBe("completed");
  });

  test("rate limit: invoice:pay caps at 5 per user per window, 6th returns 429", async () => {
    // The handler declares `rateLimit: { per: "user", limit: 5, windowSeconds: 60 }`.
    // Five calls within the window go through; the sixth surfaces a
    // 429-shaped error response without running the handler body
    // (and therefore without touching the event store).
    const { id } = await createInvoice("RateLimited");
    await approve(id);

    // Rejected calls count against the limit too.
    await pay(id);
    for (let i = 0; i < 4; i++) {
      await stack.http.writeErr("showcase:write:invoice:pay", { id }, admin);
    }
    expect(await selectMany(stack.db, receiptTable, { invoiceId: id })).toHaveLength(1);

    // 6th call hits the cap. queryOk/writeOk would throw on a non-2xx
    // response, hiding the wire body — go through `write` directly so
    // we can assert the 429 + RateLimitError shape.
    const blocked = await stack.http.write("showcase:write:invoice:pay", { id }, admin);
    expect(blocked.status).toBe(429);
    const body = (await blocked.json()) as {
      error: { code: string; details?: { bucket?: string; limit?: number } };
    };
    expect(body.error.code).toBe("rate_limited");
    expect(body.error.details?.limit).toBe(5);
    expect(body.error.details?.bucket).toBe("user");
  });
});

describe("role-restricted write handlers", () => {
  const viewer = createTestUser({ id: 2, roles: ["Viewer"] });

  test("a caller without the Admin role is rejected on acknowledge and take-snapshot", async () => {
    const { id } = await createInvoice("Acme");

    const acknowledgeError = await stack.http.writeErr(
      "showcase:write:invoice:acknowledge",
      { id },
      viewer,
    );
    const snapshotError = await stack.http.writeErr(
      "showcase:write:invoice:take-snapshot",
      { id },
      viewer,
    );

    expect(acknowledgeError.code).toBe("access_denied");
    expect(snapshotError.code).toBe("access_denied");
  });
});
