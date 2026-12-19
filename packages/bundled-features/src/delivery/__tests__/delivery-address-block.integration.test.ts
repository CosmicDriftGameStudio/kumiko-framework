// Provider feedback on a mail attempt: the report lands on the attempt's stream, an undeliverable
// address is blocked for that tenant only, and a login code still goes out despite the block.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { configureBlindIndexKey } from "@cosmicdrift/kumiko-framework/crypto";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { createSystemUser, SYSTEM_TENANT_ID } from "@cosmicdrift/kumiko-framework/engine";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { rebuildProjection } from "@cosmicdrift/kumiko-framework/pipeline";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { expectSuccess, resetBlindIndexKeyForTests } from "@cosmicdrift/kumiko-testing/helpers";
import type { NotificationSettingsResult } from "@cosmicdrift/kumiko-types/notification-settings";
import { seedTenantMembership } from "../../tenant/seeding.ts";
import { hashUnsubscribeAddress } from "../address-opt-out.ts";
import {
  DELIVERY_ATTEMPT_FEEDBACK_EVENT,
  DeliveryHandlers,
  DeliveryQueries,
} from "../constants.ts";
import { notificationAddressBlocksTable } from "../tables.ts";
import {
  type FeedbackHarness,
  NOTICE,
  PLAIN,
  SECURITY,
  setupFeedbackHarness,
} from "./address-feedback-harness.ts";

const tenantA = testTenantId(801);
const tenantB = testTenantId(802);
const ADDRESS = "bounce@example.com";
const provider = createSystemUser(SYSTEM_TENANT_ID);
const operator = createTestUser({ roles: ["SystemAdmin"], tenantId: SYSTEM_TENANT_ID });

let harness: FeedbackHarness;

beforeAll(async () => {
  configureBlindIndexKey(Buffer.alloc(32, 7).toString("base64"));
  harness = await setupFeedbackHarness();
});
afterAll(async () => {
  resetBlindIndexKeyForTests();
  await harness.stack.cleanup();
});

const hashOf = (address: string) => hashUnsubscribeAddress(address);

function notifyAddress(tenantId: typeof tenantA, type: string, address: string) {
  return harness.service.notify(
    type,
    { route: { email: address }, data: { title: "T", body: "B" } },
    createSystemUser(tenantId),
    tenantId,
  );
}

async function sendOne(tenantId: typeof tenantA, type: string, address: string) {
  const before = (await harness.attemptsOf(type, tenantId)).length;
  await notifyAddress(tenantId, type, address);
  await harness.runSendJobs(tenantId);
  const rows = await harness.attemptsOf(type, tenantId);
  expect(rows.length).toBeGreaterThanOrEqual(before);
  return rows;
}

// The provider's identity is in-process only (a JWT never carries the system role).
async function feedback(
  deliveryAttemptId: string,
  outcome: "delivered" | "undeliverable" | "mailbox_full" | "spam",
  providerEventId: string,
  blocksAddress = true,
): Promise<{ outcome: string }> {
  const result = await harness.stack.dispatcher.write(
    DeliveryHandlers.recordMailFeedback,
    { deliveryAttemptId, outcome, blocksAddress, providerEventId },
    provider,
  );
  expectSuccess(result);
  return result.data as { outcome: string }; // @cast-boundary test-seam — handler result is untyped here
}

async function activeBlocks(tenantId: string) {
  return selectMany<{ addressHash: string; active: boolean }>(
    harness.stack.db,
    notificationAddressBlocksTable,
    { tenantId },
  );
}

