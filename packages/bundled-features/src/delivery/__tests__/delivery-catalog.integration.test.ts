// A notification with a catalog entry is enforced when it is sent and again right before the
// queued job sends: kind decides what overrides an opt-out, channels not in the entry are skipped,
// "off" needs a setting, and time, membership, deletion and preferences are checked a second time.

import { beforeAll, beforeEach, describe, expect, setSystemTime, test } from "bun:test";
import { insertOne, selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  createSystemUser,
  defineFeature,
  SYSTEM_TENANT_ID,
} from "@cosmicdrift/kumiko-framework/engine";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import { outcomeOf, updateRows } from "@cosmicdrift/kumiko-testing/helpers";
import { unsafePushTables } from "@cosmicdrift/kumiko-testing/stack";
import { type Account, storedTenant } from "../../__tests__/account-stage.ts";
import { inAppChannel } from "../../channel-in-app/in-app-channel.ts";
import { inAppMessagesTable } from "../../channel-in-app/tables.ts";
import { tenantTable } from "../../tenant/schema/tenant.ts";
import { USER_STATUS, userTable } from "../../user/schema/user.ts";
import { DELIVERY_CHANNEL_EXTENSION, DeliveryHandlers } from "../constants.ts";
import { WHEN_UNREAD_WAIT_MS } from "../effective-delivery-mode.ts";
import { deliverySendJob } from "../jobs.ts";
import { deliveryAttemptsTable } from "../tables.ts";
import type { ChannelResult } from "../types.ts";
import { upsertPreference } from "../upsert-preference.ts";
import {
  type AttemptRow,
  categoryTexts,
  deliverySuite,
  FIRE,
  leaveTenant,
  notice,
  PROMO,
} from "./delivery-stage.ts";

// Every probe channel is queued: "sent" is observable without a transport.
const sentTo: string[] = [];
const probeChannels = defineFeature("probe-channels", (r) => {
  r.requires({ features: ["delivery"] });
  for (const name of ["inApp", "email", "push", "sms"]) {
    r.applyExtension({
      name: DELIVERY_CHANNEL_EXTENSION,
      entity: name,
      mode: "queued",
      resolve: async (userId: string) => `${userId}@${name}.test`,
      render: async () => ({ html: "<p>x</p>", subject: "x" }),
      send: async (address: string): Promise<ChannelResult> => {
        sentTo.push(address);
        return { status: "sent" };
      },
      ...(name === "inApp" && { wasRead: inAppChannel.wasRead }),
    });
  }
});

const NOTICE = "cat:notify:notice-a";
const SECURITY = "cat:notify:security-a";
const PLAIN = "cat:notify:plain-a";
const catalogFeature = defineFeature("cat", (r) => {
  r.requires({ features: ["delivery"] });
  r.translations(categoryTexts({ updates: ["Updates", "News."], account: ["Account", "Yours."] }));
  const channels = { inApp: "on", email: "on", push: "off" } as const;
  r.notification({ name: "notice-a", catalog: notice("updates", 1, { channels }) });
  r.notification({ name: "security-a", catalog: notice("account", 1, { kind: "security" }) });
  r.notification({ name: "plain-a" });
});

const suite = deliverySuite({ channels: [probeChannels], features: [catalogFeature] });
const { stack, send, member, logOf, takeSendJobs, jobContext, runSendJobs } = suite;
const data = { title: "T", body: "B" };

beforeAll(() => unsafePushTables(stack.db, { inAppMessagesTable }));
beforeEach(() => {
  sentTo.length = 0;
});

const setPreference = (person: Account, preference: Record<string, unknown>) =>
  stack.http.write(DeliveryHandlers.setPreference, preference, person);

async function choose(person: Account, notificationType: string, channel: string, value: unknown) {
  const choice = typeof value === "boolean" ? { enabled: value } : { mode: value };
  const response = await setPreference(person, { notificationType, channel, ...choice });
  expect(await outcomeOf(response)).toBe("200");
}

/** Sends to the person and answers with the queued jobs. */
async function queueFor({ id: to, tenantId }: Account, type = NOTICE, tenant = tenantId) {
  await send(tenant, type, { to, data });
  const jobs = takeSendJobs();
  expect(jobs.length).toBeGreaterThan(0);
  return jobs;
}

