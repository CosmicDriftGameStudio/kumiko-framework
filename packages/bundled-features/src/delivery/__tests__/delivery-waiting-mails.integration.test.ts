// Mails that wait: for the end of the recipient's quiet hours, or for the release of a hold.
// Each goes out exactly once afterwards, is discarded or expires; security mails never wait.

import { describe, expect, setSystemTime, test } from "bun:test";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { colleagueOf, userOfNewTenant } from "@cosmicdrift/kumiko-testing/helpers";
import type { NotificationSettingsResult } from "@cosmicdrift/kumiko-types/notification-settings";
import type { Account } from "../../__tests__/account-stage.ts";
import { userTable } from "../../user/schema/user.ts";
import { DeliveryHandlers, DeliveryQueries } from "../constants.ts";
import { deliverySendJob } from "../jobs.ts";
import {
  categoryTexts,
  deliverySuite,
  FIRE,
  holdDelivery,
  LOGIN,
  mailAddressOf,
  notice,
  operator,
  outcomeOfAttempt,
  QUEUED_AT,
  releaseHold,
} from "./delivery-stage.ts";

const REMINDER = "app:notify:reminder";
const PLAIN = "app:notify:plain";
const RECHECK_MS = 10 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

const { stack, member, notify, jobContext, transport, attemptsOf } = deliverySuite({
  features: [
    defineFeature("app", (r) => {
      r.requires({ features: ["delivery"] });
      r.translations(categoryTexts({ reminders: ["Reminders", "Short-lived reminders."] }));
      r.notification({
        name: "reminder",
        catalog: notice("reminders", 1, { channels: { email: "on" } }),
      });
      r.notification({ name: "plain" });
    }),
  ],
});

type Message = { readonly at?: Date; readonly priority?: "critical" };

/**
 * The mails of one type to one person. `send` queues one and runs the waiting jobs, `run` runs
 * them again; a job that did not defer is finished. Both answer with what became of all of them.
 */
function mailbox(person: Account, type = REMINDER) {
  const before = transport.sent.length;
  const waits: number[] = [];
  let jobs: Awaited<ReturnType<typeof notify>> = [];

  async function run(at?: Date) {
    if (at) setSystemTime(at);
    const deferred: typeof jobs = [];
    for (const job of jobs) {
      const onDefer = (delayMs: number) => {
        waits.push(delayMs);
        deferred.push(job);
      };
      await deliverySendJob(job, jobContext(person.tenantId, { canDefer: true, onDefer }));
    }
    jobs = deferred;
    return {
      mails: transport.sent.slice(before).map((mail) => mail.to),
      waits: [...waits],
      log: (await attemptsOf(person, type)).map(outcomeOfAttempt).sort(),
    };
  }
  async function send({ at = QUEUED_AT, priority }: Message = {}) {
    const urgent = priority !== undefined && { priority };
    jobs.push(...(await notify(person, undefined, { type, at, ...urgent })));
    return run();
  }
  return { send, run };
}

const atOnce = (person: Account) => ({
  mails: [mailAddressOf(person.id)],
  waits: [],
  log: ["sent"],
});

