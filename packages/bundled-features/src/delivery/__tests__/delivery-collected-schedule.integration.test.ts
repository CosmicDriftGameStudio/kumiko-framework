// When the collected mail goes out: the hours of the app, the zone of each tenant, and what the
// settings screens and the delivery log say about it.

import { beforeAll, describe, expect, setSystemTime, test } from "bun:test";
import { defineFeature, type TenantId } from "@cosmicdrift/kumiko-framework/engine";
import { isValidIanaTimeZone } from "@cosmicdrift/kumiko-framework/time";
import { localeDe } from "@cosmicdrift/kumiko-locale-de";
import { runJob, seedRow, seedRows, updateRows } from "@cosmicdrift/kumiko-testing/helpers";
import { type Account, storedTenant } from "../../__tests__/account-stage.ts";
import { configValuesTable } from "../../config/table.ts";
import { seedTenantMembership } from "../../tenant/seeding.ts";
import { resolveCollectedMailHours } from "../collected-mail.ts";
import { collectedMailWakeJob } from "../collected-mail-wake.ts";
import { COLLECTED_MAIL_NOTIFICATION, DeliveryQueries } from "../constants.ts";
import { requireTenantScopedDeps } from "../jobs.ts";
import { mailFooterNoteFor } from "../mail-footer-note.ts";
import { catalogEntryOf } from "../notification-catalog.ts";
import { deliveryAttemptsTable } from "../tables.ts";
import {
  AFTER_NINE,
  adminOf,
  categoryTexts,
  chooseMode,
  deliverySuite,
  notice,
  operator,
  QUEUED_AT,
  setTeamDefault,
} from "./delivery-stage.ts";

const NINETEEN_HOURS = "nineteen:notify:hours";
const nineteen = defineFeature("nineteen", (r) => {
  r.requires({ features: ["delivery"] });
  r.translations(categoryTexts({ updates: ["Updates", "Updates."] }));
  r.notification({ name: "hours", catalog: notice("updates", 19) });
});
const threeTimesADay = { collectedMailHours: [8, 12, 16], features: [nineteen] };

const WAITING = { mails: [], waiting: 1, log: ["queued:collected"] };
const nineteenHours = { types: [NINETEEN_HOURS] };

test("resolveCollectedMailHours lists the hours once and in order", () => {
  expect(resolveCollectedMailHours([15, 9, 9])).toEqual([9, 15]);
});