const setStatus = (person: Account, status: string) =>
  updateRows(
    stack.db,
    userTable,
    { status },
    { id: person.id },
    { projectionOnly: "test changes the account state between queueing and sending" },
  );

const hoursLater = (hours: number) => setSystemTime(new Date(Date.now() + hours * 3_600_000));

const OFF = "skipped:preference_disabled";

describe("which channels a notification is queued for", () => {
  type Choice = readonly [type: string, channel: string, enabled: boolean];
  const noticeQueues = (email: string, push = OFF) => [
    `email ${email}`,
    "inApp queued",
    `push ${push}`,
  ];
  const promoQueues = (email: string) => [`email ${email}`, `inApp ${OFF}`];

  const plainQueues = (without?: string) =>
    ["email", "inApp", "push", "sms"].map((channel) =>
      channel === without ? `${channel} ${OFF}` : `${channel} queued`,
    );

  type Case = [title: string, type: string, choices: Choice[], queued: string[]];
  async function expectQueued(
    type: string,
    choices: Choice[],
    queued: string[],
    priority: "critical" | "normal",
  ) {
    const person = await member();
    for (const choice of choices) await choose(person, ...choice);
    await send(person.tenantId, type, { to: person.id, data, priority });
    expect(await logOf(person.tenantId)).toEqual(queued);
    await runSendJobs(person.tenantId);
    const channels = queued
      .filter((row) => row.endsWith(" queued"))
      .map((row) => row.split(" ")[0]);
    expect(sentTo.sort()).toEqual(channels.map((channel) => `${person.id}@${channel}.test`));
  }

  test.each<Case>([
    // Channels and defaults
    [
      "a channel not in the entry is no target, an off default needs a setting",
      NOTICE,
      [],
      noticeQueues("queued"),
    ],
    [
      "a setting beats the off default",
      NOTICE,
      [[NOTICE, "push", true]],
      noticeQueues("queued", "queued"),
    ],
    ["an opt-out by name holds", NOTICE, [[NOTICE, "email", false]], noticeQueues(OFF)],
    ["marketing: no consent through the wildcard", PROMO, [["*", "email", true]], promoQueues(OFF)],
    ["marketing: consent by exact name", PROMO, [[PROMO, "email", true]], promoQueues("queued")],
    [
      "marketing: consent by category",
      PROMO,
      [["category:promos", "email", true]],
      promoQueues("queued"),
    ],
    [
      "marketing: consent by category is void while the name is off on every channel",
      PROMO,
      [
        ["category:promos", "email", true],
        [PROMO, "*", false],
      ],
      promoQueues(OFF),
    ],
    // Without a catalog
    [
      "no catalog: an opt-out by name holds",
      PLAIN,
      [[PLAIN, "inApp", false]],
      plainQueues("inApp"),
    ],
    [
      "no catalog: switched off and on again",
      PLAIN,
      [
        [PLAIN, "inApp", false],
        [PLAIN, "inApp", true],
      ],
      plainQueues(),
    ],
    [
      "no catalog: the exact name beats off for every name",
      PLAIN,
      [
        ["*", "inApp", false],
        [PLAIN, "inApp", true],
      ],
      plainQueues(),
    ],
    [
      "no catalog: of two conflicting wildcards the one that switches off wins",
      PLAIN,
      [
        ["*", "inApp", false],
        [PLAIN, "*", true],
      ],
      plainQueues("inApp"),
    ],
    [
      "no catalog: the exact name beats both wildcards",
      PLAIN,
      [
        ["*", "inApp", false],
        [PLAIN, "*", true],
        [PLAIN, "inApp", true],
      ],
      plainQueues(),
    ],
    // Category, name and wildcard rows
    [
      "a category switches a channel off",
      NOTICE,
      [["category:updates", "email", false]],
      noticeQueues(OFF),
    ],
    [
      "the exact name switches it back on",
      NOTICE,
      [
        ["category:updates", "email", false],
        [NOTICE, "email", true],
      ],
      noticeQueues("queued"),
    ],
    [
      "off for the name on every channel beats on for the category",
      NOTICE,
      [
        ["category:updates", "email", true],
        [NOTICE, "*", false],
      ],
      noticeQueues(OFF),
    ],
    [
      "on for the exact name and channel beats off on every channel",
      NOTICE,
      [
        [NOTICE, "*", false],
        [NOTICE, "email", true],
      ],
      noticeQueues("queued"),
    ],
  ])("%s", (_, type, choices, queued) => expectQueued(type, choices, queued, "normal"));

  test.each<Case>([
    ["of a notice holds", NOTICE, [[NOTICE, "email", false]], noticeQueues(OFF)],
    ["of an alarm holds", FIRE, [[FIRE, "email", false]], [`email ${OFF}`]],
    ["without a catalog is overridden", PLAIN, [[PLAIN, "email", false]], plainQueues()],
  ])("critical, and an opt-out %s", (_, type, choices, queued) =>
    expectQueued(type, choices, queued, "critical"),
  );

  test("each of several recipients gets their own verdict; ('*','*') matches nothing", async () => {
    const optedOut = await member();
    const { tenantId } = optedOut;
    const starStar = await member(undefined, { tenantId });
    const wildcard = await member(undefined, { tenantId });
    await choose(optedOut, PLAIN, "inApp", false);
    await choose(starStar, "*", "*", false);
    await choose(wildcard, "*", "inApp", false);
    await send(tenantId, PLAIN, { to: [optedOut.id, starStar.id, wildcard.id], data });
    const verdictOn = ({ id: recipientId }: Account) =>
      logOf(tenantId, { recipientId, channel: "inApp" });
    expect(await verdictOn(optedOut)).toEqual([`inApp ${OFF}`]);
    expect(await verdictOn(starStar)).toEqual(["inApp queued"]);
    expect(await verdictOn(wildcard)).toEqual([`inApp ${OFF}`]);
  });

  // No write offers this any more; rows like it exist from before the catalog.
  test.each([
    [
      "security mail, with or without critical",
      SECURITY,
      "email",
      ["email queued", "inApp queued"],
    ],
    ["in-app of a notice", NOTICE, "inApp", noticeQueues("queued")],
  ])("a stored old opt-out is ignored: %s", async (_, notificationType, channel, queued) => {
    const { id: userId, tenantId } = await member();
    const stored = await upsertPreference(
      createTenantDb({ db: stack.db, tenantId }),
      createSystemUser(tenantId),
      { tenantId, userId, notificationType, channel, enabled: false },
    );
    expect(stored.isSuccess).toBe(true);
    await send(tenantId, notificationType, { to: userId, data });
    await send(tenantId, notificationType, { to: userId, data, priority: "critical" });
    expect(await logOf(tenantId)).toEqual([...queued, ...queued].sort());
  });

  test("a channel outside the entry that the caller names is logged as not allowed", async () => {
    const { id, tenantId } = await member();
    await send(tenantId, NOTICE, { to: id, channels: ["sms"], data });
    await send(tenantId, NOTICE, { route: { sms: "+10000000" }, data });
    const log = await selectMany(stack.db, deliveryAttemptsTable, { tenantId });
    const notAllowed = { channel: "sms", status: "skipped", error: "channel_not_allowed" };
    expect(log).toHaveLength(2);
    expect(log).toContainEqual(expect.objectContaining({ ...notAllowed, recipientId: id }));
    expect(log).toContainEqual(
      expect.objectContaining({ ...notAllowed, recipientId: null, recipientAddress: null }),
    );
    expect(takeSendJobs()).toEqual([]);
  });

  test.each([FIRE, PLAIN])("a stopped channel also stops a route send of %s", async (type) => {
    const tenantId = await storedTenant(stack);
    suite.settings.mailStopped = true;
    await send(tenantId, type, { route: { email: "ops@example.com" }, data });
    expect(await logOf(tenantId, { recipientId: null })).toEqual([
      "email skipped:channel_disabled",
    ]);
    expect(takeSendJobs()).toEqual([]);
  });
});

