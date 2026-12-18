// An occasion that falls away is withdrawn by its subjectKey: what waits for it is not sent, also
// the mail "only if unread", while a message queued for the same key afterwards goes out.

import { afterAll, afterEach, beforeAll, describe, expect, setSystemTime, test } from "bun:test";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { createSystemUser, type TenantId } from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { seedTenant, seedTenantMembership } from "../../tenant/seeding.ts";
import { seedUser } from "../../user/seeding.ts";
import { WHEN_UNREAD_WAIT_MS } from "../effective-delivery-mode.ts";
import { deliverySendJob } from "../jobs.ts";
import { deliveryWithdrawalsTable } from "../tables.ts";
import { createDeliveryJobContext } from "./delivery-job-context.ts";
import {
  lastOutageMailAttempt,
  mailsSent,
  notifyAndQueueOutageMail,
  OUTAGE,
  type OutageTarget,
  outageCipher,
  type QueuedOutageStack,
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
