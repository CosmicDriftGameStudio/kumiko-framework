// What a mail provider reports about an address: the report lands on the attempt, a missing mailbox
// is blocked for that tenant only, and support finds the address again through its hash alone.

import { describe, expect, test } from "bun:test";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  createSystemUser,
  defineFeature,
  type SessionUser,
  SYSTEM_TENANT_ID,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { append } from "@cosmicdrift/kumiko-framework/event-store";
import { rebuildProjection } from "@cosmicdrift/kumiko-framework/pipeline";
import {
  colleagueOf,
  expectSuccess,
  outcomeOf,
  storedEvents,
  userOfNewTenant,
  writtenAt,
} from "@cosmicdrift/kumiko-testing/helpers";
import type { NotificationSettingsResult } from "@cosmicdrift/kumiko-types/notification-settings";
import { storedAccount, storedTenant } from "../../__tests__/account-stage.ts";
import { hashUnsubscribeAddress } from "../address-opt-out.ts";
import {
  DELIVERY_ADDRESS_LOOKED_UP_EVENT,
  DELIVERY_ATTEMPT_EVENT,
  DELIVERY_ATTEMPT_FEEDBACK_EVENT,
  DeliveryHandlers,
  DeliveryQueries,
} from "../constants.ts";
import { deliveryAttemptsTable, notificationAddressBlocksTable } from "../tables.ts";
import {
  type AttemptRow,
  adminOf,
  DEADLINE,
  deliverySuite,
  LOGIN,
  operator,
  outcomeOfAttempt,
} from "./delivery-stage.ts";

// Declared without a catalog entry, like the older notifications of an app.
const PLAIN = "feedback:notify:plain";
const plainFeature = defineFeature("feedback", (r) => {
  r.requires({ features: ["delivery"] });
  r.notification({ name: "plain" });
});

const { stack, send, takeSendJobs, runSendJobs, transport, logOf } = deliverySuite({
  features: [plainFeature],
});

type Mailbox = { readonly tenantId: TenantId; readonly address: string };
type FeedbackRow = AttemptRow & {
  readonly confirmed: boolean | null;
  readonly addressHash: string | null;
};

const newMailbox = ({ tenantId }: { tenantId: TenantId } = userOfNewTenant()): Mailbox => ({
  tenantId,
  address: `bounce-${crypto.randomUUID()}@example.com`,
});
const hashOf = ({ address }: Mailbox) => {
  const hash = hashUnsubscribeAddress(address);
  if (hash === undefined) throw new Error("no key for the address hash");
  return hash;
};

/** Queues one mail; answers with the id of its attempt. */
async function queue({ tenantId, address }: Mailbox, type = DEADLINE): Promise<string> {
  const data = { title: "T", body: "B" };
  const result = await send(tenantId, type, { route: { email: address }, data });
  const id = result.kind === "dispatched" ? result.deliveries[0]?.deliveryAttemptId : undefined;
  if (id === undefined) throw new Error("the mail has no attempt");
  return id;
}
async function mail(mailbox: Mailbox, type?: string): Promise<string> {
  const id = await queue(mailbox, type);
  await runSendJobs(mailbox.tenantId);
  return id;
}

async function attempt(id: string): Promise<FeedbackRow> {
  const [row] = await selectMany<FeedbackRow>(stack.db, deliveryAttemptsTable, { id });
  if (row === undefined) throw new Error(`no attempt ${id}`);
  return row;
}
const fateOf = async (id: string) => outcomeOfAttempt(await attempt(id));

type Report = {
  readonly blocksAddress?: boolean;
  readonly providerEventId?: string;
  readonly expectChannel?: string;
};
// The provider's identity is in-process only: a session never carries the system role.
async function report(deliveryAttemptId: string, outcome: string, details: Report = {}) {
  const result = await stack.dispatcher.write(
    DeliveryHandlers.recordMailFeedback,
    {
      deliveryAttemptId,
      outcome,
      blocksAddress: true,
      providerEventId: `evt-${crypto.randomUUID()}`,
      ...details,
    },
    createSystemUser(SYSTEM_TENANT_ID),
  );
  expectSuccess(result);
  return result.data;
}
const RECORDED = { outcome: "recorded" };
const DUPLICATE = { outcome: "duplicate" };
const UNKNOWN = { outcome: "unknown_attempt" };

/** The address blocks of the tenant, each as its hash and whether it is active. */
const blocksIn = async ({ tenantId }: Mailbox) =>
  (
    await selectMany<{ addressHash: string; active: boolean }>(
      stack.db,
      notificationAddressBlocksTable,
      { tenantId },
    )
  ).map(({ addressHash, active }) => [addressHash, active]);

