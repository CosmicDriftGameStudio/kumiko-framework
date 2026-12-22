// An occasion that falls away is withdrawn by its subjectKey: what waits for it is not sent, also
// the mail "only if unread", while a message queued for the same key afterwards goes out.

import { afterAll, afterEach, beforeAll, describe, expect, setSystemTime, test } from "bun:test";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { createSystemUser, type TenantId } from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { seedTenant, seedTenantMembership } from "../../tenant/seeding.ts";
import { seedUser } from "../../user/seeding.ts";
import { DeliveryHandlers, DeliveryJobs } from "../constants.ts";
import { WHEN_UNREAD_WAIT_MS } from "../effective-delivery-mode.ts";
import { deliverySendJob } from "../jobs.ts";
import {
  deliveryAbsencesTable,
  deliveryAttemptsTable,
  deliveryWithdrawalsTable,
} from "../tables.ts";
import { createDeliveryJobContext } from "./delivery-job-context.ts";
import {
  lastOutageMailAttempt,
  mailsSent,
  notifyAndQueueOutageMail,
  OUTAGE,
  type OutageTarget,
  outageCipher,
  type QueuedOutageStack,
  queuedJobs,
  sentCallIds,
  setupQueuedOutageStack,
} from "./queued-outage-harness.ts";

const tenantId: TenantId = testTenantId(881);
const otherTenantId: TenantId = testTenantId(882);
const SUBJECT = "printer-3-down";

let outage: QueuedOutageStack;
let counter = 0;

const jobContext = (jobTenantId: TenantId) =>
  createDeliveryJobContext({ stack: outage.stack, tenantId: jobTenantId, cipher: outageCipher });

beforeAll(async () => {
  outage = await setupQueuedOutageStack();
  for (const id of [tenantId, otherTenantId]) {
    await seedTenant(outage.stack.db, { id, key: `t-${id}`, name: "Tenant" });
  }
});

afterAll(async () => {
  await outage.stack.cleanup();
});

afterEach(() => setSystemTime());

async function member(mode?: "when-unread"): Promise<string> {
  counter += 1;
  const { id } = await seedUser(outage.stack.db, {
    email: `withdraw-${counter}@example.com`,
    displayName: `Withdraw ${counter}`,
    passwordHash: "x",
    emailVerified: true,
  });
  await seedTenantMembership(outage.stack.db, { userId: id, tenantId, roles: ["Member"] });
  if (mode !== undefined) {
    await outage.stack.http.writeOk(
      "delivery:write:set-preference",
      { notificationType: OUTAGE, channel: "email", mode },
      createTestUser({ id, tenantId }),
    );
  }
  return id;
}

function notifyAndQueueMail(
  target: OutageTarget,
  options: { readonly subjectKey?: string; readonly inTenant?: TenantId } = {},
): Promise<Record<string, unknown>> {
  return notifyAndQueueOutageMail(
    outage.service,
    options.inTenant ?? tenantId,
    target,
    options.subjectKey,
  );
}

async function withdraw(subjectKey: string, inTenant: TenantId = tenantId): Promise<void> {
  await outage.stack.http.writeOk(
    "withdraw-probe:write:resolve",
    { subjectKey },
    createTestUser({ id: 90, roles: ["User"], tenantId: inTenant }),
  );
}

async function withdrawalRowCount(subjectKey: string): Promise<number> {
  const rows = await selectMany(outage.stack.db, deliveryWithdrawalsTable, {
    tenantId,
    subjectKey,
  });
  return rows.length;
}

const lastMailAttempt = (inTenant: TenantId = tenantId) =>
  lastOutageMailAttempt(outage.stack, inTenant);

