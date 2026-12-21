// Quiet hours: notices wait until the person's window ends, alarms and security mails do not.

import { afterAll, afterEach, beforeAll, describe, expect, setSystemTime, test } from "bun:test";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { createSystemUser } from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import type { NotificationSettingsResult } from "@cosmicdrift/kumiko-types/notification-settings";
import { userTable } from "../../user/schema/user.ts";
import { DeliveryHandlers, DeliveryQueries } from "../constants.ts";
import {
  type FeedbackHarness,
  NOTICE,
  notifyMember,
  SECURITY,
  sentMails,
  setupFeedbackHarness,
} from "./address-feedback-harness.ts";

const ALARM = "fb:notify:outage";
// 06:30 and 22:30 in Tokyo, far enough ahead that no token of this run is expired.
const HALF_AN_HOUR_BEFORE_END = new Date("2027-01-09T21:30:00Z");
const END = new Date("2027-01-09T22:00:00Z");
const EARLY_IN_THE_NIGHT = new Date("2027-01-09T13:30:00Z");
const RECHECK_MS = 10 * 60 * 1000;

let harness: FeedbackHarness;
let counter = 0;

beforeAll(async () => {
  harness = await setupFeedbackHarness();
});
afterAll(async () => {
  await harness.stack.cleanup();
});
afterEach(() => setSystemTime());

async function scenario() {
  counter += 1;
  const tenant = testTenantId(870 + counter);
  const userId = await harness.newMember(tenant, `quiet-${counter}@example.com`);
  const user = createTestUser({ id: userId, tenantId: tenant, roles: ["Member"] });
  const [row] = await selectMany<{ version: number }>(harness.stack.db, userTable, { id: userId });
  await harness.stack.http.writeOk(
    "user:write:user:update",
    { id: userId, version: row?.version, changes: { timezone: "Asia/Tokyo" } },
    user,
  );
  sentMails.length = 0;
  harness.delays.length = 0;
  return { tenant, userId, user };
}

const setQuietHours = (user: ReturnType<typeof createTestUser>, body: Record<string, unknown>) =>
  harness.stack.http.writeOk(DeliveryHandlers.setQuietHours, body, user);

const night = { enabled: true, from: "22:00", to: "07:00" };

const settingsOf = (user: ReturnType<typeof createTestUser>) =>
  harness.stack.http.queryOk<NotificationSettingsResult>(
    DeliveryQueries.notificationSettings,
    {},
    user,
  );

const attempt = async (tenant: ReturnType<typeof testTenantId>, type: string) =>
  (await harness.attemptsOf(type, tenant))[0];

describe("quiet hours", () => {
  test("a notice waits, shows why, and goes out when the window ends", async () => {
    const { tenant, userId, user } = await scenario();
    await setQuietHours(user, night);

    setSystemTime(HALF_AN_HOUR_BEFORE_END);
    await notifyMember(harness, tenant, NOTICE, userId);
    await harness.runSendJobs(tenant);
    expect(sentMails).toHaveLength(0);
    expect(harness.delays).toEqual([RECHECK_MS]);
    expect(await attempt(tenant, NOTICE)).toMatchObject({ status: "queued", error: "quiet_hours" });

    setSystemTime(END);
    await harness.runSendJobs(tenant);
    expect(sentMails).toHaveLength(1);
    expect(await attempt(tenant, NOTICE)).toMatchObject({ status: "sent", error: null });
  });

  test("an alarm and a security mail go out at once", async () => {
    const { tenant, userId, user } = await scenario();
    await setQuietHours(user, night);

    setSystemTime(EARLY_IN_THE_NIGHT);
    await notifyMember(harness, tenant, ALARM, userId);
    await notifyMember(harness, tenant, SECURITY, userId);
    await harness.runSendJobs(tenant);
    expect(sentMails).toHaveLength(2);
    expect(harness.delays).toEqual([]);
  });

  test("a waiting notice goes out at the next check after the window is switched off", async () => {
    const { tenant, userId, user } = await scenario();
    await setQuietHours(user, night);

    setSystemTime(EARLY_IN_THE_NIGHT);
    await notifyMember(harness, tenant, NOTICE, userId);
    await harness.runSendJobs(tenant);
    expect(sentMails).toHaveLength(0);

    await setQuietHours(user, { enabled: false });
    setSystemTime(new Date(EARLY_IN_THE_NIGHT.getTime() + RECHECK_MS));
    await harness.runSendJobs(tenant);
    expect(sentMails).toHaveLength(1);
  });

  test("a notice sent with critical priority does not wait", async () => {
    const { tenant, userId, user } = await scenario();
    await setQuietHours(user, night);

    setSystemTime(EARLY_IN_THE_NIGHT);
    await harness.service.notify(
      NOTICE,
      { to: userId, data: { title: "T", body: "B" }, priority: "critical" },
      createSystemUser(tenant),
      tenant,
    );
    await harness.runSendJobs(tenant);
    expect(sentMails).toHaveLength(1);
    expect(harness.delays).toEqual([]);
  });

  test("a notice whose lifetime ends inside the window is dropped", async () => {
    const { tenant, userId, user } = await scenario();
    await setQuietHours(user, night);

    setSystemTime(EARLY_IN_THE_NIGHT);
    await notifyMember(harness, tenant, NOTICE, userId);
    await harness.runSendJobs(tenant);
    expect(harness.delays).toEqual([RECHECK_MS]);

    setSystemTime(new Date(EARLY_IN_THE_NIGHT.getTime() + 61 * 60 * 1000));
    await harness.runSendJobs(tenant);
    expect(sentMails).toHaveLength(0);
    expect(await attempt(tenant, NOTICE)).toMatchObject({ status: "skipped", error: "expired" });
  });

  test("without quiet hours, also after switching them off again, nothing waits", async () => {
    const { tenant, userId, user } = await scenario();
    expect(await settingsOf(user)).toMatchObject({
      quietHours: null,
      quietHoursTimeZone: "Asia/Tokyo",
    });
    await setQuietHours(user, night);
    await setQuietHours(user, { ...night, from: "23:00" });
    expect((await settingsOf(user)).quietHours).toEqual({ from: "23:00", to: "07:00" });
    await setQuietHours(user, { enabled: false });
    expect((await settingsOf(user)).quietHours).toBeNull();

    setSystemTime(EARLY_IN_THE_NIGHT);
    await notifyMember(harness, tenant, NOTICE, userId);
    await harness.runSendJobs(tenant);
    expect(sentMails).toHaveLength(1);
    expect(harness.delays).toEqual([]);
  });

  test("each person sets and reads only their own window", async () => {
    const first = await scenario();
    const second = await scenario();
    await setQuietHours(first.user, { ...night, userId: second.userId });
    expect((await settingsOf(first.user)).quietHours).toEqual({ from: "22:00", to: "07:00" });
    expect((await settingsOf(second.user)).quietHours).toBeNull();
  });

  test.each([
    { enabled: true, from: "22:00", to: "22:00" },
    { enabled: true, from: "24:00", to: "07:00" },
    { enabled: true, from: "22:00" },
  ])("refuses %p", async (body) => {
    const { user } = await scenario();
    const res = await harness.stack.http.write(DeliveryHandlers.setQuietHours, body, user);
    expect(res.status).toBe(400);
  });
});