async function bouncedMailbox() {
  const mailbox = newMailbox();
  const id = await mail(mailbox);
  expect(await report(id, "undeliverable")).toEqual(RECORDED);
  expect(await blocksIn(mailbox)).toEqual([[hashOf(mailbox), true]]);
  return { mailbox, id };
}

const rebuildLog = () =>
  rebuildProjection("delivery:projection:delivery-log", { db: stack.db, registry: stack.registry });

describe("a report about a mail", () => {
  test("a missing mailbox fails the attempt and is blocked in that tenant only", async () => {
    const mailbox = newMailbox();
    const elsewhere = { ...newMailbox(), address: mailbox.address };
    const id = await mail(mailbox);
    expect(await attempt(id)).toMatchObject({ status: "sent", addressHash: hashOf(mailbox) });

    const providerEventId = `evt-${crypto.randomUUID()}`;
    expect(await report(id, "undeliverable", { providerEventId })).toEqual(RECORDED);
    expect(await report(id, "undeliverable", { providerEventId })).toEqual(DUPLICATE);
    expect(await report(id, "undeliverable")).toEqual(DUPLICATE);
    expect(await fateOf(id)).toBe("failed:undeliverable");
    const type = DELIVERY_ATTEMPT_FEEDBACK_EVENT;
    expect(await storedEvents(stack.db, { aggregateId: id, type })).toHaveLength(1);
    expect(await blocksIn(mailbox)).toEqual([[hashOf(mailbox), true]]);
    expect(await blocksIn(elsewhere)).toEqual([]);

    expect(await attempt(await queue(mailbox))).toMatchObject({
      status: "skipped",
      error: "address_blocked",
      recipientAddress: null,
      addressHash: hashOf(mailbox),
    });
    expect(takeSendJobs()).toEqual([]);
    expect(await fateOf(await queue(elsewhere))).toBe("queued");
  });

  test("about another channel or an unknown attempt changes nothing", async () => {
    const mailbox = newMailbox();
    const id = await mail(mailbox);
    const byWhatsapp = { expectChannel: "whatsapp" };
    expect(await report(id, "undeliverable", byWhatsapp)).toEqual(UNKNOWN);
    expect(await report(crypto.randomUUID(), "undeliverable")).toEqual(UNKNOWN);
    expect(await fateOf(id)).toBe("sent");
    expect(await blocksIn(mailbox)).toEqual([]);
  });

  test("that arrives before the job wrote 'sent' stays on the attempt", async () => {
    const mailbox = newMailbox();
    const id = await queue(mailbox);
    expect(await fateOf(id)).toBe("queued");
    await report(id, "undeliverable", { blocksAddress: false });
    await runSendJobs(mailbox.tenantId);
    expect(await fateOf(id)).toBe("failed:undeliverable");
  });

  test("a bounce overrides delivered, a later delivered does not lift the bounce", async () => {
    const id = await mail(newMailbox());
    await report(id, "delivered");
    expect(await attempt(id)).toMatchObject({ status: "sent", confirmed: true });
    await report(id, "undeliverable");
    expect(await fateOf(id)).toBe("failed:undeliverable");
    await report(id, "delivered");
    expect(await fateOf(id)).toBe("failed:undeliverable");
  });

  test("a drop does not block, 'mailbox not found' for the same mail then does", async () => {
    const mailbox = newMailbox();
    const id = await mail(mailbox);
    await report(id, "undeliverable", { blocksAddress: false });
    expect(await blocksIn(mailbox)).toEqual([]);
    expect(await report(id, "undeliverable")).toEqual(RECORDED);
    expect(await blocksIn(mailbox)).toEqual([[hashOf(mailbox), true]]);
    expect(await report(id, "undeliverable")).toEqual(DUPLICATE);
  });

  test.each([
    ["mailbox_full", "failed:mailbox_full"],
    ["spam", "failed:marked_as_spam"],
  ])("'%s' has its own failure code and does not block", async (outcome, fate) => {
    const mailbox = newMailbox();
    const id = await mail(mailbox);
    await report(id, outcome, { blocksAddress: false });
    expect(await fateOf(id)).toBe(fate);
    expect(await blocksIn(mailbox)).toEqual([]);
  });
});