describe("quiet hours", () => {
  // 06:30 and 22:30 in Tokyo, while the tenant's own clock says 22:30 and 14:30 in Berlin.
  const HALF_AN_HOUR_BEFORE_END = new Date("2027-01-09T21:30:00Z");
  const END = new Date("2027-01-09T22:00:00Z");
  const EARLY_IN_THE_NIGHT = new Date("2027-01-09T13:30:00Z");
  const early = (laterMs: number) => new Date(EARLY_IN_THE_NIGHT.getTime() + laterMs);
  const heldBack = { mails: [], waits: [RECHECK_MS], log: ["queued:quiet_hours"] };
  const night = { enabled: true, from: "22:00", to: "07:00" };

  const setQuietHours = (person: Account, body: Record<string, unknown> = night) =>
    stack.http.writeOk(DeliveryHandlers.setQuietHours, body, person);
  const quietHoursOf = async (person: Account) => {
    const { quietHours, quietHoursTimeZone } = await stack.http.queryOk<NotificationSettingsResult>(
      DeliveryQueries.notificationSettings,
      {},
      person,
    );
    return { quietHours, quietHoursTimeZone };
  };
  async function memberInTokyo(): Promise<Account> {
    const person = await member();
    const [user] = await selectMany<{ version: number }>(stack.db, userTable, { id: person.id });
    const update = { id: person.id, version: user?.version, changes: { timezone: "Asia/Tokyo" } };
    await stack.http.writeOk("user:write:user:update", update, person);
    return person;
  }

  test("a notice waits, shows why, and goes out when the window ends", async () => {
    const person = await memberInTokyo();
    await setQuietHours(person);
    const { send, run } = mailbox(person);
    expect(await send({ at: HALF_AN_HOUR_BEFORE_END })).toEqual(heldBack);
    const sent = { ...atOnce(person), waits: [RECHECK_MS] };
    expect(await run(END)).toEqual(sent);
    expect(await run()).toEqual(sent);
  });

  test("a waiting notice goes out at the next check after the window is switched off", async () => {
    const person = await memberInTokyo();
    await setQuietHours(person);
    const { send, run } = mailbox(person);
    expect(await send({ at: EARLY_IN_THE_NIGHT })).toEqual(heldBack);
    await setQuietHours(person, { enabled: false });
    expect(await run(early(RECHECK_MS))).toEqual({ ...atOnce(person), waits: [RECHECK_MS] });
  });

  test("a notice whose lifetime ends inside the window is dropped", async () => {
    const person = await memberInTokyo();
    await setQuietHours(person);
    const { send, run } = mailbox(person);
    expect(await send({ at: EARLY_IN_THE_NIGHT })).toEqual(heldBack);
    expect(await run(early(HOUR_MS + 60_000))).toEqual({ ...heldBack, log: ["skipped:expired"] });
  });

  test.each<[string, string, Message]>([
    ["an alarm", FIRE, {}],
    ["a security mail", LOGIN, {}],
    ["a notice sent with critical priority", REMINDER, { priority: "critical" }],
  ])("%s goes out at once", async (_name, type, message) => {
    const person = await memberInTokyo();
    await setQuietHours(person);
    const { send } = mailbox(person, type);
    expect(await send({ at: EARLY_IN_THE_NIGHT, ...message })).toEqual(atOnce(person));
  });

  test("without quiet hours, also after switching them off again, nothing waits", async () => {
    const person = await memberInTokyo();
    const zone = { quietHoursTimeZone: "Asia/Tokyo" };
    expect(await quietHoursOf(person)).toEqual({ quietHours: null, ...zone });
    await setQuietHours(person);
    await setQuietHours(person, { ...night, from: "23:00" });
    const later = { from: "23:00", to: "07:00" };
    expect(await quietHoursOf(person)).toEqual({ quietHours: later, ...zone });
    await setQuietHours(person, { enabled: false });
    expect(await quietHoursOf(person)).toEqual({ quietHours: null, ...zone });
    expect(await mailbox(person).send({ at: EARLY_IN_THE_NIGHT })).toEqual(atOnce(person));
  });

  test("each person sets and reads only their own window", async () => {
    const [first, second] = [await memberInTokyo(), await memberInTokyo()];
    await setQuietHours(first, { ...night, userId: second.id });
    expect((await quietHoursOf(first)).quietHours).toEqual({ from: "22:00", to: "07:00" });
    expect((await quietHoursOf(second)).quietHours).toBeNull();
  });

  test.each([
    { enabled: true, from: "22:00", to: "22:00" },
    { enabled: true, from: "24:00", to: "07:00" },
    { enabled: true, from: "22:00" },
  ])("refuses %p", async (body) => {
    const person = userOfNewTenant(["Member"]);
    const response = await stack.http.write(DeliveryHandlers.setQuietHours, body, person);
    expect(response.status).toBe(400);
  });
});

