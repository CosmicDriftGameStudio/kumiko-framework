// What waits for the collected mail, and what is judged again right before that mail goes out.

import { describe, expect, setSystemTime, test } from "bun:test";
import { createTenantDataDestroyDb, createTenantDb } from "@cosmicdrift/kumiko-framework/db";
import { createSystemUser, defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import {
  colleagueOf,
  probeWriteHandler,
  seedRow,
  updateRows,
} from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import type { Account } from "../../__tests__/account-stage.ts";
import { USER_STATUS, userTable } from "../../user/schema/user.ts";
import {
  deliveryCollectedItemDeleteHook,
  deliveryCollectedItemExportHook,
} from "../../user-data-rights-defaults/hooks/delivery-collected-item.userdata-hook.ts";
import { hashUnsubscribeAddress } from "../address-opt-out.ts";
import { COLLECTED_MAIL_NOTIFICATION, DeliveryHandlers } from "../constants.ts";
import { supportsCollected } from "../notification-catalog.ts";
import { catalogCategories } from "../notification-settings-view.ts";
import { notificationPolicyTenantDestroyHook } from "../policy-tenant-destroy.ts";
import {
  notificationAddressBlocksTable,
  notificationAddressOptOutsTable,
  notificationPreferencesTable,
} from "../tables.ts";
import {
  AFTER_NINE,
  categoryTexts,
  chooseMode,
  DEADLINE,
  deliverySuite,
  endAbsence,
  enterAbsence,
  FIRE,
  holdDelivery,
  LATER_THAT_MORNING,
  LOGIN,
  leaveTenant,
  markRead,
  NEXT_COLLECTION,
  notice,
  operator,
  PROMO,
  QUEUED_AT,
  REPORT,
  releaseHold,
  setTeamDefault,
} from "./delivery-stage.ts";

const MAIL_ONLY = "recheck:notify:mailonly";
const recheckApp = defineFeature("recheck", (r) => {
  r.systemScope();
  r.requires({ features: ["delivery"] });
  r.translations(categoryTexts({ mailonly: ["Mail only", "Only by mail."] }));
  const byMail = { channels: { email: "on" } } as const;
  r.notification({ name: "mailonly", catalog: notice("mailonly", 7 * 24, byMail) });
  // Phone only: it shares the category but never uses the mail channel.
  r.notification({
    name: "deadlinepush",
    catalog: notice("deadlines", 12, { channels: { push: "on" } }),
    templates: { push: () => ({ title: "A deadline is near" }) },
  });
  const resolve = probeWriteHandler(
    "resolve",
    z.object({ subjectKey: z.string() }),
    (ctx, payload, user) =>
      ctx.dispatch.writeAs(createSystemUser(user.tenantId), DeliveryHandlers.withdraw, payload),
    ["User"],
  );
  r.writeHandler({ ...resolve, systemScope: true });
});

const suite = deliverySuite({ features: [recheckApp] });
const { stack, settings, member, memberWithItem, queueItem, collect, mailsTo, waiting } = suite;
const { attemptsOf, fateOf } = suite;

const ONE_ITEM = "1 new notification in Acme";
const WAITING = { mails: [], waiting: 1, log: ["queued:collected"] };
const IN_ONE_MAIL = { mails: [ONE_ITEM], waiting: 0, log: ["skipped:collected_into"] };
const dropped = (reason: string) => ({ mails: [], waiting: 0, log: [`skipped:${reason}`] });
const TWO_DAYS_LATER = new Date("2026-06-12T07:30:00Z");

/** A row of the person's tenant that no command writes this directly. */
const store = (
  { tenantId }: Account,
  table: Parameters<typeof seedRow>[1],
  values: Record<string, unknown>,
) =>
  seedRow(
    stack.db,
    table,
    { id: crypto.randomUUID(), tenantId, ...values },
    { projectionOnly: "test puts the address or old choice of the person into its state" },
  );

const unsubscribe = (person: Account, address: string) =>
  store(person, notificationAddressOptOutsTable, {
    addressHash: hashUnsubscribeAddress(address),
    notificationType: DEADLINE,
    channel: "email",
  });

describe("collecting instead of sending", () => {
  test("an item waits with its address, the person gets nothing yet, and the log says why", async () => {
    const person = await memberWithItem();
    expect(await fateOf(person)).toEqual(WAITING);
    expect((await attemptsOf(person))[0]?.recipientAddress).toEqual(expect.any(String));
  });

  test("nothing waiting: no mail", async () => {
    expect(await collect(await member("collected"))).toBe(0);
  });

  test("items that arrived after the collection time wait for the next one", async () => {
    const person = await memberWithItem(undefined, { at: new Date("2026-06-10T08:00:00Z") });
    await collect(person);
    expect(await fateOf(person)).toEqual(WAITING);
    await collect(person, { at: NEXT_COLLECTION });
    expect(await fateOf(person)).toEqual(IN_ONE_MAIL);
  });

  test("an old switch-off of all mail does not stop the collected mail", async () => {
    const person = await member("collected");
    await store(person, notificationPreferencesTable, {
      userId: person.id,
      notificationType: "*",
      channel: "email",
      enabled: false,
    });
    await queueItem(person);
    await collect(person);
    expect(await fateOf(person)).toEqual(IN_ONE_MAIL);
  });
});

describe("what is not collected", () => {
  test("critical priority goes out at once and alone", async () => {
    const person = await memberWithItem({ title: "Server on fire" }, { priority: "critical" });
    expect(await fateOf(person)).toMatchObject({ mails: ["Server on fire"], waiting: 0 });
  });

  test.each([
    ["a security notification", LOGIN],
    ["an alarm", FIRE],
  ])("%s is never collected and cannot be set to collected", async (_name, type) => {
    const person = await member();
    expect((await chooseMode(stack, person, type, "collected")).ok).toBe(false);
    await queueItem(person, { title: "Urgent" }, { type });
    expect(await fateOf(person, type)).toMatchObject({ mails: ["Urgent"], waiting: 0 });
  });

  test("a person on immediate gets the mail at once and nothing waits", async () => {
    const person = await member("immediate");
    await queueItem(person, { title: "Plain old" });
    expect(await fateOf(person)).toMatchObject({ mails: ["Plain old"], waiting: 0 });
  });

  test("a team default of collected cannot be set for a security category", async () => {
    const team = await member();
    const collected = { category: "logins", mode: "collected" };
    expect((await setTeamDefault(stack, team, collected)).ok).toBe(false);
  });

  test("a default for a role collects only the people with that role", async () => {
    const intern = await member(undefined, { roles: ["Member", "Praktikum"] });
    const clerk = await member(undefined, { tenantId: intern.tenantId });
    const forInterns = { category: "deadlines", mode: "collected", role: "Praktikum" };
    expect((await setTeamDefault(stack, intern, forInterns)).ok).toBe(true);
    await queueItem(intern, { title: "For the intern" });
    await queueItem(clerk, { title: "For the clerk" });
    expect(await fateOf(intern)).toEqual(WAITING);
    expect(await fateOf(clerk)).toMatchObject({ mails: ["For the clerk"], waiting: 0 });
    await collect(intern);
    expect(await fateOf(intern)).toEqual(IN_ONE_MAIL);
  });
});

describe("what can be collected", () => {
  test("marketing and mail-only kinds are not offered, normal notices are", () => {
    const offered = catalogCategories(stack.registry).map((info) => [
      info.category,
      info.collectedChannels,
    ]);
    expect(Object.fromEntries(offered)).toMatchObject({
      deadlines: ["email"],
      promos: [],
      mailonly: [],
    });
  });

  test.each([PROMO, MAIL_ONLY])("a choice for %s is refused", async (type) => {
    const person = await member();
    expect((await chooseMode(stack, person, type, "collected")).ok).toBe(false);
  });

  test("a notification of the category that never goes by mail does not block the choice", async () => {
    const person = await member();
    for (const mode of ["when-unread", "collected"] as const) {
      expect((await chooseMode(stack, person, "category:deadlines", mode)).ok).toBe(true);
    }
    await queueItem(person);
    expect(await waiting(person)).toHaveLength(1);
  });

  test.each([
    [24, [9, 15], true],
    [24, [9], false],
    [26, [9], true],
    [19, [9, 15], false],
  ])(
    "a lifetime of %d hours must span the largest gap of %j plus two hours: %p",
    (lifetime, hours, possible) => {
      const daily = stack.registry.getAllNotifications().get(DEADLINE)?.catalog;
      if (daily === undefined) throw new Error("the deadline has no catalog entry");
      const entry = { ...daily, timeToLiveMinutes: lifetime * 60 };
      expect(daily.timeToLiveMinutes).toBe(24 * 60);
      expect(supportsCollected(entry, "email", hours)).toBe(possible);
    },
  );
});

describe("the re-check before the mail", () => {
  const deletePerson = ({ id }: Account) =>
    updateRows(
      stack.db,
      userTable,
      { status: USER_STATUS.Deleted },
      { id },
      { projectionOnly: "test marks the person as deleted" },
    );
  const blockAddress = (person: Account) =>
    store(person, notificationAddressBlocksTable, {
      addressHash: hashUnsubscribeAddress(`${person.id}@mail.test`),
      reason: "undeliverable",
      active: true,
    });
  const nothing = async () => {};

  test.each<[string, string, (person: Account) => Promise<unknown>, Date]>([
    ["read in the app", "already_read", (person) => markRead(stack, person), AFTER_NINE],
    ["no longer a member", "not_a_member", (person) => leaveTenant(stack, person), AFTER_NINE],
    [
      "switched to never",
      "preference_disabled",
      (person) => chooseMode(stack, person, DEADLINE, "never"),
      AFTER_NINE,
    ],
    ["older than its 24 hours", "expired", nothing, TWO_DAYS_LATER],
    [
      "unsubscribed with the address it waits for",
      "unsubscribed",
      (person) => unsubscribe(person, `${person.id}@mail.test`),
      AFTER_NINE,
    ],
    // The mail goes to the sealed address, the account itself holds another one by now.
    [
      "unsubscribed with the address the person has now",
      "unsubscribed",
      (person) => unsubscribe(person, person.email),
      AFTER_NINE,
    ],
  ])("%s: the item ends as %s, and no empty mail", async (_name, reason, spoil, at) => {
    const person = await memberWithItem();
    await spoil(person);
    expect(await collect(person, { at })).toBe(0);
    expect(await fateOf(person)).toEqual(dropped(reason));
  });

  test("a blocked address: the item ends with that reason and nothing waits on", async () => {
    const person = await memberWithItem();
    await blockAddress(person);
    await collect(person);
    expect(await fateOf(person)).toEqual(dropped("address_blocked"));
  });

  test.each([
    ["", "recipient_deleted", AFTER_NINE],
    [" and expired", "expired", TWO_DAYS_LATER],
  ])("deleted person%s: ends as %s without an address", async (_name, reason, at) => {
    const person = await memberWithItem();
    await deletePerson(person);
    await collect(person, { at });
    expect(await fateOf(person)).toEqual(dropped(reason));
    expect((await attemptsOf(person))[0]?.recipientAddress).toBeNull();
  });

  test("two types of one person are each judged by their own setting", async () => {
    const person = await member("collected", { types: [DEADLINE, REPORT] });
    await queueItem(person, { title: "Kept line" });
    await queueItem(person, { title: "Dropped line" }, { type: REPORT });
    await chooseMode(stack, person, REPORT, "never");
    await collect(person);
    expect(await fateOf(person)).toEqual(IN_ONE_MAIL);
    expect(mailsTo(person)[0]?.html).toContain("Kept line");
    expect(JSON.stringify(mailsTo(person))).not.toContain("Dropped line");
    expect((await fateOf(person, REPORT)).log).toEqual(["skipped:preference_disabled"]);
  });

  test("withdrawn while waiting: not in the mail", async () => {
    const person = await memberWithItem(undefined, { subjectKey: "case-1" });
    expect(await fateOf(person)).toEqual(WAITING);
    const caller = colleagueOf({ ...operator, tenantId: person.tenantId }, ["User"]);
    await stack.http.writeOk("recheck:write:resolve", { subjectKey: "case-1" }, caller);
    await collect(person);
    expect(await fateOf(person)).toMatchObject({ mails: [], waiting: 0 });
  });

  test("switched back to immediate: the waiting item still goes out with the next collected mail", async () => {
    const person = await memberWithItem({ title: "Waiting one" });
    await chooseMode(stack, person, DEADLINE, "immediate");
    await queueItem(person, { title: "New one" });
    expect(mailsTo(person).map((mail) => mail.subject)).toEqual(["New one"]);
    await collect(person);
    expect(mailsTo(person).map((mail) => mail.subject)).toEqual(["New one", ONE_ITEM]);
    expect(mailsTo(person)[1]?.html).toContain("Waiting one");
  });

  test("an ended substitution drops the copy that already waits, not the original", async () => {
    const anna = await member("collected");
    const ben = await member("collected", { tenantId: anna.tenantId });
    await enterAbsence(stack, anna, ben, "2026-06-10", "2026-06-30", QUEUED_AT);
    await queueItem(anna);
    expect(await waiting(ben)).toHaveLength(1);
    setSystemTime(new Date("2026-06-10T05:00:00Z"));
    await endAbsence(stack, anna);
    await collect(anna);
    expect(await fateOf(ben)).toEqual(dropped("withdrawn"));
    expect(await fateOf(anna)).toEqual(IN_ONE_MAIL);
  });
});

describe("an operator hold stops the collected items too", () => {
  test.each([
    ["the notification type", { notificationType: DEADLINE }],
    ["the channel", { channel: "email" }],
  ])(
    "a hold on %s keeps the item waiting, its release puts it in the next mail",
    async (_, scope) => {
      const person = await memberWithItem({ title: "Held one" });
      const { id } = await holdDelivery(stack, { heldTenantId: person.tenantId, ...scope });
      await collect(person);
      expect(await fateOf(person)).toMatchObject({ mails: [], waiting: 1 });
      expect(await attemptsOf(person, COLLECTED_MAIL_NOTIFICATION)).toEqual([]);

      await releaseHold(stack, id, "send");
      await collect(person, { at: LATER_THAT_MORNING });
      expect(await fateOf(person)).toEqual(IN_ONE_MAIL);
      expect(mailsTo(person)[0]?.html).toContain("Held one");
    },
  );

  test("release with discard ends the item as held and sends nothing", async () => {
    const person = await memberWithItem();
    setSystemTime(new Date("2026-06-10T04:05:00Z"));
    const { id } = await holdDelivery(stack, { heldTenantId: person.tenantId, channel: "email" });
    await releaseHold(stack, id, "discard");
    await collect(person, { at: LATER_THAT_MORNING });
    expect(await fateOf(person)).toEqual(dropped("held"));
  });

  test("a stopped channel keeps the items, and they go out once it runs again", async () => {
    const person = await memberWithItem();
    settings.mailStopped = true;
    await collect(person);
    expect(await fateOf(person)).toEqual(WAITING);
    // Nothing was built for the stopped channel, so no attempt of the collected mail exists either.
    expect(await attemptsOf(person, COLLECTED_MAIL_NOTIFICATION)).toEqual([]);
    settings.mailStopped = false;
    await collect(person, { at: LATER_THAT_MORNING });
    expect(await fateOf(person)).toEqual(IN_ONE_MAIL);
  });
});

describe("deleted data", () => {
  test("a forgotten person's waiting items go, nobody else's, and nothing is sent to them", async () => {
    const gone = await memberWithItem({ title: "Forgotten" });
    const stays = await member("collected", { tenantId: gone.tenantId });
    await queueItem(stays, { title: "Kept" });
    const { id: userId, tenantId } = gone;
    const db = createTenantDb({ db: stack.db, tenantId, mode: "tenant" });
    const context = { db, registry: stack.registry, tenantId, userId };
    expect((await deliveryCollectedItemExportHook(context))?.rows).toHaveLength(1);
    await deliveryCollectedItemDeleteHook(context, "delete");
    await deliveryCollectedItemDeleteHook(context, "delete");
    expect(await fateOf(gone)).toEqual(dropped("recipient_deleted"));
    expect(await fateOf(stays)).toEqual(WAITING);
    await collect(gone);
    expect(await fateOf(gone)).toEqual(dropped("recipient_deleted"));
    expect(await fateOf(stays)).toEqual(IN_ONE_MAIL);
  });

  test("tenant destruction removes the waiting items of that tenant and keeps those of another", async () => {
    const mine = await memberWithItem();
    const theirs = await memberWithItem();
    const { tenantId } = mine;
    const result = await notificationPolicyTenantDestroyHook({
      db: createTenantDataDestroyDb({
        db: stack.db,
        tenantId,
        grants: {
          unsafeRaw: { reason: "test: destroy hook of the waiting items", grants: ["unsafeRaw"] },
        },
      }),
      registry: stack.registry,
      tenantId,
    });
    expect(result.done).toBe(true);
    expect(await waiting(mine)).toEqual([]);
    expect(await waiting(theirs)).toHaveLength(1);
  });
});