test.each([
  ["an unknown category", { notificationType: "category:nope", enabled: false }],
  ["a security category", { notificationType: "category:account", enabled: false }],
  ["a security notification", { notificationType: SECURITY, enabled: false }],
  ["in-app of a notice", { notificationType: NOTICE, channel: "inApp", enabled: false }],
  [
    "in-app of a category of notices",
    { notificationType: "category:updates", channel: "inApp", enabled: false },
  ],
  [
    "when-unread for a channel other than mail",
    { notificationType: NOTICE, channel: "push", mode: "when-unread" },
  ],
  ["when-unread for an alarm", { notificationType: FIRE, mode: "when-unread" }],
  ["on and never at once", { notificationType: NOTICE, enabled: true, mode: "never" }],
])("setPreference refuses %s", async (_, preference) => {
  const response = await setPreference(await member(), { channel: "email", ...preference });
  expect(await outcomeOf(response)).toMatch(/^4/);
});

describe("re-check in the send job", () => {
  const PUSH_OFF = `push ${OFF}`;
  const disableTenant = ({ tenantId }: Account) =>
    updateRows(
      stack.db,
      tenantTable,
      { isEnabled: false },
      { id: tenantId },
      { projectionOnly: "test disables the tenant between queueing and sending" },
    );

  test.each<[string, string, (person: Account) => unknown, string[]]>([
    ["nothing", NOTICE, () => {}, ["email sent", "inApp sent", PUSH_OFF]],
    [
      "the message expired",
      NOTICE,
      () => hoursLater(61 / 60),
      ["email skipped:expired", "inApp skipped:expired", PUSH_OFF],
    ],
    [
      "the person left the tenant",
      NOTICE,
      (person) => leaveTenant(stack, person),
      ["email skipped:not_a_member", "inApp skipped:not_a_member", PUSH_OFF],
    ],
    [
      "the tenant was disabled",
      NOTICE,
      disableTenant,
      ["email skipped:not_a_member", "inApp skipped:not_a_member", PUSH_OFF],
    ],
    [
      "the person left the tenant, but it is about security",
      SECURITY,
      (person) => leaveTenant(stack, person),
      ["email sent", "inApp sent"],
    ],
    [
      "the person opted out of the mail",
      NOTICE,
      (person) => choose(person, NOTICE, "email", false),
      [`email ${OFF}`, "inApp sent", PUSH_OFF],
    ],
    [
      "the person asked for deletion and is in the grace period",
      NOTICE,
      (person) => setStatus(person, USER_STATUS.DeletionRequested),
      ["email sent", "inApp sent", PUSH_OFF],
    ],
  ])("between queueing and sending: %s", async (_, type, happens, log) => {
    const person = await member();
    const jobs = await queueFor(person, type);
    const isStamped = (job: Record<string, unknown>) =>
      typeof job["queuedAt"] === "number" && job["recipientIsUser"] === true;
    expect(jobs.every(isStamped)).toBe(true);
    await happens(person);
    await runSendJobs(person.tenantId, jobs);
    expect(await logOf(person.tenantId)).toEqual(log);
    const sent = log.filter((row) => row.endsWith(" sent")).map((row) => row.split(" ")[0]);
    expect(sentTo.sort()).toEqual(sent.map((channel) => `${person.id}@${channel}.test`));
  });

  test.each([SECURITY, NOTICE])(
    "%s to a person deleted in between goes nowhere and keeps no address",
    async (type) => {
      const person = await member();
      const jobs = await queueFor(person, type);
      await setStatus(person, USER_STATUS.Deleted);
      await runSendJobs(person.tenantId, jobs);
      expect(sentTo).toEqual([]);
      const log = await selectMany<AttemptRow>(stack.db, deliveryAttemptsTable, {
        tenantId: person.tenantId,
      });
      // Push is off by default for the notice and was never queued.
      const queued = log.filter((row) => row.channel !== "push");
      expect(queued.map((row) => row.channel).sort()).toEqual(["email", "inApp"]);
      const deleted = { status: "skipped", error: "recipient_deleted", recipientAddress: null };
      expect(queued).toMatchObject([deleted, deleted]);
    },
  );

  test("a payload from before the re-check runs unchanged", async () => {
    const person = await member();
    const jobs = await queueFor(person);
    const old = jobs.map(({ queuedAt: _q, recipientIsUser: _r, ...rest }) => rest);
    hoursLater(10 * 24);
    await leaveTenant(stack, person);
    await runSendJobs(person.tenantId, old);
    expect(sentTo.sort()).toEqual([`${person.id}@email.test`, `${person.id}@inApp.test`]);
  });
});