describe("a hold", () => {
  const hold = (scope: Record<string, unknown>) => holdDelivery(stack, scope);
  /** Releases it a minute later: discarding drops only what was queued before the release. */
  const release = (id: string, mode: "send" | "discard") => {
    setSystemTime(new Date(Date.now() + 60_000));
    return releaseHold(stack, id, mode);
  };
  const held = { mails: [], waits: [expect.any(Number)], log: ["queued:held"] };

  type HoldRow = {
    readonly id: string;
    readonly waiting: number;
    readonly state: string;
    readonly setByUserId: string | null;
    readonly releasedByUserId: string | null;
  };
  const listedHolds = async () =>
    (await stack.http.queryOk<{ rows: HoldRow[] }>(DeliveryQueries.holds, {}, operator)).rows;
  const listedHold = async (id: string) => (await listedHolds()).find((row) => row.id === id);

  /** A mail that waits because its tenant is held. */
  async function heldMail(type = REMINDER, scope = {}) {
    const person = await member();
    const { id } = await hold({ heldTenantId: person.tenantId, ...scope });
    const { send, run } = mailbox(person, type);
    expect(await send()).toEqual(held);
    return { person, id, send, run };
  }

  test.each<[string, Record<string, unknown>, number]>([
    ["without any scope", {}, 422],
    ["of a tenant that is no id", { heldTenantId: "acme" }, 400],
    ["of an unknown channel", { channel: "e-mail" }, 400],
    ["of a channel that never waits", { channel: "inApp" }, 400],
    ["of an unknown message", { notificationType: "app:notify:nonsense" }, 400],
    ["of a security mail", { notificationType: LOGIN }, 400],
  ])("%s is refused", async (_name, scope, status) => {
    const payload = { reason: "Provider incident", ...scope };
    const response = await stack.http.write(DeliveryHandlers.holdDelivery, payload, operator);
    expect(response.status).toBe(status);
  });

  test("can be set only by a system admin", async () => {
    const payload = { reason: "Provider incident", everything: true };
    const admin = userOfNewTenant(["TenantAdmin"]);
    const response = await stack.http.write(DeliveryHandlers.holdDelivery, payload, admin);
    expect(response.status).toBe(403);
  });

  test("the form offers only what a hold can stop", async () => {
    const options = async (kind: "message" | "channel") => {
      const { rows } = await stack.http.queryOk<{ rows: { value: string }[] }>(
        DeliveryQueries.holdOptions,
        { kind },
        operator,
      );
      return rows.map((row) => row.value);
    };
    const messages = await options("message");
    expect(messages).toContain(REMINDER);
    expect(messages).not.toContain(LOGIN);
    expect(await options("channel")).toEqual(["email"]);
  });

  test("released with send lets out exactly one mail, 'held' shows once meanwhile", async () => {
    const { person, id, run } = await heldMail();
    const { waits, ...stillHeld } = await run();
    expect(stillHeld).toEqual({ mails: [], log: held.log });
    expect(waits).toHaveLength(2);
    expect(Math.max(...waits)).toBeLessThanOrEqual(RECHECK_MS);
    expect((await listedHold(id))?.waiting).toBe(1);

    await release(id, "send");
    expect(await run()).toEqual({ ...atOnce(person), waits });
    expect(await run()).toEqual({ ...atOnce(person), waits });
  });

  test("released after the mail's lifetime sends nothing", async () => {
    const { id, run } = await heldMail();
    await release(id, "send");
    const later = new Date(QUEUED_AT.getTime() + 2 * HOUR_MS);
    expect(await run(later)).toEqual({ ...held, log: ["skipped:expired"] });
  });

  test("released with discard drops the waiting mail, a new one goes out", async () => {
    const { person, id, run, send } = await heldMail();
    await release(id, "discard");
    expect(await run()).toEqual({ ...held, log: ["skipped:held"] });
    const { mails, log } = await send({ at: new Date(Date.now() + 1000) });
    expect(mails).toEqual([mailAddressOf(person.id)]);
    expect(log).toEqual(["sent", "skipped:held"]);
  });

  test("of a message type without a catalog entry can be discarded too", async () => {
    const { id, run } = await heldMail(PLAIN, { notificationType: PLAIN });
    await release(id, "discard");
    expect(await run()).toEqual({ ...held, log: ["skipped:held"] });
  });

  test("of everything wins over a tenant chosen before, but not over security mails", async () => {
    const person = await member();
    const { id } = await hold({ everything: true, heldTenantId: crypto.randomUUID() });
    expect(await mailbox(person).send()).toEqual(held);
    expect(await mailbox(person, LOGIN).send()).toEqual(atOnce(person));
    // "discard" would drop the mails that other tests queue at the same instant.
    await release(id, "send");
  });

  test("of another tenant does not touch this one", async () => {
    const person = await member();
    await hold({ heldTenantId: crypto.randomUUID() });
    expect(await mailbox(person).send()).toEqual(atOnce(person));
  });

  test("is listed with who set and who released it, and is released once", async () => {
    const setter = colleagueOf(operator, ["SystemAdmin"]);
    const releaser = colleagueOf(operator, ["SystemAdmin"]);
    const { id } = await holdDelivery(stack, { heldTenantId: crypto.randomUUID() }, setter);
    await releaseHold(stack, id, "discard", releaser);
    expect(await listedHold(id)).toMatchObject({
      setByUserId: setter.id,
      releasedByUserId: releaser.id,
    });
    const again = { id, mode: "send" };
    expect((await stack.http.write(DeliveryHandlers.releaseHold, again, operator)).status).toBe(
      422,
    );
  });

  test("stays listed while active, behind more released ones than the history shows", async () => {
    const active = await hold({ heldTenantId: crypto.randomUUID() });
    const holdAndRelease = async () => {
      const released = await hold({ heldTenantId: crypto.randomUUID() });
      await release(released.id, "discard");
    };
    await Promise.all(Array.from({ length: 201 }, holdAndRelease));
    const rows = await listedHolds();
    expect(rows.map((row) => row.id)).toContain(active.id);
    expect(rows.filter((row) => row.state !== "active")).toHaveLength(200);
  });
});
