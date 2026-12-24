import { beforeEach, describe, expect, setSystemTime, test } from "bun:test";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  createSystemUser,
  defineFeature,
  SYSTEM_TENANT_ID,
} from "@cosmicdrift/kumiko-framework/engine";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import { storedAccount } from "../../__tests__/account-stage.ts";
import { createDeliveryJobContext } from "../../delivery/__tests__/delivery-job-context.ts";
import {
  categoryTexts,
  holdDelivery,
  notice,
  releaseHold,
} from "../../delivery/__tests__/delivery-stage.ts";
import { hashUnsubscribeAddress, upsertAddressOptOut } from "../../delivery/address-opt-out.ts";
import { DeliveryHandlers, DeliveryJobs } from "../../delivery/constants.ts";
import { deliverySendJob } from "../../delivery/jobs.ts";
import { deliveryAttemptsTable, notificationAddressBlocksTable } from "../../delivery/tables.ts";
import { metaStatus } from "../testing.ts";
import {
  type Business,
  handled,
  PERSON_PHONE,
  SENDER_USER_ID,
  whatsappSuite,
} from "./whatsapp-stage.ts";

const ORDER = "shop:notify:order";
const PLAIN = "shop:notify:plain";
const TIMED = "shop:notify:timed";
const ROUTE_PHONE = "+4915100000043";
const toPhone = { route: { whatsapp: ROUTE_PHONE }, data: { orderNumber: "A-1" } };

const template = { name: "order_shipped", language: "pt_BR" };
const shop = defineFeature("shop", (r) => {
  r.requires({ features: ["delivery"] });
  r.translations(categoryTexts({ orders: ["Orders", "Orders and their state."] }));
  r.notification({ name: "plain" });
  r.notification({
    name: "timed",
    catalog: notice("orders", 1, { channels: { whatsapp: "on" } }),
    templates: { whatsapp: () => ({ title: "Order", template }) },
  });
  r.notification({
    name: "order",
    templates: {
      whatsapp: ({ orderNumber }) => ({
        title: "Order",
        template: { ...template, parameters: [String(orderNumber)] },
      }),
    },
  });
});

const { stack, meta, cipher, queued, newBusiness, notify } = whatsappSuite([shop]);

let business: Business;
beforeEach(async () => {
  business = await newBusiness();
});

/** Runs the queued send jobs; a deferred one stays queued. Answers with the pauses. */
async function runSendJobs({ tenantId, callContext } = business): Promise<number[]> {
  const pauses: number[] = [];
  for (const queuedJob of queued.splice(0)) {
    if (queuedJob.name !== DeliveryJobs.send) continue;
    const onDefer = (delayMs: number) => {
      pauses.push(delayMs);
      queued.push(queuedJob);
    };
    const job = createDeliveryJobContext({ stack, tenantId, cipher, onDefer });
    const services = { ...job.services, secrets: callContext.secrets };
    await deliverySendJob(queuedJob.payload, Object.assign(job, { services }));
  }
  return pauses;
}

type AttemptRow = {
  readonly id: string;
  readonly channel: string;
  readonly status: string;
  readonly error: string | null;
  readonly confirmed: boolean | null;
};

/** The only entry in the delivery log of the tenant. */
async function attemptOf({ tenantId }: Business = business): Promise<AttemptRow> {
  const where = { tenantId };
  const [attempt, ...others] = await selectMany<AttemptRow>(stack.db, deliveryAttemptsTable, where);
  if (!attempt || others.length > 0) throw new Error(`log: ${Bun.inspect([attempt, ...others])}`);
  return attempt;
}

/** Sends the notification of the tenant and answers with its entry in the delivery log. */
async function send(
  message: Parameters<typeof notify>[1] = toPhone,
  type = ORDER,
  sender = business,
): Promise<AttemptRow> {
  await notify(type, message, createSystemUser(sender.tenantId), sender.tenantId);
  await runSendJobs(sender);
  return attemptOf(sender);
}