describe("only when unread", () => {
  const AFTER_THE_WAIT = (WHEN_UNREAD_WAIT_MS + 1000) / 3_600_000;

  test.each<
    [string, { read?: "it" | "another"; hours?: number; cannotWait?: true; mode?: string }, string]
  >([
    ["an unread message is sent after the wait", { hours: AFTER_THE_WAIT }, "sent"],
    ["a read one is not", { read: "it", hours: AFTER_THE_WAIT }, "skipped:already_read"],
    [
      "reading another notification does not stop the mail",
      { read: "another", hours: AFTER_THE_WAIT },
      "sent",
    ],
    [
      "a job that cannot wait decides right away instead of failing",
      { read: "it", cannotWait: true },
      "skipped:already_read",
    ],
    ["expired by then: ends as expired, not as unread", { hours: 61 / 60 }, "skipped:expired"],
    ["switched back to immediate: the mail goes at once", { mode: "immediate" }, "sent"],
    ["before that the job waits the full time", {}, "queued"],
  ])("%s", async (_, { read, hours = 0, cannotWait, mode }, fate) => {
    const person = await member();
    const { id: userId, tenantId } = person;
    await choose(person, NOTICE, "email", "when-unread");
    const queuedAt = Date.now();
    setSystemTime(new Date(queuedAt));
    const [mailJob] = (await queueFor(person)).filter((job) => job["channelName"] === "email");
    if (!mailJob) throw new Error("no mail job was queued");
    if (read) {
      const notifyCallId = read === "it" ? String(mailJob["notifyCallId"]) : "some-other-call";
      const message = { tenantId, userId, notificationType: NOTICE, title: "T", body: "B" };
      await insertOne(stack.db, inAppMessagesTable, { ...message, isRead: true, notifyCallId });
    }
    if (mode) await choose(person, NOTICE, "email", mode);
    hoursLater(hours);
    const delays: number[] = [];
    const deferral = { canDefer: !cannotWait, onDefer: (delay: number) => delays.push(delay) };
    const result = await deliverySendJob(mailJob, jobContext(tenantId, deferral));

    const waits = fate === "queued";
    expect(delays).toEqual(waits ? [WHEN_UNREAD_WAIT_MS] : []);
    expect(result).toEqual(
      waits ? { kind: "job-deferral", delayMs: WHEN_UNREAD_WAIT_MS } : undefined,
    );
    expect(sentTo).toEqual(fate === "sent" ? [`${userId}@email.test`] : []);
    expect(await logOf(tenantId, { channel: "email" })).toEqual([`email ${fate}`]);
  });
});