describe("a blocked address", () => {
  test("still gets security mails, but no fourth one on a day", async () => {
    const { mailbox } = await bouncedMailbox();
    const { tenantId, address } = mailbox;
    for (const _login of [1, 2, 3, 4]) await queue(mailbox, LOGIN);
    const logins = () => logOf(tenantId, { notificationType: LOGIN });
    const refused = "email skipped:blocked_address_daily_limit";
    const queued = "email queued";
    expect(await logins()).toEqual([queued, queued, queued, refused]);
    transport.sent.length = 0;
    await runSendJobs(tenantId);
    expect(await logins()).toEqual(["email sent", "email sent", "email sent", refused]);
    expect(transport.sent.map(({ to }) => to)).toEqual([address, address, address]);
  });

  test("is lifted by a delivered mail sent after the block, not by an older one", async () => {
    const mailbox = newMailbox();
    const early = await mail(mailbox);
    await report(await mail(mailbox, PLAIN), "undeliverable");
    await report(early, "delivered");
    expect(await blocksIn(mailbox)).toEqual([[hashOf(mailbox), true]]);

    const afterBlock = await mail(mailbox, LOGIN);
    expect(await fateOf(afterBlock)).toBe("sent");
    await report(afterBlock, "delivered");
    expect(await blocksIn(mailbox)).toEqual([[hashOf(mailbox), false]]);
  });

  test("a repeated bounce moves the block forward past the mails before it", async () => {
    const { mailbox } = await bouncedMailbox();
    const older = await mail(mailbox, LOGIN);
    const newer = await mail(mailbox, LOGIN);
    expect(await fateOf(newer)).toBe("sent");
    await report(newer, "undeliverable");
    await report(older, "delivered");
    expect(await blocksIn(mailbox)).toEqual([[hashOf(mailbox), true]]);
  });

  test("is listed for the admin of its tenant and lifted by the operator only", async () => {
    const { mailbox } = await bouncedMailbox();
    const admin = adminOf(mailbox);
    const lift = { addressHash: hashOf(mailbox), tenantId: mailbox.tenantId };
    const listFor = async (user: SessionUser) => {
      type Blocks = { rows: { addressHash: string }[] };
      const { rows } = await stack.http.queryOk<Blocks>(DeliveryQueries.addressBlocks, {}, user);
      return rows.map(({ addressHash }) => addressHash);
    };
    const refused = await stack.http.write(DeliveryHandlers.liftAddressBlock, lift, admin);
    expect(await outcomeOf(refused)).toBe("403 access_denied");
    expect(await listFor(admin)).toEqual([hashOf(mailbox)]);
    expect(await listFor(userOfNewTenant())).toEqual([]);

    await stack.http.writeOk(DeliveryHandlers.liftAddressBlock, lift, operator);
    expect(await blocksIn(mailbox)).toEqual([[hashOf(mailbox), false]]);
    expect(await fateOf(await queue(mailbox))).toBe("queued");
  });

  test("shows on the person's settings page with the tenant that blocks it", async () => {
    const blocking = await storedTenant(stack);
    const person = await storedAccount(stack, { tenants: [await storedTenant(stack), blocking] });
    await report(await mail({ tenantId: blocking, address: person.email }), "undeliverable");
    const query = DeliveryQueries.notificationSettings;
    const settings = await stack.http.queryOk<NotificationSettingsResult>(query, {}, person);
    expect(settings.emailBlockedTenantIds).toEqual([blocking]);
  });
});