describe("whatsapp as a delivery channel", () => {
  const newMember = () => storedAccount(stack, { roles: ["Member"], tenants: [business.tenantId] });

  test("a message lands in the delivery log with channel whatsapp and carries the attempt id", async () => {
    const attempt = await send();
    expect(attempt).toMatchObject({ channel: "whatsapp", status: "sent" });
    expect(meta.sent).toMatchObject([
      {
        phoneNumberId: business.phoneNumberId,
        body: {
          type: "template",
          biz_opaque_callback_data: attempt.id,
          template: { name: "order_shipped", language: { code: "pt_BR" } },
        },
      },
    ]);
  });

  test("a throttled template waits and leaves after the pause without a failed entry", async () => {
    meta.rejectNextSend({ httpStatus: 400, metaCode: 130429 });
    await notify(ORDER, toPhone, createSystemUser(business.tenantId), business.tenantId);
    expect(await runSendJobs()).toEqual([5 * 60_000]);
    expect(meta.sent).toEqual([]);
    expect(await attemptOf()).toMatchObject({ status: "queued", error: null });

    expect(await runSendJobs()).toEqual([]);
    expect(meta.sent).toHaveLength(1);
    expect(await attemptOf()).toMatchObject({ status: "sent" });
  });

  test("a send whose validity ends while it is deferred ends as expired", async () => {
    meta.rejectNextSend({ httpStatus: 429, metaCode: 80007 });
    expect(await send(toPhone, TIMED)).toMatchObject({ status: "queued" });
    try {
      setSystemTime(new Date(Date.now() + 61 * 60_000));
      await runSendJobs();
    } finally {
      setSystemTime();
    }
    expect(meta.sent).toEqual([]);
    expect(await attemptOf()).toMatchObject({ status: "skipped", error: "expired" });
  });

  test("each tenant sends from its own number", async () => {
    const other = await newBusiness();
    await send();
    await send(toPhone, ORDER, other);
    expect(meta.sent.map(({ phoneNumberId }) => phoneNumberId)).toEqual([
      business.phoneNumberId,
      other.phoneNumberId,
    ]);
  });

  test("a message without a WhatsApp template is skipped and sends nothing to Meta", async () => {
    expect(await send(toPhone, PLAIN)).toMatchObject({
      channel: "whatsapp",
      status: "skipped",
      error: "channel_not_allowed",
    });
    expect(meta.requests).toEqual([]);
  });

  test("a person with an account is reached on the number resolvePhone returns", async () => {
    await send({ to: (await newMember()).id, data: { orderNumber: "A-2" } });
    expect(meta.sent).toMatchObject([{ body: { to: PERSON_PHONE.replace("+", "") } }]);
  });

  test("a held tenant sends nothing until the hold is released", async () => {
    // A notification without a catalog entry is only held by a hold that names its type.
    const { id } = await holdDelivery(stack, {
      heldTenantId: business.tenantId,
      notificationType: ORDER,
    });
    expect(await send()).toMatchObject({ status: "queued", error: "held" });
    expect(meta.sent).toEqual([]);

    await releaseHold(stack, id, "send");
    await runSendJobs();
    expect(meta.sent).toHaveLength(1);
    expect(await attemptOf()).toMatchObject({ status: "sent" });
  });

  test("an unsubscribed number is skipped", async () => {
    const { tenantId } = business;
    const addressHash = hashUnsubscribeAddress(ROUTE_PHONE) ?? "";
    const stored = await upsertAddressOptOut(
      createTenantDb({ db: stack.db, tenantId }),
      createSystemUser(tenantId),
      { tenantId, addressHash, notificationType: ORDER, channel: "whatsapp" },
    );
    expect(stored.isSuccess).toBe(true);
    expect(await send()).toMatchObject({ status: "skipped", error: "unsubscribed" });
    expect(meta.requests).toEqual([]);
  });

  test("a person who switched whatsapp off for the notification is skipped", async () => {
    const member = await newMember();
    await stack.http.writeOk(
      DeliveryHandlers.setPreference,
      { notificationType: ORDER, channel: "whatsapp", enabled: false },
      member,
    );
    expect(await send({ to: member.id, data: { orderNumber: "A-3" } })).toMatchObject({
      status: "skipped",
      error: "preference_disabled",
    });
    expect(meta.requests).toEqual([]);
  });
});

describe("status reports from Meta", () => {
  let attempt: AttemptRow;
  beforeEach(async () => {
    attempt = await send();
  });

  /** A report on the message that was just sent. */
  const report = (status: string, changes: Partial<Parameters<typeof metaStatus>[0]> = {}) =>
    metaStatus({ wamid: meta.sent[0]?.wamid ?? "", status, callbackData: attempt.id, ...changes });

  test.each([
    ["the phone number", { recipient: ROUTE_PHONE }],
    ["only the business-scoped user id", { recipientUserId: SENDER_USER_ID }],
    ["a wamid of 250 characters", { recipient: ROUTE_PHONE, wamid: `wamid.${"A".repeat(244)}` }],
  ])("delivered with %s confirms the attempt", async (_name, recipient) => {
    expect(attempt.confirmed).not.toBe(true);
    expect(await business.receive({ statuses: [report("delivered", recipient)] })).toEqual(
      handled({ stored: 1 }),
    );
    expect(await attemptOf()).toMatchObject({ id: attempt.id, status: "sent", confirmed: true });
  });

  test("failed marks the attempt undeliverable and blocks nothing", async () => {
    const statuses = [report("failed", { recipient: ROUTE_PHONE, errorCode: 131026 })];
    expect(await business.receive({ statuses })).toEqual(handled({ stored: 1 }));
    expect(await attemptOf()).toMatchObject({ status: "failed", error: "undeliverable" });
    const where = { tenantId: business.tenantId };
    expect(await selectMany(stack.db, notificationAddressBlocksTable, where)).toEqual([]);
  });

  test("a report that comes in under another tenant's webhook does not touch the attempt", async () => {
    const other = await newBusiness();
    const statuses = [report("failed", { recipient: ROUTE_PHONE })];
    expect(await other.receive({ statuses })).toEqual(handled({ stored: 1 }));
    expect(await attemptOf()).toEqual(attempt);
  });

  test("a report that does not name the whatsapp channel is not accepted for a whatsapp attempt", async () => {
    const result = await stack.dispatcher.write(
      DeliveryHandlers.recordMailFeedback,
      {
        deliveryAttemptId: attempt.id,
        outcome: "undeliverable",
        blocksAddress: false,
        providerEventId: "mail-report-1",
      },
      createSystemUser(SYSTEM_TENANT_ID),
    );
    expect(result).toMatchObject({ isSuccess: true, data: { outcome: "unknown_attempt" } });
    expect(await attemptOf()).toEqual(attempt);
  });

  test("a status without callback data is stored as before and changes no attempt", async () => {
    const wamid = meta.sent[0]?.wamid ?? "";
    const statuses = [metaStatus({ wamid, status: "delivered", recipient: ROUTE_PHONE })];
    expect(await business.receive({ statuses })).toEqual(handled({ stored: 1 }));
    expect(await attemptOf()).toEqual(attempt);
  });
});