describe("an app with the default hours 9 and 15", () => {
  const suite = deliverySuite({ features: [nineteen] });
  const { stack, member, memberWithItem, queueItem, collect, attemptsOf, fateOf } = suite;

  const ZONE_KEY = "tenant:config:timezone";
  // A stored row: no command would accept a broken zone.
  const storeZone = (tenantId: TenantId, zone: string) =>
    seedRow(
      stack.db,
      configValuesTable,
      {
        id: crypto.randomUUID(),
        tenantId,
        key: ZONE_KEY,
        value: JSON.stringify(zone),
        userId: null,
      },
      { projectionOnly: "test gives the tenant a time zone" },
    );

  test("a notice that lives 19 hours cannot be set to collected", async () => {
    const saved = await chooseMode(stack, await member(), NINETEEN_HOURS, "collected");
    expect(saved.ok).toBe(false);
  });

  test("in a zone with a half-hour offset the mail goes out at 9:00 local time", async () => {
    // 08:30 in Kolkata; the first collection time after it is 09:00 = 03:30Z
    const person = await memberWithItem(undefined, { at: new Date("2026-06-10T03:00:00Z") });
    await collect(person, { at: new Date("2026-06-10T03:30:00Z"), zone: "Asia/Kolkata" });
    expect((await fateOf(person)).mails).toHaveLength(1);
  });

  // The zone the job runner gives a job: the tenant's config value if valid, else UTC.
  async function zoneOfJob(tenantId: TenantId): Promise<string> {
    const zone = await suite.jobContext(tenantId).config?.(ZONE_KEY);
    return typeof zone === "string" && isValidIanaTimeZone(zone) ? zone : "UTC";
  }

  test.each([
    ["no zone of its own", [], "Europe/Berlin", "2026-06-10T13:00:00Z"],
    ["a broken zone", ["Mars/Olympus"], "UTC", "2026-06-10T09:00:00Z"],
    ["a zone", ["Asia/Tokyo"], "Asia/Tokyo", "2026-06-11T00:00:00Z"],
  ])(
    "another tenant with %s: the person's settings and the job count in the same zone",
    async (_name, zones, zone, nextAt) => {
      const tenants = [await storedTenant(stack), await storedTenant(stack)] as const;
      const [home, other] = tenants;
      await storeZone(home, "America/New_York");
      for (const stored of zones) await storeZone(other, stored);
      const person = await member(undefined, { tenants });
      setSystemTime(AFTER_NINE);
      const settings = await stack.http.queryOk<{ collectedMail: unknown }>(
        DeliveryQueries.notificationSettings,
        {},
        person,
      );
      expect(settings.collectedMail).toMatchObject({
        hours: [9, 15],
        timeZoneByTenant: { [home]: "America/New_York", [other]: zone },
        nextAtByTenant: { [home]: "2026-06-10T13:00:00Z", [other]: nextAt },
      });
      expect(await zoneOfJob(other)).toBe(zone);
    },
  );

  test("the team settings carry the hours, the next time and the zone of the tenant", async () => {
    const tenantId = await storedTenant(stack);
    await storeZone(tenantId, "Asia/Tokyo");
    setSystemTime(QUEUED_AT);
    const settings = await stack.http.queryOk<{ collectedMail: unknown }>(
      "delivery:query:team-notification-settings",
      {},
      adminOf({ tenantId }),
    );
    expect(settings.collectedMail).toMatchObject({
      hours: [9, 15],
      timeZone: "Asia/Tokyo",
      nextAt: "2026-06-10T06:00:00Z",
    });
  });

  describe("the delivery log", () => {
    type LogRow = {
      readonly id: string;
      readonly tenantId: string;
      readonly type: string;
      readonly collectedNextAt: string | null;
      readonly collectedTimeZone: string | null;
      readonly collectedCount: number | null;
      readonly collectedIntoAttemptId: string | null;
      readonly collectedInto: unknown;
    };

    async function logFor(reader: typeof operator): Promise<readonly LogRow[]> {
      const page = { limit: 100 };
      return (await stack.http.queryOk<{ rows: LogRow[] }>(DeliveryQueries.log, page, reader)).rows;
    }

    /** Stores one mail attempt per entry and answers with their ids. */
    async function attempts(rows: readonly Record<string, unknown>[]): Promise<string[]> {
      const stored = rows.map((row) => ({
        id: crypto.randomUUID(),
        notificationType: "logtest:deadline",
        channel: "email",
        recipientAddress: "a@example.com",
        status: "queued",
        ...row,
      }));
      await seedRows(stack.db, deliveryAttemptsTable, stored);
      return stored.map((row) => row.id);
    }

    async function berlinAndTokyo() {
      const berlin = await storedTenant(stack);
      const tokyo = await storedTenant(stack);
      await storeZone(tokyo, "Asia/Tokyo");
      return { berlin, tokyo };
    }

    test("a waiting row carries the next time in its tenant's zone; held and sent rows carry none", async () => {
      const { berlin, tokyo } = await berlinAndTokyo();
      setSystemTime(QUEUED_AT); // 06:00 in Berlin, 13:00 in Tokyo
      const ids = await attempts([
        { tenantId: berlin, error: "collected" },
        { tenantId: tokyo, error: "collected" },
        { tenantId: berlin, error: "held" },
        { tenantId: berlin, status: "sent" },
      ]);
      const rows = await logFor(operator);
      const shown = ids.map((id) => rows.find((row) => row.id === id));
      expect(shown).toMatchObject([
        { collectedTimeZone: "Europe/Berlin", collectedNextAt: "2026-06-10T07:00:00Z" },
        { collectedTimeZone: "Asia/Tokyo", collectedNextAt: "2026-06-10T06:00:00Z" },
        { collectedNextAt: null },
        { collectedNextAt: null },
      ]);
    });

    test("a sent mail counts its own items, not those of another tenant, and other rows count none", async () => {
      const { berlin, tokyo } = await berlinAndTokyo();
      const sent = { notificationType: COLLECTED_MAIL_NOTIFICATION, status: "sent" };
      const [berlinMail = "", tokyoMail = ""] = await attempts([
        { ...sent, tenantId: berlin },
        { ...sent, tenantId: tokyo },
      ]);
      const inMail = (tenantId: TenantId, collectedIntoAttemptId: string) => ({
        tenantId,
        status: "skipped",
        error: "collected_into",
        collectedIntoAttemptId,
      });
      await attempts([
        inMail(berlin, berlinMail),
        inMail(berlin, berlinMail),
        inMail(berlin, berlinMail),
        // The same mail id seen from another tenant must not be counted.
        inMail(tokyo, berlinMail),
        inMail(tokyo, tokyoMail),
      ]);

      const all = await logFor(operator);
      const rows = all.filter((row) => row.tenantId === berlin || row.tenantId === tokyo);
      const counts = rows.map((row) => [row.id, row.collectedCount]);
      const items = rows.filter((row) => row.collectedIntoAttemptId !== null);
      expect(rows).toHaveLength(7);
      expect(Object.fromEntries(counts)).toEqual({
        ...Object.fromEntries(items.map((row) => [row.id, null])),
        [berlinMail]: 3,
        [tokyoMail]: 1,
      });
      // An item names the time of its mail in the zone of its own tenant.
      const zones = { [berlin]: "Europe/Berlin", [tokyo]: "Asia/Tokyo" };
      expect(items.map((row) => row.collectedTimeZone)).toEqual(
        items.map((row) => zones[row.tenantId] ?? "no tenant of this test"),
      );

      const own = await logFor(adminOf({ tenantId: berlin }));
      expect(own.map((row) => row.tenantId)).toEqual(Array(4).fill(berlin));
      expect(own.find((row) => row.id === berlinMail)?.collectedCount).toBe(3);
    });

    test("each item stays and links to its mail, with the feedback of the sender", async () => {
      const person = await memberWithItem({ title: "One" });
      await queueItem(person, { title: "Two" });
      await collect(person);
      const mails = await attemptsOf(person, COLLECTED_MAIL_NOTIFICATION);
      expect(mails).toHaveLength(1);
      const id = mails[0]?.id;
      const linked = async () =>
        (await logFor(adminOf(person)))
          .filter((row) => row.collectedIntoAttemptId === id)
          .map((row) => row.collectedInto);
      expect(await attemptsOf(person)).toMatchObject(
        Array(2).fill({ status: "skipped", error: "collected_into", collectedIntoAttemptId: id }),
      );
      expect(await linked()).toMatchObject(Array(2).fill({ id, confirmed: null }));
      await updateRows(
        stack.db,
        deliveryAttemptsTable,
        { confirmed: true },
        { id },
        { projectionOnly: "test records the sender's delivery confirmation" },
      );
      expect(await linked()).toMatchObject(Array(2).fill({ id, confirmed: true }));
    });
  });
});

