// Whom a message can name: a bare address without an account, which follows the same rules as an
// account (catalog channels, expiry, hold, unsubscribe, bounce block, idempotency), and all
// members of a tenant or only those with some of the roles.

import { describe, expect, setSystemTime, test } from "bun:test";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  createSystemUser,
  defineFeature,
  defineWriteHandler,
  type NotifyFn,
  SYSTEM_TENANT_ID,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { expectSuccess, userOfNewTenant } from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { storedTenant } from "../../__tests__/account-stage.ts";
import { inAppMessagesTable } from "../../channel-in-app/tables.ts";
import { TenantQueries } from "../../tenant/web/constants.ts";
import { DeliveryHandlers } from "../constants.ts";
import { collectChannels, createDeliveryService } from "../delivery-service.ts";
import { deliveryAttemptsTable } from "../tables.ts";
import {
  adminOf,
  categoryTexts,
  deliverySuite,
  holdDelivery,
  notice,
  releaseHold,
} from "./delivery-stage.ts";

const DIGEST = "app:notify:digest";
const BANNER = "app:notify:banner";
const ALERT = "app:notify:tenant-alert";

const { stack, send, member, logOf, transport, takeSendJobs, runSendJobs } = deliverySuite({
  service: () => ({ tenantUserIdsQuery: TenantQueries.resolveUserIds }),
  features: [
    defineFeature("app", (r) => {
      r.requires({ features: ["delivery"] });
      r.translations(categoryTexts({ updates: ["Updates", "What is new."] }));
      const update = (channels: Record<string, "on">) => ({
        unsubscribe: true,
        catalog: notice("updates", 1, { channels }),
      });
      r.notification({ name: "digest", ...update({ email: "on" }) });
      r.notification({ name: "banner", ...update({ inApp: "on" }) });
      // The consumer path: ctx.notify in a write handler, delivery waits for the commit.
      r.writeHandler(
        defineWriteHandler({
          name: "alert-maintenance",
          schema: z.object({ title: z.string() }),
          access: { roles: ["TenantAdmin"] },
          handler: async (event, ctx) => {
            const notify = ctx.notify as NotifyFn;
            await notify(ALERT, {
              to: { tenant: event.user.tenantId, roles: ["Maintenance"] },
              data: { title: event.payload.title, body: "X" },
            });
            return { isSuccess: true as const, data: { ok: true } };
          },
        }),
      );
    }),
  ],
});

describe("a message to an address without an account", () => {
  type Message = {
    readonly type?: string;
    readonly idempotencyKey?: string;
    readonly data?: Record<string, unknown>;
  };

  const newReader = (tenantId = userOfNewTenant([]).tenantId) => {
    const id = crypto.randomUUID();
    return { id, tenantId, address: `reader-${id}@subscribers.example` };
  };
  type Reader = ReturnType<typeof newReader>;

  /** Queues the message; answers with its mail jobs. */
  async function queue(reader: Reader, { type = DIGEST, data, ...message }: Message = {}) {
    await send(reader.tenantId, type, {
      route: { email: reader.address },
      recipientId: reader.id,
      locale: "en",
      data: { title: "Status update", body: "All systems operational", ...data },
      ...message,
    });
    return takeSendJobs();
  }
  const sendTo = async (reader: Reader, message?: Message) =>
    runSendJobs(reader.tenantId, await queue(reader, message));

  const mailsTo = ({ address }: Reader) => transport.sent.filter((mail) => mail.to === address);
  const fateOf = async (reader: Reader) => ({
    mails: mailsTo(reader).length,
    log: await logOf(reader.tenantId),
  });
  const rowOf = async ({ tenantId }: Reader) => {
    const [row] = await selectMany<Record<string, unknown>>(stack.db, deliveryAttemptsTable, {
      tenantId,
    });
    return row;
  };
  const SENT = { mails: 1, log: ["email sent"] };

  test("is sent; the log masks the address and names the page, not its content", async () => {
    const reader = newReader();
    const target = {
      screenId: "guest-list",
      entityId: "event-1",
      filter: { field: "name", value: "Anna" },
      label: "Gäste",
    };
    await sendTo(reader, { data: { target } });
    expect(await fateOf(reader)).toEqual(SENT);
    const row = await rowOf(reader);
    expect(row).toMatchObject({
      recipientAddress: "r***@subscribers.example",
      targetScreenId: "guest-list",
      targetEntityId: "event-1",
    });
    expect(JSON.stringify(row)).not.toMatch(/Anna|Gäste/);
  });

  test("is not sent past its lifetime", async () => {
    const reader = newReader();
    const jobs = await queue(reader);
    setSystemTime(new Date(Date.now() + 2 * 60 * 60 * 1000));
    await runSendJobs(reader.tenantId, jobs);
    expect(await fateOf(reader)).toEqual({ mails: 0, log: ["email skipped:expired"] });
  });

  test("waits under a hold and goes out after its release", async () => {
    const reader = newReader();
    const { id } = await holdDelivery(stack, { heldTenantId: reader.tenantId });
    const jobs = await queue(reader);
    await runSendJobs(reader.tenantId, jobs);
    expect(await fateOf(reader)).toEqual({ mails: 0, log: ["email queued:held"] });

    await releaseHold(stack, id, "send");
    await runSendJobs(reader.tenantId, jobs);
    expect(await fateOf(reader)).toEqual(SENT);
  });

  test("carries an unsubscribe link that stops the next one", async () => {
    const reader = newReader();
    await sendTo(reader);
    const headers = mailsTo(reader)[0]?.headers;
    const link = headers?.["List-Unsubscribe"] ?? "";
    expect(link).toStartWith("<https://app.test/api/delivery/unsubscribe?token=");
    expect(headers?.["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");

    const { pathname, search } = new URL(link.slice(1, -1));
    const click = await stack.app.request(pathname + search, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: "List-Unsubscribe=One-Click",
    });
    expect(click.status).toBe(200);
    await sendTo(reader);
    expect(await fateOf(reader)).toEqual({
      mails: 1,
      log: ["email sent", "email skipped:unsubscribed"],
    });
  });

  test("is not sent to an address whose mailbox was reported missing", async () => {
    const reader = newReader();
    await sendTo(reader);
    const report = {
      deliveryAttemptId: (await rowOf(reader))?.["id"],
      outcome: "undeliverable",
      blocksAddress: true,
      providerEventId: `evt-${crypto.randomUUID()}`,
    };
    const provider = createSystemUser(SYSTEM_TENANT_ID);
    expectSuccess(
      await stack.dispatcher.write(DeliveryHandlers.recordMailFeedback, report, provider),
    );

    await sendTo(reader);
    const { mails, log } = await fateOf(reader);
    expect(mails).toBe(1);
    expect(log).toHaveLength(2);
    expect(log).toContain("email skipped:address_blocked");
  });

  test("is sent once per subscriber when the run is repeated with the same keys", async () => {
    const { tenantId } = userOfNewTenant([]);
    const subscribers = [newReader(tenantId), newReader(tenantId), newReader(tenantId)];
    for (const _run of ["first", "second"]) {
      for (const subscriber of subscribers) {
        await sendTo(subscriber, { idempotencyKey: `event-1:${subscriber.id}` });
      }
    }
    expect(subscribers.map((subscriber) => mailsTo(subscriber).length)).toEqual([1, 1, 1]);
    const log = await logOf(tenantId);
    expect(log.filter((entry) => entry === "email sent")).toHaveLength(3);
  });

  test("is skipped on a channel the catalog does not allow", async () => {
    const reader = newReader();
    await sendTo(reader, { type: BANNER });
    expect(await fateOf(reader)).toEqual({ mails: 0, log: ["email skipped:channel_not_allowed"] });
  });
});