describe("withdrawing an occasion", () => {
  test("a queued send hands the channel the id of its notify call", async () => {
    const userId = await member();
    const payload = await notifyAndQueueOutageMail(outage.service, tenantId, { to: userId });
    await deliverySendJob(payload, jobContext(tenantId));
    expect(payload["notifyCallId"]).toEqual(expect.any(String));
    expect(sentCallIds.at(-1)).toBe(String(payload["notifyCallId"]));
  });

  test("a waiting mail is not sent and the log says withdrawn", async () => {
    const userId = await member();
    const payload = await notifyAndQueueMail({ to: userId }, { subjectKey: SUBJECT });
    expect(payload["subjectKey"]).toBe(SUBJECT);

    await withdraw(SUBJECT);
    await deliverySendJob(payload, jobContext(tenantId));

    expect(mailsSent).toEqual([]);
    expect(await lastMailAttempt()).toBe("skipped:withdrawn");
  });

  test("the mail only if unread is dropped after the wait, as withdrawn and not as already read", async () => {
    const userId = await member("when-unread");
    const payload = await notifyAndQueueMail({ to: userId }, { subjectKey: SUBJECT });

    await withdraw(SUBJECT);
    setSystemTime(new Date(Date.now() + WHEN_UNREAD_WAIT_MS + 60_000));
    await deliverySendJob(payload, jobContext(tenantId));

    expect(mailsSent).toEqual([]);
    expect(await lastMailAttempt()).toBe("skipped:withdrawn");
  });

  test("a recipient queued after the withdrawal of a running call is not sent", async () => {
    const userId = await member();
    const payload = await notifyAndQueueMail({ to: userId }, { subjectKey: SUBJECT });
    expect(payload["notifiedAt"]).toEqual(expect.any(Number));

    await withdraw(SUBJECT);
    await deliverySendJob({ ...payload, queuedAt: Date.now() + 60_000 }, jobContext(tenantId));

    expect(mailsSent).toEqual([]);
    expect(await lastMailAttempt()).toBe("skipped:withdrawn");
  });

  test("a message queued for the same key after the withdrawal goes out", async () => {
    const userId = await member();
    await withdraw(SUBJECT);

    setSystemTime(new Date(Date.now() + 60_000));
    const payload = await notifyAndQueueMail({ to: userId }, { subjectKey: SUBJECT });
    await deliverySendJob(payload, jobContext(tenantId));

    expect(mailsSent).toEqual([`${userId}@mail.test`]);
    expect(await lastMailAttempt()).toBe("sent");
  });

  test("an address without an account is withdrawn like a member", async () => {
    const address = "reader@subscribers.example";
    const payload = await notifyAndQueueMail(
      { route: { email: address } },
      { subjectKey: SUBJECT },
    );

    await withdraw(SUBJECT);
    await deliverySendJob(payload, jobContext(tenantId));

    expect(mailsSent).toEqual([]);
    expect(await lastMailAttempt()).toBe("skipped:withdrawn");
  });

  test("another tenant with the same key keeps its mail", async () => {
    const address = "reader@other-tenant.example";
    const payload = await notifyAndQueueMail(
      { route: { email: address } },
      { subjectKey: SUBJECT, inTenant: otherTenantId },
    );

    await withdraw(SUBJECT, tenantId);
    await deliverySendJob(payload, jobContext(otherTenantId));

    expect(mailsSent).toEqual([address]);
    expect(await lastMailAttempt(otherTenantId)).toBe("sent");
  });

  test("a message without a subjectKey is not touched", async () => {
    const address = "reader@no-key.example";
    const payload = await notifyAndQueueMail({ route: { email: address } });
    expect(payload["subjectKey"]).toBeUndefined();

    await withdraw(SUBJECT);
    await deliverySendJob(payload, jobContext(tenantId));

    expect(mailsSent).toEqual([address]);
    expect(await lastMailAttempt()).toBe("sent");
  });

  test("a subjectKey over 200 characters is refused when sending", async () => {
    await expect(
      outage.service.notify(
        OUTAGE,
        { route: { email: "long@key.example" }, subjectKey: "k".repeat(201) },
        createSystemUser(tenantId),
        tenantId,
      ),
    ).rejects.toThrow();
  });

  test("two withdrawals of a new key at the same time both succeed", async () => {
    await Promise.all([withdraw("race-new-key"), withdraw("race-new-key")]);
    expect(await withdrawalRowCount("race-new-key")).toBe(1);
  });

  test("two withdrawals of an existing key at the same time both succeed", async () => {
    await withdraw("race-existing-key");
    await Promise.all([withdraw("race-existing-key"), withdraw("race-existing-key")]);
    expect(await withdrawalRowCount("race-existing-key")).toBe(1);
  });
});

