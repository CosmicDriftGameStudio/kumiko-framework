// A hold pauses queued mails: waiting mail goes out after release with "send", is dropped after
// "discard", and expires on its own. Security mails are never held.

import { afterAll, afterEach, beforeAll, describe, expect, setSystemTime, test } from "bun:test";
import { SYSTEM_TENANT_ID } from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { DeliveryHandlers, DeliveryQueries } from "../constants.ts";
import {
  type FeedbackHarness,
  NOTICE,
  notifyMember,
  PLAIN,
  SECURITY,
  sentMails,
  setupFeedbackHarness,
} from "./address-feedback-harness.ts";

const operator = createTestUser({ roles: ["SystemAdmin"], tenantId: SYSTEM_TENANT_ID });
const TEN_MINUTES = 10 * 60 * 1000;

let harness: FeedbackHarness;
let counter = 0;

beforeAll(async () => {
  harness = await setupFeedbackHarness();
});
afterAll(async () => {
  await harness.stack.cleanup();
});
afterEach(() => setSystemTime());

// A fresh tenant per test keeps holds of other tests (which name their tenant) out of the way.
async function scenario() {
  counter += 1;
  const tenant = testTenantId(830 + counter);
  const userId = await harness.newMember(tenant, `hold-${counter}@example.com`);
  sentMails.length = 0;
  harness.delays.length = 0;
  return { tenant, userId };
}

function hold(body: Record<string, unknown>) {
  return harness.stack.http.writeOk<{ id: string; waiting: number }>(
    DeliveryHandlers.holdDelivery,
    { reason: "Provider incident", ...body },
    operator,
  );
}

const release = (id: string, mode: "send" | "discard") =>
  harness.stack.http.writeOk(DeliveryHandlers.releaseHold, { id, mode }, operator);

const attempt = async (tenant: ReturnType<typeof testTenantId>, type: string) =>
  (await harness.attemptsOf(type, tenant))[0];