// 19 hours fit the gaps of 8, 12 and 16 o'clock but not those of the default 9 and 15.
describe("an app with the hours 8, 12 and 16", () => {
  const suite = deliverySuite(threeTimesADay);
  const { stack, member } = suite;
  const RIGHT_AWAY = "You get this email right away because it is urgent.";

  /** The footer of an urgent mail to the person. */
  function footerFor(
    { id: userId, tenantId }: Account,
    options: {
      readonly substituteFor?: string;
      readonly hasUnsubscribeLink?: boolean;
      readonly audience?: "operator";
      readonly kind?: "security";
      readonly settingsUrl?: string;
    } = {},
  ) {
    const { audience, kind, settingsUrl, hasUnsubscribeLink = false, substituteFor } = options;
    const entry = catalogEntryOf(stack.registry, NINETEEN_HOURS);
    if (entry === undefined) throw new Error("test stack incomplete");
    return mailFooterNoteFor({
      db: requireTenantScopedDeps(suite.jobContext(tenantId), tenantId).db,
      registry: stack.registry,
      tenantId,
      userId,
      entry: { ...entry, ...(audience && { audience }), ...(kind && { kind }) },
      notificationType: NINETEEN_HOURS,
      channelName: "email",
      locale: "en",
      settingsUrl,
      hasUnsubscribeLink,
      substituteFor,
    });
  }

  test("a 19 hour notice can be collected, and the send job holds it back", async () => {
    const person = await suite.memberWithItem(undefined, { type: NINETEEN_HOURS });
    expect(await suite.fateOf(person, NINETEEN_HOURS)).toEqual(WAITING);
  });

  test("the footer of an urgent mail says why it comes at once", async () => {
    expect((await footerFor(await member("collected", nineteenHours)))?.reason).toBe(RIGHT_AWAY);
  });

  test("a mail nobody can switch off says why and links the settings", async () => {
    const options = { kind: "security", settingsUrl: "https://app.example/settings" } as const;
    expect(await footerFor(await member(), options)).toEqual({
      reason: "This email is about your account, so it is always sent.",
      settings: { label: "Change notification settings", url: options.settingsUrl },
    });
  });

  test("a person in two tenants is told which one the mail comes from, also as a substitute", async () => {
    const tenants = [await storedTenant(stack, "Acme"), await storedTenant(stack, "Beta")];
    const person = await member(undefined, { tenants });
    expect((await footerFor(person))?.reason).toEndWith(" This email comes from Acme.");
    expect((await footerFor(person, { substituteFor: "Anna" }))?.reason).toBe(
      "You get this email because you are covering for Anna. This email comes from Acme.",
    );
  });

  test("a locked team default still gives the reason, and no link to the topic it holds", async () => {
    const person = await member();
    const locked = { category: "updates", mode: "collected", locked: true };
    expect((await setTeamDefault(stack, person, locked)).ok).toBe(true);
    const note = await footerFor(person, { hasUnsubscribeLink: true });
    expect(note?.reason).toBe(RIGHT_AWAY);
    expect(note?.topicLink).toBeUndefined();
    // An operator mail has no team default of its own, but its link would act on the same held topic.
    const operatorMail = { hasUnsubscribeLink: true, audience: "operator" } as const;
    const operatorNote = await footerFor(person, operatorMail);
    expect(operatorNote).toBeDefined();
    expect(operatorNote?.topicLink).toBeUndefined();
  });

  test("the time of the last collected mail comes only for a person who gets collected mail", async () => {
    const collecting = await member("collected", nineteenHours);
    const other = await member(undefined, { tenantId: collecting.tenantId });
    const lastTenantsOf = async (person: Account) => {
      await seedRow(
        stack.db,
        deliveryAttemptsTable,
        {
          id: crypto.randomUUID(),
          tenantId: person.tenantId,
          notificationType: COLLECTED_MAIL_NOTIFICATION,
          channel: "email",
          recipientId: person.id,
          status: "sent",
        },
        { projectionOnly: "test records a collected mail that went out" },
      );
      const { collectedMail } = await stack.http.queryOk<{
        collectedMail: { lastAtByTenant: Record<string, string> };
      }>(DeliveryQueries.notificationSettings, {}, person);
      return Object.keys(collectedMail.lastAtByTenant);
    };
    expect(await lastTenantsOf(collecting)).toEqual([collecting.tenantId]);
    expect(await lastTenantsOf(other)).toEqual([]);
  });
});