describe("looking up an address", () => {
  const reason = "Customer asks where the mail is";

  /** One mail to the same address from two tenants, and another mail of the first tenant. */
  async function sharedAddress() {
    const mailbox = newMailbox();
    const elsewhere = { ...newMailbox(), address: mailbox.address };
    await queue(mailbox);
    await queue(elsewhere);
    await queue(newMailbox(mailbox));
    return { mailbox, elsewhere, admin: adminOf(mailbox) };
  }
  const lookUp = (user: SessionUser, address: string, why: string) =>
    stack.http.write(DeliveryHandlers.lookUpAddress, { address, reason: why }, user);
  const tenantsFound = async (user: SessionUser, filter: Record<string, string>) => {
    type Log = { rows: { tenantId: string }[] };
    const { rows } = await stack.http.queryOk<Log>(DeliveryQueries.log, filter, user);
    return rows.map(({ tenantId }) => tenantId);
  };

  test("the hash finds its mails of the own tenant and the search leaves a trace", async () => {
    const { mailbox, elsewhere, admin } = await sharedAddress();
    const { tenantId, address } = mailbox;
    const { addressHash } = await stack.http.writeOk<{ addressHash: string }>(
      DeliveryHandlers.lookUpAddress,
      { address, reason },
      admin,
    );
    expect(addressHash).toBe(hashOf(mailbox));
    expect(await tenantsFound(admin, { addressHash })).toEqual([tenantId]);
    expect(await tenantsFound(adminOf(elsewhere), { addressHash })).toEqual([elsewhere.tenantId]);

    const type = DELIVERY_ADDRESS_LOOKED_UP_EVENT;
    const traces = await storedEvents(stack.db, { tenantId, type });
    const written = traces.map(({ payload }) => payload);
    expect(written).toEqual([expect.objectContaining({ reason })]);
    expect(JSON.stringify(written)).not.toContain(address);
  });

  test("further filters narrow the result", async () => {
    const { mailbox, admin } = await sharedAddress();
    const found = (filter: Record<string, string>) =>
      tenantsFound(admin, { addressHash: hashOf(mailbox), ...filter });
    const thisCentury = { channel: "email", from: "2000-01-01T00:00:00Z" };
    expect(await found(thisCentury)).toEqual([mailbox.tenantId]);
    expect(await found({ channel: "push" })).toEqual([]);
    expect(await found({ from: "2999-01-01T00:00:00Z" })).toEqual([]);
  });

  test("needs a real reason and the right to search", async () => {
    const { mailbox, admin } = await sharedAddress();
    const { address } = mailbox;
    expect(await outcomeOf(await lookUp(admin, address, "x"))).toBe("400 validation_error");
    const user = colleagueOf(admin, ["User"]);
    expect(await outcomeOf(await lookUp(user, address, reason))).toBe("403 access_denied");
  });

  test("the history shows the state in the own tenant, never the full address", async () => {
    const { mailbox } = await bouncedMailbox();
    const historyFor = (user: SessionUser, id = hashOf(mailbox)) =>
      stack.http.queryOk<Record<string, unknown>>(DeliveryQueries.addressHistory, { id }, user);
    const own = await historyFor(adminOf(mailbox));
    // An address without an account has no name: the short form is the title, with no second line.
    expect(own).toMatchObject({ state: "blocked", title: "b***@example.com", subtitle: null });
    const forOperator = await historyFor(operator);
    expect(forOperator["state"]).toBe("blocked");
    expect(JSON.stringify([own, forOperator])).not.toContain(mailbox.address);

    const nothing = { state: "reachable", title: "\u2013" };
    expect(await historyFor(userOfNewTenant())).toMatchObject(nothing);
    const unknown = { id: "unknown-hash", state: "reachable" };
    expect(await historyFor(adminOf(mailbox), "unknown-hash")).toMatchObject(unknown);
  });
});

describe("rebuilding the log from its events", () => {
  async function storedAttempt(recipientAddress: string | null): Promise<string> {
    const aggregateId = crypto.randomUUID();
    await append(stack.db, {
      aggregateId,
      aggregateType: "deliveryAttempt",
      tenantId: userOfNewTenant().tenantId,
      expectedVersion: 0,
      type: DELIVERY_ATTEMPT_EVENT,
      payload: {
        notificationType: "example:notify",
        channel: "email",
        recipientId: null,
        recipientAddress,
        status: "sent",
        error: null,
        priority: "normal",
      },
      metadata: { userId: "system" },
    });
    return aggregateId;
  }

  test("gives the same row", async () => {
    const { id } = await bouncedMailbox();
    const before = await attempt(id);
    await rebuildLog();
    expect(await attempt(id)).toEqual(before);
  });

  test("masks the full address of an old event and keeps masked and missing ones", async () => {
    const full = await storedAttempt("jane.doe@example.com");
    const masked = await storedAttempt("j***@example.com");
    const none = await storedAttempt(null);
    await rebuildLog();
    expect((await attempt(full)).recipientAddress).toBe("j***@example.com");
    expect((await attempt(masked)).recipientAddress).toBe("j***@example.com");
    expect((await attempt(none)).recipientAddress).toBeNull();
  });

  test("keeps the date of the attempt, not that of the rebuild", async () => {
    const attemptedAt = Temporal.Instant.from("2026-01-15T09:30:00Z");
    const id = await writtenAt(attemptedAt, () => storedAttempt(null));
    await rebuildLog();
    const [row] = await selectMany<{ createdAt: Temporal.Instant }>(
      stack.db,
      deliveryAttemptsTable,
      { id },
    );
    expect(row?.createdAt.toString()).toBe(attemptedAt.toString());
  });
});