describe("ending a substitution", () => {
  const leader = () => createTestUser({ id: 91, tenantId, roles: ["TenantAdmin"] });

  async function statusOf(recipientId: string): Promise<string | undefined> {
    const [row] = await selectMany<{ status: string; error: string | null }>(
      outage.stack.db,
      deliveryAttemptsTable,
      { tenantId, recipientId, channel: "email" },
    );
    return row === undefined ? undefined : `${row.status}:${row.error}`;
  }

  async function copyWaitingFor(mode?: "when-unread"): Promise<{
    readonly payload: Record<string, unknown>;
    readonly ben: string;
  }> {
    const anna = await member();
    const ben = await member(mode);
    setSystemTime(new Date("2026-12-20T12:00:00Z"));
    await outage.stack.http.writeOk(
      DeliveryHandlers.createAbsence,
      { userId: anna, substituteUserId: ben, startsOn: "2026-12-20", endsOn: "2026-12-31" },
      leader(),
    );
    await notifyAndQueueMail({ to: anna });
    const copy = queuedJobs.find(
      (entry) =>
        entry.name === DeliveryJobs.send &&
        entry.payload["channelName"] === "email" &&
        entry.payload["recipientId"] === ben,
    );
    if (copy === undefined) throw new Error("no copy was queued for the substitute");
    setSystemTime(new Date("2026-12-20T13:00:00Z"));
    const [absence] = await selectMany<{ id: string }>(outage.stack.db, deliveryAbsencesTable, {
      tenantId,
      userId: anna,
    });
    await outage.stack.http.writeOk(DeliveryHandlers.endAbsence, { id: absence?.id }, leader());
    return { payload: copy.payload, ben };
  }

  test("the copy that already waits is not sent and the log says withdrawn", async () => {
    const { payload, ben } = await copyWaitingFor();
    mailsSent.length = 0;
    await deliverySendJob(payload, jobContext(tenantId));

    expect(mailsSent).toEqual([]);
    expect(await statusOf(ben)).toBe("skipped:withdrawn");
  });

  test("the copy only if unread is dropped after the wait as withdrawn", async () => {
    const { payload, ben } = await copyWaitingFor("when-unread");
    mailsSent.length = 0;
    setSystemTime(new Date(Date.now() + WHEN_UNREAD_WAIT_MS + 60_000));
    await deliverySendJob(payload, jobContext(tenantId));

    expect(mailsSent).toEqual([]);
    expect(await statusOf(ben)).toBe("skipped:withdrawn");
  });

  async function enter(userId: string, ben: string, startsOn: string, endsOn: string) {
    await outage.stack.http.writeOk(
      DeliveryHandlers.createAbsence,
      { userId, substituteUserId: ben, startsOn, endsOn },
      leader(),
    );
  }

  async function end(userId: string, startsOn: string): Promise<void> {
    const [absence] = await selectMany<{ id: string }>(outage.stack.db, deliveryAbsencesTable, {
      tenantId,
      userId,
      startsOn,
    });
    await outage.stack.http.writeOk(DeliveryHandlers.endAbsence, { id: absence?.id }, leader());
  }

  function copyFor(ben: string): Record<string, unknown> {
    const copy = queuedJobs.find(
      (entry) =>
        entry.name === DeliveryJobs.send &&
        entry.payload["channelName"] === "email" &&
        entry.payload["recipientId"] === ben,
    );
    if (copy === undefined) throw new Error("no copy was queued for the substitute");
    return copy.payload;
  }

  test("ending a later substitution of the same two people leaves the waiting copy alone", async () => {
    const anna = await member();
    const ben = await member();
    setSystemTime(new Date("2026-12-20T12:00:00Z"));
    await enter(anna, ben, "2026-12-20", "2026-12-31");
    await enter(anna, ben, "2027-02-01", "2027-02-10");
    await notifyAndQueueMail({ to: anna });
    const copy = copyFor(ben);
    setSystemTime(new Date("2026-12-20T13:00:00Z"));
    await end(anna, "2027-02-01");
    mailsSent.length = 0;
    await deliverySendJob(copy, jobContext(tenantId));

    expect(mailsSent).toEqual([`${ben}@mail.test`]);
  });

  test("a copy shared by two absent people is only dropped once both substitutions ended", async () => {
    const anna = await member();
    const carl = await member();
    const ben = await member();
    setSystemTime(new Date("2026-12-20T12:00:00Z"));
    await enter(anna, ben, "2026-12-20", "2026-12-31");
    await enter(carl, ben, "2026-12-20", "2026-12-31");
    await notifyAndQueueMail({ to: [anna, carl] });
    const first = copyFor(ben);
    setSystemTime(new Date("2026-12-20T13:00:00Z"));
    await end(anna, "2026-12-20");
    mailsSent.length = 0;
    await deliverySendJob(first, jobContext(tenantId));
    expect(mailsSent).toEqual([`${ben}@mail.test`]);

    queuedJobs.length = 0;
    await enter(anna, ben, "2026-12-20", "2026-12-31");
    await notifyAndQueueMail({ to: [anna, carl] });
    const second = copyFor(ben);
    setSystemTime(new Date("2026-12-20T14:00:00Z"));
    for (const absent of [anna, carl]) {
      const [running] = await selectMany<{ id: string }>(outage.stack.db, deliveryAbsencesTable, {
        tenantId,
        userId: absent,
        cancelledAt: null,
      });
      await outage.stack.http.writeOk(DeliveryHandlers.endAbsence, { id: running?.id }, leader());
    }
    mailsSent.length = 0;
    await deliverySendJob(second, jobContext(tenantId));
    expect(mailsSent).toEqual([]);
  });
});
