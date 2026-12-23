// Quiet hours: notices wait until the person's window ends, alarms and security mails do not.

import { afterAll, afterEach, beforeAll, describe, expect, setSystemTime, test } from "bun:test";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { createSystemUser, type SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import { userOfNewTenant } from "@cosmicdrift/kumiko-testing/helpers";
import type { NotificationSettingsResult } from "@cosmicdrift/kumiko-types/notification-settings";
import { userTable } from "../../user/schema/user.ts";
import { DeliveryHandlers, DeliveryQueries } from "../constants.ts";
import {
  type FeedbackHarness,
  NOTICE,
  SECURITY,
  sentMails,
  setupFeedbackHarness,
} from "./address-feedback-harness.ts";
import { outcomeOfAttempt } from "./delivery-stage.ts";

const ALARM = "fb:notify:outage";
// 06:30 and 22:30 in Tokyo, far enough ahead that no token of this run is expired.
const HALF_AN_HOUR_BEFORE_END = new Date("2027-01-09T21:30:00Z");
const END = new Date("2027-01-09T22:00:00Z");
const EARLY_IN_THE_NIGHT = new Date("2027-01-09T13:30:00Z");
const RECHECK_MS = 10 * 60 * 1000;
const afterEarly = (milliseconds: number) => new Date(EARLY_IN_THE_NIGHT.getTime() + milliseconds);

let harness: FeedbackHarness;
beforeAll(async () => {
  harness = await setupFeedbackHarness();
});
afterAll(() => harness.stack.cleanup());
afterEach(() => setSystemTime());

const night = { enabled: true, from: "22:00", to: "07:00" };
const setQuietHours = (user: SessionUser, body: Record<string, unknown> = night) =>
  harness.stack.http.writeOk(DeliveryHandlers.setQuietHours, body, user);
const settingsOf = (user: SessionUser) =>
  harness.stack.http.queryOk<NotificationSettingsResult>(
    DeliveryQueries.notificationSettings,
    {},
    user,
  );

/** A member who lives in Tokyo. */
async function memberInTokyo(): Promise<SessionUser> {
  const member = userOfNewTenant(["Member"]);
  const id = await harness.newMember(member.tenantId, `quiet-${member.id}@example.com`);
  const user = { ...member, id };
  const [row] = await selectMany<{ version: number }>(harness.stack.db, userTable, { id });
  await harness.stack.http.writeOk(
    "user:write:user:update",
    { id, version: row?.version, changes: { timezone: "Asia/Tokyo" } },
    user,
  );
  harness.delays.length = 0;
  sentMails.length = 0;
  return user;
}

const notify = (
  { id: to, tenantId }: SessionUser,
  type: string,
  priority?: "critical",
): Promise<unknown> =>
  harness.service.notify(
    type,
    { to, data: { title: "T", body: "B" }, ...(priority && { priority }) },
    createSystemUser(tenantId),
    tenantId,
  );

/** Runs the waiting mail jobs at `at`; answers with what became of the person's mails so far. */
async function sendAt({ id, tenantId }: SessionUser, at: Date, type = NOTICE) {
  setSystemTime(at);
  await harness.runSendJobs(tenantId);
  return {
    // Another address would show by itself: the mail went to the wrong person.
    mails: sentMails.map(({ address }) => (address === `${id}@probe.test` ? "theirs" : address)),
    waits: [...harness.delays],
    log: (await harness.attemptsOf(type, tenantId)).map(outcomeOfAttempt),
  };
}
const HELD_BACK = { mails: [] as string[], waits: [RECHECK_MS], log: ["queued:quiet_hours"] };
const AT_ONCE = { mails: ["theirs"], waits: [], log: ["sent"] };
const SENT_LATER = { ...AT_ONCE, waits: [RECHECK_MS] };

describe("quiet hours", () => {
  test("a notice waits, shows why, and goes out when the window ends", async () => {
    const user = await memberInTokyo();
    await setQuietHours(user);
    setSystemTime(HALF_AN_HOUR_BEFORE_END);
    await notify(user, NOTICE);
    expect(await sendAt(user, HALF_AN_HOUR_BEFORE_END)).toEqual(HELD_BACK);
    expect(await sendAt(user, END)).toEqual(SENT_LATER);
  });

  test.each([
    ["an alarm", ALARM, undefined],
    ["a security mail", SECURITY, undefined],
    ["a notice sent with critical priority", NOTICE, "critical" as const],
  ])("%s goes out at once", async (_name, type, priority) => {
    const user = await memberInTokyo();
    await setQuietHours(user);
    setSystemTime(EARLY_IN_THE_NIGHT);
    await notify(user, type, priority);
    expect(await sendAt(user, EARLY_IN_THE_NIGHT, type)).toEqual(AT_ONCE);
  });

  test("a waiting notice goes out at the next check after the window is switched off", async () => {
    const user = await memberInTokyo();
    await setQuietHours(user);
    setSystemTime(EARLY_IN_THE_NIGHT);
    await notify(user, NOTICE);
    expect(await sendAt(user, EARLY_IN_THE_NIGHT)).toEqual(HELD_BACK);
    await setQuietHours(user, { enabled: false });
    expect(await sendAt(user, afterEarly(RECHECK_MS))).toEqual(SENT_LATER);
  });

  test("a notice whose lifetime ends inside the window is dropped", async () => {
    const user = await memberInTokyo();
    await setQuietHours(user);
    setSystemTime(EARLY_IN_THE_NIGHT);
    await notify(user, NOTICE);
    expect(await sendAt(user, EARLY_IN_THE_NIGHT)).toEqual(HELD_BACK);
    const expired = { ...HELD_BACK, log: ["skipped:expired"] };
    expect(await sendAt(user, afterEarly(61 * 60 * 1000))).toEqual(expired);
  });

  test("without quiet hours, also after switching them off again, nothing waits", async () => {
    const user = await memberInTokyo();
    expect(await settingsOf(user)).toMatchObject({
      quietHours: null,
      quietHoursTimeZone: "Asia/Tokyo",
    });
    await setQuietHours(user);
    await setQuietHours(user, { ...night, from: "23:00" });
    expect((await settingsOf(user)).quietHours).toEqual({ from: "23:00", to: "07:00" });
    await setQuietHours(user, { enabled: false });
    expect((await settingsOf(user)).quietHours).toBeNull();
    setSystemTime(EARLY_IN_THE_NIGHT);
    await notify(user, NOTICE);
    expect(await sendAt(user, EARLY_IN_THE_NIGHT)).toEqual(AT_ONCE);
  });

  test("each person sets and reads only their own window", async () => {
    const first = await memberInTokyo();
    const second = await memberInTokyo();
    await setQuietHours(first, { ...night, userId: second.id });
    expect((await settingsOf(first)).quietHours).toEqual({ from: "22:00", to: "07:00" });
    expect((await settingsOf(second)).quietHours).toBeNull();
  });

  test.each([
    { enabled: true, from: "22:00", to: "22:00" },
    { enabled: true, from: "24:00", to: "07:00" },
    { enabled: true, from: "22:00" },
  ])("refuses %p", async (body) => {
    const user = userOfNewTenant(["Member"]);
    const response = await harness.stack.http.write(DeliveryHandlers.setQuietHours, body, user);
    expect(response.status).toBe(400);
  });
});
