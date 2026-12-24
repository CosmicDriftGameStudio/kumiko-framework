// "Mail only if unread" end to end with the real in-app channel, and what the footer of a mail says
// about why it comes.

import { describe, expect, setSystemTime, test } from "bun:test";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { defineFeature, SYSTEM_TENANT_ID } from "@cosmicdrift/kumiko-framework/engine";
import { type Account, storedAccount } from "../../__tests__/account-stage.ts";
import { inAppMessagesTable } from "../../channel-in-app/tables.ts";
import { seedTenant } from "../../tenant/seeding.ts";
import { DELIVERY_CHANNEL_EXTENSION } from "../constants.ts";
import { WHEN_UNREAD_WAIT_MS } from "../effective-delivery-mode.ts";
import type { ChannelResult } from "../types.ts";
import {
  categoryTexts,
  DEADLINE,
  deliverySuite,
  markRead,
  notice,
  outcomeOfAttempt,
  QUEUED_AT,
  SETTINGS_URL,
  setTeamDefault,
} from "./delivery-stage.ts";

const OVERVIEW = "unread-mail:notify:overview";

const sent: { readonly address: string; readonly footer: unknown }[] = [];
const footerProbe = defineFeature("unread-mail-probe", (r) => {
  r.requires({ features: ["delivery"] });
  r.applyExtension({
    name: DELIVERY_CHANNEL_EXTENSION,
    entity: "email",
    mode: "queued",
    resolve: async (userId: string) => `${userId}@mail.test`,
    render: async () => ({ html: "<p>x</p>", subject: "x" }),
    send: async (address: string, message): Promise<ChannelResult> => {
      sent.push({ address, footer: message.data?.["mailFooterNote"] });
      return { status: "sent" };
    },
  });
});
const overviews = defineFeature("unread-mail", (r) => {
  r.requires({ features: ["delivery"] });
  r.translations(categoryTexts({ overview: ["Daily overview", "Every morning."] }));
  r.notification({
    name: "overview-operator",
    catalog: notice("overview", 24, { audience: "operator" }),
  });
  r.notification({
    name: "overview",
    catalog: notice("overview", 24, { channels: { email: "off" } }),
  });
});

const suite = deliverySuite({ mailChannel: footerProbe, features: [overviews] });
const { stack, member } = suite;

/** Runs the mail jobs once the wait for reading is over; answers with the footers of the mails. */
async function footersAfterTheWait(
  person: Account,
  jobs: Awaited<ReturnType<typeof suite.notify>>,
): Promise<unknown[]> {
  expect(jobs).toHaveLength(1);
  setSystemTime(new Date(QUEUED_AT.getTime() + WHEN_UNREAD_WAIT_MS + 60_000));
  sent.length = 0;
  await suite.runSendJobs(person.tenantId, jobs);
  // Another address would show by itself: the mail went to the wrong person.
  return sent.map(({ address, footer }) =>
    address === `${person.id}@mail.test` ? footer : address,
  );
}

/** The footers of all mails to the person after one more notification. */
const footersOf = async (person: Account, type: string = DEADLINE) =>
  footersAfterTheWait(person, await suite.notify(person, undefined, { type }));

const logOf = async (person: Account) => (await suite.attemptsOf(person)).map(outcomeOfAttempt);

describe("mail only if unread, with the real in-app channel", () => {
  test("the app message is stored, the person reads it over HTTP, and no mail goes out", async () => {
    const person = await member("when-unread");
    const jobs = await suite.notify(person);
    const { id: userId } = person;
    expect(await selectMany(stack.db, inAppMessagesTable, { userId })).toMatchObject([
      { isRead: false },
    ]);
    await markRead(stack, person);
    expect(await footersAfterTheWait(person, jobs)).toStrictEqual([]);
    expect(await logOf(person)).toEqual(["skipped:already_read"]);
  });

  test("unread, the same job sends the mail, which says why and links the settings", async () => {
    const person = await member("when-unread");
    expect(await footersOf(person)).toEqual([
      {
        reason:
          'You get this email because you did not open the notice in the app for 15 minutes. It belongs to "Deadlines".',
        settings: { label: "Change notification settings", url: SETTINGS_URL },
      },
    ]);
    expect(await logOf(person)).toEqual(["sent"]);
  });
});

describe("the reason in the footer", () => {
  const because = (reason: string) => [expect.objectContaining({ reason })];
  const FIXED =
    'You get this email because your workspace set that "Deadlines" arrives by email. Ask someone with admin rights if you do not want this.';
  const FIXED_IF_UNREAD =
    'You get this email because you did not open the notice in the app for 15 minutes. Your workspace set that "Deadlines" then arrives by email. Ask someone with admin rights if you do not want this.';

  async function fixDefault(person: Account, mode: string, setter?: Account): Promise<void> {
    const policy = { category: "deadlines", mode, locked: true };
    expect((await setTeamDefault(stack, person, policy, setter)).ok).toBe(true);
  }
  const thomasOf = ({ tenantId }: Account) =>
    storedAccount(stack, {
      displayName: "Thomas Berger",
      roles: ["TenantAdmin"],
      tenants: [tenantId],
    });

  test.each([
    ["right away", "immediate", FIXED],
    ["only if unread", "when-unread", FIXED_IF_UNREAD],
  ])(
    "fixed to %s: names nobody and says to ask someone with admin rights",
    async (_, mode, reason) => {
      const person = await member();
      await fixDefault(person, mode, await thomasOf(person));
      expect(await footersOf(person)).toEqual(because(reason));
    },
  );

  test("setter without an account: the same words as for a setter still there", async () => {
    const person = await member();
    await fixDefault(person, "when-unread");
    expect(await footersOf(person)).toEqual(because(FIXED_IF_UNREAD));
  });

  test("a person who chose right away themselves gets their own reason, not the fixed default", async () => {
    const person = await member("immediate");
    await fixDefault(person, "when-unread", await thomasOf(person));
    expect(await footersOf(person)).toEqual(
      because('You get this email because you set "Deadlines" to arrive right away.'),
    );
  });

  test("a mail that has no place in the app is switched on or off, so nothing says right away", async () => {
    const person = await member("immediate", { types: [OVERVIEW] });
    expect(await footersOf(person, OVERVIEW)).toEqual(
      because('You get this email because "Daily overview" is set to arrive by email.'),
    );
  });

  test("fixed in the system tenant: an operator without a membership there gets the same sentence", async () => {
    await seedTenant(stack.db, { id: SYSTEM_TENANT_ID, key: "platform", name: "Platform Ops" });
    const petra = await storedAccount(stack, { displayName: "Petra Platform", tenants: [] });
    const operator = await member(undefined, { globalRoles: ["SystemAdmin"] });
    const inSystemTenant = { ...operator, tenantId: SYSTEM_TENANT_ID };
    await fixDefault(inSystemTenant, "immediate", { ...petra, roles: ["SystemAdmin"] });
    expect(await footersOf(inSystemTenant)).toEqual(because(FIXED));
  });
});