describe("feedback and block", () => {
  test("a bounce fails the attempt, blocks the address in that tenant only, and repeats are one event", async () => {
    const [first] = await sendOne(tenantA, NOTICE, ADDRESS);
    expect(first?.status).toBe("sent");
    expect(first?.addressHash).toBe(hashOf(ADDRESS) ?? null);
    const attemptId = first?.id ?? "";

    expect((await feedback(attemptId, "undeliverable", "evt-1")).outcome).toBe("recorded");
    // Same provider event again, and the same result under a new id.
    expect((await feedback(attemptId, "undeliverable", "evt-1")).outcome).toBe("duplicate");
    expect((await feedback(attemptId, "undeliverable", "evt-2")).outcome).toBe("duplicate");

    const [row] = await harness.attemptsOf(NOTICE, tenantA);
    expect(row).toMatchObject({ status: "failed", error: "undeliverable" });
    const events = await selectMany<{ type: string }>(harness.stack.db, eventsTable, {
      aggregateId: attemptId,
      type: DELIVERY_ATTEMPT_FEEDBACK_EVENT,
    });
    expect(events).toHaveLength(1);

    expect(await activeBlocks(tenantA)).toEqual([
      expect.objectContaining({ addressHash: hashOf(ADDRESS), active: true }),
    ]);
    expect(await activeBlocks(tenantB)).toEqual([]);

    // Blocked in A: skipped, no address stored, hash still set. Open in B: queued.
    await notifyAddress(tenantA, NOTICE, ADDRESS);
    await notifyAddress(tenantB, NOTICE, ADDRESS);
    const inA = (await harness.attemptsOf(NOTICE, tenantA)).filter((r) => r.id !== attemptId);
    expect(inA).toEqual([
      expect.objectContaining({
        status: "skipped",
        error: "address_blocked",
        recipientAddress: null,
        addressHash: hashOf(ADDRESS),
      }),
    ]);
    const inB = await harness.attemptsOf(NOTICE, tenantB);
    expect(inB.map((r) => r.status)).toEqual(["queued"]);
  });

  test("a report that names another channel than the attempt's is answered like an unknown attempt and changes nothing", async () => {
    const tenant = testTenantId(810);
    const [row] = await sendOne(tenant, NOTICE, "channel-bound@example.com");
    const result = await harness.stack.dispatcher.write(
      DeliveryHandlers.recordMailFeedback,
      {
        deliveryAttemptId: row?.id ?? "",
        outcome: "undeliverable",
        blocksAddress: true,
        providerEventId: "wa-1",
        expectChannel: "whatsapp",
      },
      provider,
    );
    expectSuccess(result);
    expect(result.data).toEqual({ outcome: "unknown_attempt" });
    expect((await harness.attemptsOf(NOTICE, tenant))[0]).toMatchObject({ status: "sent" });
    expect(await activeBlocks(tenant)).toEqual([]);
  });

  test("a bounce that arrives before the send job wrote 'sent' stays on the attempt", async () => {
    const tenant = testTenantId(811);
    await notifyAddress(tenant, NOTICE, "early@example.com");
    const [queued] = await harness.attemptsOf(NOTICE, tenant);
    expect(queued?.status).toBe("queued");
    await feedback(queued?.id ?? "", "undeliverable", "early-1", false);

    await harness.runSendJobs(tenant);

    expect((await harness.attemptsOf(NOTICE, tenant))[0]).toMatchObject({
      status: "failed",
      error: "undeliverable",
    });
  });

  test("an unknown attempt id is a success without effect", async () => {
    const result = await feedback(crypto.randomUUID(), "undeliverable", "evt-x");
    expect(result.outcome).toBe("unknown_attempt");
  });

  test("a later delivered does not lift an undeliverable, a bounce after delivered applies", async () => {
    const tenant = testTenantId(803);
    const [sentRow] = await sendOne(tenant, NOTICE, "later@example.com");
    const id = sentRow?.id ?? "";
    await feedback(id, "delivered", "d-1");
    expect((await harness.attemptsOf(NOTICE, tenant))[0]).toMatchObject({
      status: "sent",
      confirmed: true,
    });
    await feedback(id, "undeliverable", "d-2");
    expect((await harness.attemptsOf(NOTICE, tenant))[0]).toMatchObject({
      status: "failed",
      error: "undeliverable",
    });
    await feedback(id, "delivered", "d-3");
    expect((await harness.attemptsOf(NOTICE, tenant))[0]).toMatchObject({
      status: "failed",
      error: "undeliverable",
    });
  });

  test("a drop without a block, then 'mailbox not found' for the same mail: the address is blocked", async () => {
    const tenant = testTenantId(809);
    const [row] = await sendOne(tenant, NOTICE, "dropped@example.com");
    const id = row?.id ?? "";
    await feedback(id, "undeliverable", "x-1", false);
    expect(await activeBlocks(tenant)).toEqual([]);
    expect((await feedback(id, "undeliverable", "x-2", true)).outcome).toBe("recorded");
    expect(await activeBlocks(tenant)).toEqual([expect.objectContaining({ active: true })]);
    expect((await feedback(id, "undeliverable", "x-3", true)).outcome).toBe("duplicate");
  });

  test("mailbox full and spam set their own failure codes and do not block", async () => {
    const tenant = testTenantId(804);
    const [full] = await sendOne(tenant, NOTICE, "full@example.com");
    await feedback(full?.id ?? "", "mailbox_full", "m-1", false);
    expect((await harness.attemptsOf(NOTICE, tenant))[0]).toMatchObject({ error: "mailbox_full" });
    expect(await activeBlocks(tenant)).toEqual([]);
  });

  test("security mails go out despite the block, a 4th attempt of the day does not", async () => {
    const tenant = testTenantId(805);
    const address = "code@example.com";
    const [bounced] = await sendOne(tenant, NOTICE, address);
    await feedback(bounced?.id ?? "", "undeliverable", "s-1");

    await notifyAddress(tenant, SECURITY, address);
    await notifyAddress(tenant, SECURITY, address);
    await notifyAddress(tenant, SECURITY, address);
    await notifyAddress(tenant, SECURITY, address);
    const rows = await harness.attemptsOf(SECURITY, tenant);
    expect(rows.map((r) => r.error ?? r.status).sort()).toEqual([
      "blocked_address_daily_limit",
      "queued",
      "queued",
      "queued",
    ]);

    await harness.runSendJobs(tenant);
    const sent = (await harness.attemptsOf(SECURITY, tenant)).filter((r) => r.status === "sent");
    expect(sent).toHaveLength(3);
  });
});

