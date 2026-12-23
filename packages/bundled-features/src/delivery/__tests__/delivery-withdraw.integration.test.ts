// An occasion that falls away is withdrawn by its subjectKey: what waits for it is not sent, also
// the mail "only if unread", while a message queued for the same key afterwards goes out.

import { afterAll, afterEach, beforeAll, describe, expect, setSystemTime, test } from "bun:test";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { createSystemUser, type TenantId } from "@cosmicdrift/kumiko-framework/engine";
import { colleagueOf } from "@cosmicdrift/kumiko-testing/helpers";
import { type Account, storedAccount, storedTenant } from "../../__tests__/account-stage.ts";
import { inAppChannel } from "../../channel-in-app/in-app-channel.ts";
import { inAppMessagesTable } from "../../channel-in-app/tables.ts";
import { buildChannelContext } from "../channel-context.ts";
import { DeliveryJobs } from "../constants.ts";
import { collectChannels, createDeliveryService } from "../delivery-service.ts";
import { WHEN_UNREAD_WAIT_MS } from "../effective-delivery-mode.ts";
import { deliverySendJob } from "../jobs.ts";
import { deliveryAttemptsTable, deliveryWithdrawalsTable } from "../tables.ts";
import { createDeliveryJobContext } from "./delivery-job-context.ts";
import {
  type AttemptRow,
  chooseMode,
  endAbsence,
  enterAbsence,
  operator,
  outcomeOfAttempt,
} from "./delivery-stage.ts";
import {
  mailHooks,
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

const SUBJECT = "printer-3-down";
const data = { title: "Printer down", body: "Printer 3 does not answer" };

let outage: QueuedOutageStack;
beforeAll(async () => {
  outage = await setupQueuedOutageStack();
});
afterAll(() => outage.stack.cleanup());
afterEach(() => {
  setSystemTime();
  mailHooks.afterSend = undefined;
  mailHooks.addressless = undefined;
  mailsSent.length = 0;
});

const newTenant = () => storedTenant(outage.stack);
const memberOf = (tenantId: TenantId) =>
  storedAccount(outage.stack, { roles: ["Member"], tenants: [tenantId] });
async function memberIfUnread(tenantId: TenantId): Promise<Account> {
  const person = await memberOf(tenantId);
  expect((await chooseMode(outage.stack, person, OUTAGE, "when-unread")).ok).toBe(true);
  return person;
}
const mailTo = ({ id }: Account) => `${id}@mail.test`;

const queueMail = (tenantId: TenantId, target: OutageTarget, subjectKey?: string) =>
  notifyAndQueueOutageMail(outage.service, tenantId, target, subjectKey);
const runMail = (tenantId: TenantId, payload: Record<string, unknown>) =>
  deliverySendJob(
    payload,
    createDeliveryJobContext({ stack: outage.stack, tenantId, cipher: outageCipher }),
  );
const withdraw = (tenantId: TenantId, subjectKey: string) =>
  outage.stack.http.writeOk(
    "withdraw-probe:write:resolve",
    { subjectKey },
    colleagueOf({ ...operator, tenantId }, ["User"]),
  );
const minutesFromNow = (minutes: number) => new Date(Date.now() + minutes * 60_000);
const afterTheWait = () => new Date(Date.now() + WHEN_UNREAD_WAIT_MS + 60_000);

/** What the log says about the mails of the tenant, or of one person in it. */
const logOf = async (tenantId: TenantId, recipientId?: string) =>
  (
    await selectMany<AttemptRow>(outage.stack.db, deliveryAttemptsTable, {
      notificationType: OUTAGE,
      channel: "email",
      tenantId,
      ...(recipientId !== undefined && { recipientId }),
    })
  ).map(outcomeOfAttempt);

describe("withdrawing an occasion", () => {
  test("a queued send hands the channel the id of its notify call", async () => {
    const tenantId = await newTenant();
    const payload = await queueMail(tenantId, { to: (await memberOf(tenantId)).id });
    await runMail(tenantId, payload);
    expect(payload["notifyCallId"]).toEqual(expect.any(String));
    expect(sentCallIds.at(-1)).toBe(String(payload["notifyCallId"]));
  });

  test("a waiting mail is not sent and the log says withdrawn", async () => {
    const tenantId = await newTenant();
    const payload = await queueMail(tenantId, { to: (await memberOf(tenantId)).id }, SUBJECT);
    expect(payload["subjectKey"]).toBe(SUBJECT);
    await withdraw(tenantId, SUBJECT);
    await runMail(tenantId, payload);
    expect(mailsSent).toEqual([]);
    expect(await logOf(tenantId)).toEqual(["skipped:withdrawn"]);
  });

  test("the mail only if unread is dropped after the wait, as withdrawn and not as already read", async () => {
    const tenantId = await newTenant();
    const payload = await queueMail(tenantId, { to: (await memberIfUnread(tenantId)).id }, SUBJECT);
    await withdraw(tenantId, SUBJECT);
    setSystemTime(afterTheWait());
    await runMail(tenantId, payload);
    expect(mailsSent).toEqual([]);
    expect(await logOf(tenantId)).toEqual(["skipped:withdrawn"]);
  });

  test("a recipient queued after the withdrawal of a running call is not sent", async () => {
    const tenantId = await newTenant();
    const payload = await queueMail(tenantId, { to: (await memberOf(tenantId)).id }, SUBJECT);
    expect(payload["notifiedAt"]).toEqual(expect.any(Number));
    await withdraw(tenantId, SUBJECT);
    await runMail(tenantId, { ...payload, queuedAt: minutesFromNow(1).getTime() });
    expect(mailsSent).toEqual([]);
    expect(await logOf(tenantId)).toEqual(["skipped:withdrawn"]);
  });

  test("a message queued for the same key after the withdrawal goes out", async () => {
    const tenantId = await newTenant();
    const person = await memberOf(tenantId);
    await withdraw(tenantId, SUBJECT);
    setSystemTime(minutesFromNow(1));
    await runMail(tenantId, await queueMail(tenantId, { to: person.id }, SUBJECT));
    expect(mailsSent).toEqual([mailTo(person)]);
    expect(await logOf(tenantId)).toEqual(["sent"]);
  });

  test("an address without an account is withdrawn too, but not in another tenant with the same key", async () => {
    const withdrawn = await newTenant();
    const other = await newTenant();
    const route = { email: "reader@subscribers.example" };
    const otherRoute = { email: "reader@other-tenant.example" };
    const payload = await queueMail(withdrawn, { route }, SUBJECT);
    const otherPayload = await queueMail(other, { route: otherRoute }, SUBJECT);
    await withdraw(withdrawn, SUBJECT);
    await runMail(withdrawn, payload);
    await runMail(other, otherPayload);
    expect(mailsSent).toEqual([otherRoute.email]);
    expect(await logOf(withdrawn)).toEqual(["skipped:withdrawn"]);
    expect(await logOf(other)).toEqual(["sent"]);
  });

  test("a message without a subjectKey is not touched", async () => {
    const tenantId = await newTenant();
    const payload = await queueMail(tenantId, { route: { email: "reader@no-key.example" } });
    expect(payload["subjectKey"]).toBeUndefined();
    await withdraw(tenantId, SUBJECT);
    await runMail(tenantId, payload);
    expect(mailsSent).toEqual(["reader@no-key.example"]);
    expect(await logOf(tenantId)).toEqual(["sent"]);
  });

  test("a subjectKey over 200 characters is refused when sending", async () => {
    const tenantId = await newTenant();
    const message = { route: { email: "long@key.example" }, subjectKey: "k".repeat(201) };
    await expect(
      outage.service.notify(OUTAGE, message, createSystemUser(tenantId), tenantId),
    ).rejects.toThrow();
  });

  test("two withdrawals of a key at the same time both succeed, for a new and an existing key", async () => {
    const tenantId = await newTenant();
    const rows = () =>
      selectMany(outage.stack.db, deliveryWithdrawalsTable, { tenantId, subjectKey: SUBJECT });
    await Promise.all([withdraw(tenantId, SUBJECT), withdraw(tenantId, SUBJECT)]);
    expect(await rows()).toHaveLength(1);
    await Promise.all([withdraw(tenantId, SUBJECT), withdraw(tenantId, SUBJECT)]);
    expect(await rows()).toHaveLength(1);
  });
});

describe("ending a substitution", () => {
  const NOON = new Date("2026-12-20T12:00:00Z");
  const hoursAfterNoon = (hours: number) => new Date(NOON.getTime() + hours * 3_600_000);

  const substituteThisYear = (absent: Account, substitute: Account, at?: Date) =>
    enterAbsence(outage.stack, absent, substitute, "2026-12-20", "2026-12-31", at);

  /** Notifies the absent people; answers with the mail job of the copy for their substitute. */
  async function queueCopy(absent: readonly Account[], substitute: Account) {
    await queueMail(substitute.tenantId, { to: absent.map((person) => person.id) });
    const copy = queuedJobs.find(
      ({ name, payload }) =>
        name === DeliveryJobs.send &&
        payload["channelName"] === "email" &&
        payload["recipientId"] === substitute.id,
    );
    if (copy === undefined) throw new Error("no copy was queued for the substitute");
    return copy.payload;
  }

  test.each([
    ["that already waits is not sent", memberOf, () => hoursAfterNoon(1)],
    ["only if unread is dropped after the wait", memberIfUnread, afterTheWait],
  ])("the copy %s and the log says withdrawn", async (_name, substituteOf, runAt) => {
    const tenantId = await newTenant();
    const anna = await memberOf(tenantId);
    const ben = await substituteOf(tenantId);
    await substituteThisYear(anna, ben, NOON);
    const copy = await queueCopy([anna], ben);
    setSystemTime(hoursAfterNoon(1));
    await endAbsence(outage.stack, anna);
    setSystemTime(runAt());
    await runMail(tenantId, copy);
    expect(mailsSent).toEqual([]);
    expect(await logOf(tenantId, ben.id)).toEqual(["skipped:withdrawn"]);
  });

  test("ending a later substitution of the same two people leaves the waiting copy alone", async () => {
    const tenantId = await newTenant();
    const anna = await memberOf(tenantId);
    const ben = await memberOf(tenantId);
    await substituteThisYear(anna, ben, NOON);
    await enterAbsence(outage.stack, anna, ben, "2027-02-01", "2027-02-10");
    const copy = await queueCopy([anna], ben);
    setSystemTime(hoursAfterNoon(1));
    await endAbsence(outage.stack, anna, "2027-02-01");
    await runMail(tenantId, copy);
    expect(mailsSent).toEqual([mailTo(ben)]);
  });

  test("a copy shared by two absent people is only dropped once both substitutions ended", async () => {
    const tenantId = await newTenant();
    const anna = await memberOf(tenantId);
    const carl = await memberOf(tenantId);
    const ben = await memberOf(tenantId);
    await substituteThisYear(anna, ben, NOON);
    await substituteThisYear(carl, ben);
    const first = await queueCopy([anna, carl], ben);
    setSystemTime(hoursAfterNoon(1));
    await endAbsence(outage.stack, anna);
    await runMail(tenantId, first);
    expect(mailsSent).toEqual([mailTo(ben)]);

    await substituteThisYear(anna, ben);
    const second = await queueCopy([anna, carl], ben);
    setSystemTime(hoursAfterNoon(2));
    await endAbsence(outage.stack, anna);
    await endAbsence(outage.stack, carl);
    await runMail(tenantId, second);
    expect(mailsSent).toEqual([]);
  });
});

// Without a job runner notify() sends one recipient after the other, so a test can act in between.
describe("while notify() is still sending", () => {
  type ServiceOptions = Partial<Parameters<typeof createDeliveryService>[0]>;
  const serviceWith = (options: ServiceOptions) =>
    createDeliveryService({
      db: outage.stack.db,
      registry: outage.stack.registry,
      channels: collectChannels(outage.stack.registry),
      addressCipher: outageCipher,
      ...options,
    });
  const limitedTo = (maxPerHour: number, tenantId: TenantId) =>
    serviceWith({
      rateLimit: {
        redis: outage.stack.redis.redis,
        maxPerHour,
        keyPrefix: `test:withdraw:rate:${tenantId}`,
      },
    });
  const withdrawAfterTheFirstMail = (tenantId: TenantId) => {
    mailHooks.afterSend = async () => {
      mailHooks.afterSend = undefined;
      await withdraw(tenantId, SUBJECT);
    };
  };
  const inboxOf = ({ id: userId }: Account) =>
    selectMany<{ isRead: boolean; resolvedAt: unknown }>(outage.stack.db, inAppMessagesTable, {
      userId,
    });

  test("those not served yet get nothing, and a later notify() goes out", async () => {
    const tenantId = await newTenant();
    const first = await memberOf(tenantId);
    const second = await memberOf(tenantId);
    const notifyNow = (...people: Account[]) =>
      outage.service.notify(
        OUTAGE,
        { to: people.map((person) => person.id), subjectKey: SUBJECT, data, immediate: true },
        createSystemUser(tenantId),
        tenantId,
      );
    withdrawAfterTheFirstMail(tenantId);
    const { deliveries } = await notifyNow(first, second);
    expect(mailsSent).toEqual([mailTo(first)]);
    expect(
      deliveries.filter((row) => row.recipientId === second.id).map((row) => row.error),
    ).toEqual(["withdrawn", "withdrawn"]);
    expect(await inboxOf(second)).toEqual([]);
    expect((await inboxOf(first)).map((row) => row.resolvedAt !== null)).toEqual([true]);

    await notifyNow(second);
    expect(mailsSent).toEqual([mailTo(first), mailTo(second)]);
    expect((await inboxOf(second)).map((row) => row.resolvedAt)).toEqual([null]);
  });

  test("a direct route is logged as withdrawn and without its address", async () => {
    const tenantId = await newTenant();
    // The kill switch is asked right before the withdrawal check.
    const service = serviceWith({
      isChannelKilled: async () => {
        await withdraw(tenantId, SUBJECT);
        return false;
      },
    });
    const { deliveries } = await service.notify(
      OUTAGE,
      { route: { email: "direct@mail.test" }, subjectKey: SUBJECT, data },
      createSystemUser(tenantId),
      tenantId,
    );
    expect(mailsSent).toEqual([]);
    expect(deliveries.map(({ status, error }) => [status, error])).toEqual([
      ["skipped", "withdrawn"],
    ]);
    const attempts = await selectMany<AttemptRow>(outage.stack.db, deliveryAttemptsTable, {
      tenantId,
      id: deliveries[0]?.deliveryAttemptId ?? "",
    });
    expect(attempts.map((row) => row.recipientAddress)).toEqual([null]);
  });

  test("an in-app row written after the withdrawal is stored as done", async () => {
    const tenantId = await newTenant();
    const person = await memberOf(tenantId);
    const occasion = { subjectKey: SUBJECT, notifiedAtEpochMs: Date.now() };
    await withdraw(tenantId, SUBJECT);
    const { db, registry } = outage.stack;
    await inAppChannel.send(
      person.id,
      { notificationType: OUTAGE, ...data, data },
      buildChannelContext(db, registry, undefined, tenantId, undefined, undefined, occasion),
    );
    const rows = await inboxOf(person);
    expect(rows.map((row) => [row.isRead, row.resolvedAt !== null])).toEqual([[true, true]]);
  });

  test("the hourly limit counts only messages that can go out", async () => {
    const tenantId = await newTenant();
    const withoutAddress = await memberOf(tenantId);
    const reachable = await memberOf(tenantId);
    mailHooks.addressless = withoutAddress.id;
    const { deliveries } = await limitedTo(1, tenantId).notify(
      OUTAGE,
      { to: [withoutAddress.id, reachable.id], channels: ["email"], data },
      createSystemUser(tenantId),
      tenantId,
    );
    expect(deliveries.map((row) => [row.recipientId, row.status, row.error])).toEqual([
      [withoutAddress.id, "skipped", "no_address"],
      [reachable.id, "sent", null],
    ]);
  });

  test("a withdrawn recipient does not use up the hourly limit", async () => {
    const tenantId = await newTenant();
    const first = await memberOf(tenantId);
    const second = await memberOf(tenantId);
    const service = limitedTo(2, tenantId);
    const mailNow = (...people: Account[]) =>
      service.notify(
        OUTAGE,
        {
          to: people.map((person) => person.id),
          channels: ["email"],
          subjectKey: SUBJECT,
          data,
          immediate: true,
        },
        createSystemUser(tenantId),
        tenantId,
      );
    withdrawAfterTheFirstMail(tenantId);
    await mailNow(first, second);
    const later = await mailNow(second);
    expect(later.deliveries.map((row) => [row.status, row.error])).toEqual([["sent", null]]);
    expect(mailsSent).toEqual([mailTo(first), mailTo(second)]);
  });
});