// A SystemAdmin belongs to the platform by role; a membership elsewhere does not matter.
describe("platform recipients without a membership in the receiving tenant", () => {
  test.each<[string, string[], "system" | "other", string | undefined, string]>([
    ["an active SystemAdmin gets it", ["SystemAdmin"], "system", undefined, "sent"],
    ["an ordinary person does not", [], "system", undefined, "skipped:not_a_member"],
    [
      "a restricted SystemAdmin does not",
      ["SystemAdmin"],
      "system",
      USER_STATUS.Restricted,
      "skipped:not_a_member",
    ],
    [
      "a deleted SystemAdmin does not",
      ["SystemAdmin"],
      "system",
      USER_STATUS.Deleted,
      "skipped:recipient_deleted",
    ],
    [
      "a SystemAdmin does not in an ordinary tenant",
      ["SystemAdmin"],
      "other",
      undefined,
      "skipped:not_a_member",
    ],
  ])("%s (%j, %s tenant, %p)", async (_, globalRoles, where, status, fate) => {
    const person = await member(undefined, { globalRoles });
    const tenantId = where === "system" ? SYSTEM_TENANT_ID : await storedTenant(stack);
    const jobs = await queueFor(person, NOTICE, tenantId);
    if (status) await setStatus(person, status);
    await runSendJobs(tenantId, jobs);
    const sent = [`${person.id}@email.test`, `${person.id}@inApp.test`];
    expect(sentTo.sort()).toEqual(fate === "sent" ? sent : []);
    expect(await logOf(tenantId, { recipientId: person.id })).toEqual([
      `email ${fate}`,
      `inApp ${fate}`,
      `push ${OFF}`,
    ]);
  });
});