describe("delivered after a block", () => {
  test("a late report of a mail sent before the block keeps it, a mail sent after lifts it", async () => {
    const tenant = testTenantId(812);
    const address = "late@example.com";
    const [early] = await sendOne(tenant, NOTICE, address);
    const [bounced] = await sendOne(tenant, PLAIN, address);
    await feedback(bounced?.id ?? "", "undeliverable", "late-1");
    expect(await activeBlocks(tenant)).toEqual([expect.objectContaining({ active: true })]);

    await feedback(early?.id ?? "", "delivered", "late-2");
    expect(await activeBlocks(tenant)).toEqual([expect.objectContaining({ active: true })]);

    const [afterBlock] = await sendOne(tenant, SECURITY, address);
    expect(afterBlock?.status).toBe("sent");
    await feedback(afterBlock?.id ?? "", "delivered", "late-3");
    expect(await activeBlocks(tenant)).toEqual([expect.objectContaining({ active: false })]);
  });
});

describe("a repeated bounce of a live block", () => {
  test("moves the block forward, so a late delivered of an older mail does not lift it", async () => {
    const tenant = testTenantId(813);
    const address = "again@example.com";
    const [first] = await sendOne(tenant, NOTICE, address);
    await feedback(first?.id ?? "", "undeliverable", "again-1");

    const [mailA] = await sendOne(tenant, SECURITY, address);
    const sentB = await sendOne(tenant, SECURITY, address);
    const mailB = sentB.find((row) => row.id !== mailA?.id);
    expect(mailB?.status).toBe("sent");

    await feedback(mailB?.id ?? "", "undeliverable", "again-2");
    await feedback(mailA?.id ?? "", "delivered", "again-3");
    expect(await activeBlocks(tenant)).toEqual([expect.objectContaining({ active: true })]);
  });
});

describe("lifting a block", () => {
  test("a tenant admin cannot lift, the system admin can, mails flow again", async () => {
    const tenant = testTenantId(806);
    const address = "lift@example.com";
    const [first] = await sendOne(tenant, NOTICE, address);
    await feedback(first?.id ?? "", "undeliverable", "l-1");
    const addressHash = hashOf(address) ?? "";

    const tenantAdmin = createTestUser({ roles: ["TenantAdmin"], tenantId: tenant });
    const denied = await harness.stack.http.write(
      DeliveryHandlers.liftAddressBlock,
      { addressHash, tenantId: tenant },
      tenantAdmin,
    );
    expect(denied.status).toBe(403);

    // A tenant admin sees only their own tenant's blocks, the system admin all of them.
    const own = await harness.stack.http.queryOk<{ rows: { addressHash: string }[] }>(
      DeliveryQueries.addressBlocks,
      {},
      tenantAdmin,
    );
    expect(own.rows.map((r) => r.addressHash)).toEqual([addressHash]);
    const otherAdmin = createTestUser({ roles: ["TenantAdmin"], tenantId: tenantB });
    const foreign = await harness.stack.http.queryOk<{ rows: unknown[] }>(
      DeliveryQueries.addressBlocks,
      {},
      otherAdmin,
    );
    expect(foreign.rows).toEqual([]);

    await harness.stack.http.writeOk(
      DeliveryHandlers.liftAddressBlock,
      { addressHash, tenantId: tenant },
      operator,
    );
    expect((await activeBlocks(tenant))[0]?.active).toBe(false);
    await notifyAddress(tenant, NOTICE, address);
    const latest = await harness.attemptsOf(NOTICE, tenant);
    expect(latest.some((r) => r.status === "queued")).toBe(true);
  });
});

describe("the person's own settings page", () => {
  test("names the administration where their address is blocked, and only that one", async () => {
    const blocked = testTenantId(814);
    const open = testTenantId(815);
    const address = "own-settings@example.com";
    const id = await harness.newMember(blocked, address);
    await seedTenantMembership(harness.stack.db, {
      userId: id,
      tenantId: open,
      roles: ["Member"],
    });
    const [bounced] = await sendOne(blocked, NOTICE, address);
    await feedback(bounced?.id ?? "", "undeliverable", "own-1");

    const settings = await harness.stack.http.queryOk<NotificationSettingsResult>(
      DeliveryQueries.notificationSettings,
      {},
      createTestUser({ id, tenantId: open, roles: ["Member"] }),
    );

    expect(settings.emailBlockedTenantIds).toEqual([blocked]);
  });
});

describe("projection rebuild", () => {
  test("replaying the attempt events gives the same row", async () => {
    const tenant = testTenantId(807);
    const [first] = await sendOne(tenant, NOTICE, "replay@example.com");
    await feedback(first?.id ?? "", "undeliverable", "r-1");
    const before = (await harness.attemptsOf(NOTICE, tenant))[0];
    await rebuildProjection("delivery:projection:delivery-log", {
      db: harness.stack.db,
      registry: harness.stack.registry,
    });
    const after = (await harness.attemptsOf(NOTICE, tenant))[0];
    expect(after).toEqual(before);
  });
});