describe("an app whose default language is German", () => {
  beforeAll(() => localeDe());
  const suite = deliverySuite({ ...threeTimesADay, defaultLocale: "de" });

  test("a person and a tenant without a language get the collected mail in German", async () => {
    const person = await suite.memberWithItem({ title: "Neunzehn" }, { type: NINETEEN_HOURS });
    await suite.collect(person);
    const mails = suite.mailsTo(person);
    expect(mails.map((mail) => mail.subject)).toEqual(["1 neue Mitteilung in Acme"]);
    expect(mails[0]?.html).toContain("Eingegangen");
  });
});

describe("an app without the user feature", () => {
  const suite = deliverySuite({ ...threeTimesADay, withUsers: false });
  const { stack } = suite;

  test("the collected mail goes out all the same", async () => {
    const userId = crypto.randomUUID();
    const tenantId = await storedTenant(stack, "Acme");
    await seedTenantMembership(stack.db, { userId, tenantId, roles: ["Member"] });
    const person = { id: userId, tenantId, roles: ["Member"], email: "nobody@example.com" };
    expect((await chooseMode(stack, person, NINETEEN_HOURS, "collected")).ok).toBe(true);
    await suite.queueItem(person, { title: "Nineteen" }, { type: NINETEEN_HOURS });
    await suite.collect(person);
    expect(await suite.fateOf(person, NINETEEN_HOURS)).toEqual({
      mails: ["1 new notification in Acme"],
      waiting: 0,
      log: ["skipped:collected_into"],
    });
    expect(suite.mailsTo(person)[0]?.html).toContain("Nineteen");
  });
});