describe("a message to the members of a tenant", () => {
  /** Somebody in maintenance, somebody who also audits, an auditor, and a foreign maintainer. */
  async function maintainedTenant() {
    const tenantId = await storedTenant(stack);
    await member(undefined, { roles: ["Maintenance"] });
    return {
      tenantId,
      lead: (await member(undefined, { tenantId, roles: ["Maintenance"] })).id,
      both: (await member(undefined, { tenantId, roles: ["Auditor", "Maintenance"] })).id,
      auditor: (await member(undefined, { tenantId, roles: ["Auditor"] })).id,
    };
  }

  const alert = (tenant: TenantId, title: string, roles?: readonly string[]) => ({
    to: { tenant, ...(roles && { roles }) },
    data: { title, body: "X" },
  });
  /** Everybody `notify` sends a message with this title to, once per message. */
  async function reachedBy(notify: (title: string) => Promise<unknown>) {
    const title = crypto.randomUUID();
    await notify(title);
    const messages = await selectMany<{ userId: string }>(stack.db, inAppMessagesTable, {
      notificationType: ALERT,
      title,
    });
    return messages.map((message) => message.userId).sort();
  }

  test("reaches the holders of any of the roles once each, without roles everybody", async () => {
    const { tenantId, lead, both, auditor } = await maintainedTenant();
    const reachedWith = (roles?: string[]) =>
      reachedBy((title) => send(tenantId, ALERT, alert(tenantId, title, roles)));
    expect(await reachedWith(["Maintenance"])).toEqual([lead, both].sort());
    expect(await reachedWith(["Maintenance", "Auditor"])).toEqual([lead, both, auditor].sort());
    expect(await reachedWith()).toEqual([lead, both, auditor].sort());
  });

  test("keeps the roles when a write handler sends it after its commit", async () => {
    const { tenantId, lead, both } = await maintainedTenant();
    const admin = adminOf({ tenantId });
    const written = await reachedBy((title) =>
      stack.http.writeOk("app:write:alert-maintenance", { title }, admin),
    );
    expect(written).toEqual([lead, both].sort());
  });

  test("is refused without a role in the list or with a query that cannot filter", async () => {
    const { tenantId } = await maintainedTenant();
    const { notify } = createDeliveryService({
      db: stack.db,
      registry: stack.registry,
      channels: collectChannels(stack.registry),
      tenantUserIdsQuery: "custom:query:user-ids",
    });
    const sender = createSystemUser(tenantId);
    const nobody = await reachedBy(async (title) => {
      const toNoRole = send(tenantId, ALERT, alert(tenantId, title, []));
      await expect(toNoRole).rejects.toThrow(/at least one role/);
      const unfiltered = notify(ALERT, alert(tenantId, title, ["Maintenance"]), sender, tenantId);
      await expect(unfiltered).rejects.toThrow(/resolveUserIds query/);
    });
    expect(nobody).toEqual([]);
  });
});