describe("hold", () => {
  test("needs at least one scope or everything", async () => {
    const res = await harness.stack.http.write(
      DeliveryHandlers.holdDelivery,
      { reason: "Provider incident" },
      operator,
    );
    expect(res.status).toBe(422);
  });

  test("only a system admin may hold", async () => {
    const res = await harness.stack.http.write(
      DeliveryHandlers.holdDelivery,
      { everything: true, reason: "Provider incident" },
      createTestUser({ roles: ["TenantAdmin"] }),
    );
    expect(res.status).toBe(403);
  });

  test("held then released with send: exactly one mail, 'held' shown once meanwhile", async () => {
    const { tenant, userId } = await scenario();
    const { id } = await hold({ heldTenantId: tenant });
    await notifyMember(harness, tenant, NOTICE, userId);

    await harness.runSendJobs(tenant);
    await harness.runSendJobs(tenant);
    expect(sentMails).toHaveLength(0);
    expect(harness.delays.every((d) => d <= TEN_MINUTES)).toBe(true);
    expect(await attempt(tenant, NOTICE)).toMatchObject({ status: "queued", error: "held" });

    const listed = await harness.stack.http.queryOk<{ rows: { id: string; waiting: number }[] }>(
      DeliveryQueries.holds,
      {},
      operator,
    );
    expect(listed.rows.find((row) => row.id === id)?.waiting).toBe(1);

    await release(id, "send");
    await harness.runSendJobs(tenant);
    await harness.runSendJobs(tenant);
    expect(sentMails).toHaveLength(1);
    expect(await attempt(tenant, NOTICE)).toMatchObject({ status: "sent" });
  });

  test("held and expired meanwhile: no mail, ends as expired", async () => {
    const { tenant, userId } = await scenario();
    const { id } = await hold({ heldTenantId: tenant });
    await notifyMember(harness, tenant, NOTICE, userId);
    await harness.runSendJobs(tenant);
    await release(id, "send");

    setSystemTime(new Date(Date.now() + 2 * 60 * 60 * 1000));
    await harness.runSendJobs(tenant);
    expect(sentMails).toHaveLength(0);
    expect(await attempt(tenant, NOTICE)).toMatchObject({ status: "skipped", error: "expired" });
  });

  test("released with discard: the waiting mail is dropped, a new one goes out", async () => {
    const { tenant, userId } = await scenario();
    const { id } = await hold({ heldTenantId: tenant });
    await notifyMember(harness, tenant, NOTICE, userId);
    await harness.runSendJobs(tenant);
    await release(id, "discard");
    await harness.runSendJobs(tenant);
    expect(sentMails).toHaveLength(0);
    expect(await attempt(tenant, NOTICE)).toMatchObject({ status: "skipped", error: "held" });

    await notifyMember(harness, tenant, NOTICE, userId);
    await harness.runSendJobs(tenant);
    expect(sentMails).toHaveLength(1);
  });

  test("discard also drops a message type without a catalog entry", async () => {
    const { tenant, userId } = await scenario();
    const { id } = await hold({ heldTenantId: tenant, notificationType: PLAIN });
    await notifyMember(harness, tenant, PLAIN, userId);
    await harness.runSendJobs(tenant);
    await release(id, "discard");
    await harness.runSendJobs(tenant);
    expect(sentMails).toHaveLength(0);
    expect(await attempt(tenant, PLAIN)).toMatchObject({ status: "skipped", error: "held" });
  });

  test.each([
    { heldTenantId: "acme" },
    { channel: "e-mail" },
    { channel: "inApp" },
    { notificationType: "fb:notify:nonsense" },
    { notificationType: SECURITY },
  ])("refuses a target that would hold nothing: %p", async (target) => {
    const res = await harness.stack.http.write(
      DeliveryHandlers.holdDelivery,
      { reason: "Provider incident", ...target },
      operator,
    );
    expect(res.status).toBe(400);
  });

  test("a security mail goes out despite an active hold of everything", async () => {
    const { tenant, userId } = await scenario();
    const { id } = await hold({ everything: true });
    await notifyMember(harness, tenant, SECURITY, userId);
    await harness.runSendJobs(tenant);
    expect(sentMails).toHaveLength(1);
    await release(id, "discard");
  });

  test("everything wins over a tenant chosen before it was switched on", async () => {
    const { tenant, userId } = await scenario();
    const { id } = await hold({ everything: true, heldTenantId: testTenantId(829) });
    await notifyMember(harness, tenant, NOTICE, userId);
    await harness.runSendJobs(tenant);
    expect(sentMails).toHaveLength(0);
    await release(id, "send");
  });

  test("a hold of another tenant does not touch this one", async () => {
    const { tenant, userId } = await scenario();
    const { id } = await hold({ heldTenantId: testTenantId(999) });
    await notifyMember(harness, tenant, NOTICE, userId);
    await harness.runSendJobs(tenant);
    expect(sentMails).toHaveLength(1);
    await release(id, "discard");
  });

  test("releasing twice is refused", async () => {
    const { id } = await hold({ heldTenantId: testTenantId(998) });
    await release(id, "send");
    const again = await harness.stack.http.write(
      DeliveryHandlers.releaseHold,
      { id, mode: "send" },
      operator,
    );
    expect(again.status).toBe(422);
  });

  test("the list says who set and who released a hold", async () => {
    const setter = createTestUser({ id: 61, roles: ["SystemAdmin"], tenantId: SYSTEM_TENANT_ID });
    const releaser = createTestUser({ id: 62, roles: ["SystemAdmin"], tenantId: SYSTEM_TENANT_ID });
    const { id } = await harness.stack.http.writeOk<{ id: string }>(
      DeliveryHandlers.holdDelivery,
      { reason: "Provider incident", heldTenantId: testTenantId(997) },
      setter,
    );
    await harness.stack.http.writeOk(
      DeliveryHandlers.releaseHold,
      { id, mode: "discard" },
      releaser,
    );

    const listed = await harness.stack.http.queryOk<{
      rows: { id: string; setByUserId: string | null; releasedByUserId: string | null }[];
    }>(DeliveryQueries.holds, {}, operator);
    const row = listed.rows.find((r) => r.id === id);
    expect(row?.setByUserId).toBe(setter.id);
    expect(row?.releasedByUserId).toBe(releaser.id);
    expect(setter.id).not.toBe(releaser.id);
  });

  test("an old active hold stays listed behind more released ones than the history shows", async () => {
    const active = await hold({ heldTenantId: testTenantId(995) });
    for (let index = 0; index < 201; index += 1) {
      const released = await hold({ heldTenantId: testTenantId(996) });
      await release(released.id, "discard");
    }

    const listed = await harness.stack.http.queryOk<{ rows: { id: string; state: string }[] }>(
      DeliveryQueries.holds,
      {},
      operator,
    );
    expect(listed.rows.map((row) => row.id)).toContain(active.id);
    expect(listed.rows.filter((row) => row.state !== "active")).toHaveLength(200);
    await release(active.id, "discard");
  });

  test("the hold form offers only what a hold can stop", async () => {
    const options = (kind: "message" | "channel") =>
      harness.stack.http.queryOk<{ rows: { value: string; label: string }[] }>(
        DeliveryQueries.holdOptions,
        { kind },
        operator,
      );
    const messages = (await options("message")).rows.map((row) => row.value);
    expect(messages).toContain(NOTICE);
    expect(messages).not.toContain(SECURITY);
    const channels = (await options("channel")).rows.map((row) => row.value);
    expect(channels).toContain("email");
    expect(channels).not.toContain("inApp");
  });
});