describe("the wake job of waiting mail", () => {
  const suite = deliverySuite();
  const NINE = Date.parse("2026-06-10T07:00:00Z");
  const THREE_PM = Date.parse("2026-06-10T13:00:00Z");

  const wakeAt = (tenantId: TenantId, dueAt: number) => ({
    name: "delivery:job:collected-mail-wake",
    payload: { tenantId, dueAt },
    jobId: `standby-collected-mail-wake-${tenantId}-${dueAt}`,
  });

  test("waiting messages share one wake at the collection time of the tenant's zone", async () => {
    const person = await suite.member("collected");
    await suite.queueItem(person, { title: "First" });
    const first = suite.wakeJobs();
    await suite.queueItem(person, { title: "Second" });
    const second = suite.wakeJobs();

    const wake = wakeAt(person.tenantId, NINE);
    expect([first, second]).toEqual([[wake], [wake]]);
  });

  test("it stays delayed until it is due and then ends", async () => {
    const tenantId = (await suite.member("collected")).tenantId;
    const delaysAt = async (at: number) => {
      setSystemTime(new Date(at));
      const delays: number[] = [];
      const ctx = suite.jobContext(tenantId, { onDefer: (delayMs) => delays.push(delayMs) });
      await collectedMailWakeJob({ tenantId, dueAt: NINE }, ctx);
      return delays;
    };
    expect(await delaysAt(QUEUED_AT.getTime())).toEqual([NINE - QUEUED_AT.getTime()]);
    expect(await delaysAt(NINE)).toEqual([]);
  });

  test("held back mail gets one wake for the next collection time", async () => {
    const person = await suite.memberWithItem();
    suite.settings.mailStopped = true;
    await suite.startCollection(person);
    expect(suite.wakeJobs()).toEqual([wakeAt(person.tenantId, THREE_PM)]);
  });

  test("once the mail is out the next run asks for no wake", async () => {
    const person = await suite.memberWithItem();
    await suite.collect(person);
    await suite.startCollection(person);
    expect(suite.wakeJobs()).toEqual([]);
  });

  test("mail sent on after its collection time is due with the next cron tick", async () => {
    const person = await suite.member("collected");
    const jobs = await suite.notify(person);
    setSystemTime(new Date("2026-06-10T07:05:00Z"));
    await suite.runSendJobs(person.tenantId, jobs);
    expect(suite.wakeJobs()).toEqual([wakeAt(person.tenantId, Date.parse("2026-06-10T07:15:00Z"))]);
  });
});

// The platform tenant has people too; here the real job runner fans the collection run out to it.
describe("the platform tenant", () => {
  const suite = deliverySuite({ realJobs: true });
  const { stack } = suite;

  test("a person who chose the combined email there gets it, with the platform named in the subject", async () => {
    const person = await suite.member("collected", { tenants: [], globalRoles: ["SystemAdmin"] });
    await suite.notify(person, { title: "Backup finished", body: "All good" });
    await stack.drainJobs();
    expect(await suite.fateOf(person)).toEqual(WAITING);
    setSystemTime(AFTER_NINE);
    await runJob(stack, "delivery:job:collected-mail");
    // The send job of the combined email is queued by the collection run itself.
    await stack.drainJobs();
    const mails = suite.mailsTo(person);
    expect(mails.map((mail) => mail.subject)).toEqual(["1 new notification in Platform"]);
    expect(mails[0]?.html).toContain("Backup finished");
  });
});
