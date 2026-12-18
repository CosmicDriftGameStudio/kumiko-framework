// A person signed in at the computer in one administration and at the phone in the other: the
// device list shows both, the test alarm reaches the phone once, either session can be signed out,
// and a test alarm that runs too late sends nothing.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { buildChannelContext, withSystemDbFor } from "../../delivery/index.ts";
import { userSessionTable } from "../../sessions/schema/user-session.ts";
import { seedTenant, seedTenantMembership } from "../../tenant/seeding.ts";
import {
  PUSH_TEST_JOB,
  PUSH_TEST_MAX_LATENESS_MS,
  PushDeviceHandlers,
  PushDeviceQueries,
} from "../constants.ts";
import { pushDeviceTable } from "../executor.ts";
import { createPushChannel } from "../push-channel.ts";
import {
  DEVICE_PASSWORD,
  DEVICE_TENANT,
  type DeviceStack,
  type SignedInUser,
  setupDeviceStack,
} from "./device-stack.ts";

const OTHER_TENANT = testTenantId(2);

type ListedDevice = {
  readonly sessionId: string;
  readonly notifications: string;
  readonly current: boolean;
};
type TestReply = { readonly goesTo: readonly { sessionId: string }[] };

let ctx: DeviceStack;

beforeAll(async () => {
  ctx = await setupDeviceStack();
  await seedTenant(ctx.stack.db, { id: OTHER_TENANT, key: "other", name: "Other" });
});
afterAll(async () => {
  await ctx.stack.cleanup();
});
beforeEach(async () => {
  await ctx.reset();
});

// The computer is signed in to the first administration, the phone to the second.
async function annaOnComputerAndPhone(email: string) {
  const { userId } = await ctx.h.seedUser(email, DEVICE_PASSWORD);
  await seedTenantMembership(ctx.stack.db, { userId, tenantId: OTHER_TENANT, roles: ["User"] });
  const computer: SignedInUser = {
    id: userId,
    tenantId: DEVICE_TENANT,
    roles: ["User"],
    sid: (await ctx.h.login(email, DEVICE_PASSWORD)).sid,
  };
  const phoneIdentity = { id: userId, tenantId: OTHER_TENANT, roles: ["User"] };
  const phoneSid = await ctx.mintSession(phoneIdentity, {
    ip: "127.0.0.1",
    userAgent: "okhttp/4.12.0 (Android 14)",
  });
  const phone: SignedInUser = { ...phoneIdentity, sid: phoneSid };
  await ctx.stack.http.writeOk(
    PushDeviceHandlers.registerDevice,
    { platform: "android", token: "token-phone", deviceName: "Anna's phone" },
    phone,
  );
  return { userId, computer, phone };
}

async function listFor(user: SignedInUser) {
  const result = await ctx.stack.http.queryOk<{ rows: readonly ListedDevice[] }>(
    PushDeviceQueries.myDevices,
    {},
    user,
  );
  return result.rows;
}

describe("devices across administrations", () => {
  test("the list shows the computer and the phone from the other administration", async () => {
    const { computer, phone } = await annaOnComputerAndPhone("anna-list@example.com");
    const rows = await listFor(computer);
    expect(rows.map((row) => row.sessionId).sort()).toEqual([computer.sid, phone.sid].sort());
    expect(rows.find((row) => row.sessionId === phone.sid)?.notifications).toBe("on");
    expect(rows.find((row) => row.sessionId === computer.sid)?.current).toBe(true);
  });

  test("another person's sessions in the other administration are not listed", async () => {
    const { computer } = await annaOnComputerAndPhone("anna-own@example.com");
    const bert = await ctx.h.seedUser("bert-own@example.com", DEVICE_PASSWORD);
    await ctx.mintSession(
      { id: bert.userId, tenantId: OTHER_TENANT, roles: ["User"] },
      { ip: "127.0.0.1", userAgent: "x" },
    );
    expect(await listFor(computer)).toHaveLength(2);
  });

  test("the test alarm lists the phone in the other administration as reachable", async () => {
    const { computer, phone } = await annaOnComputerAndPhone("anna-alarm@example.com");
    const reply = await ctx.stack.http.writeOk<TestReply>(
      PushDeviceHandlers.sendTest,
      {},
      computer,
    );
    expect(reply.goesTo.map((device) => device.sessionId)).toEqual([phone.sid]);
  });

  test("the test alarm job rings the phone in the other administration, once", async () => {
    const { userId } = await annaOnComputerAndPhone("anna-job@example.com");
    await ctx.runJob(PUSH_TEST_JOB, {
      userId,
      locale: "en",
      sendAtMs: Temporal.Now.instant().epochMilliseconds - 1,
    });
    expect(ctx.transport.sent.map((message) => message.token)).toEqual(["token-phone"]);
  });

  test("a phone signed in to both administrations can answer from either session", async () => {
    const { userId, computer, phone } = await annaOnComputerAndPhone("anna-answer@example.com");
    const samePhone: SignedInUser = {
      id: userId,
      tenantId: DEVICE_TENANT,
      roles: ["User"],
      sid: (await ctx.h.login("anna-answer@example.com", DEVICE_PASSWORD)).sid,
    };
    await ctx.stack.http.writeOk(
      PushDeviceHandlers.registerDevice,
      { platform: "android", token: "token-phone", deviceName: "Anna's phone" },
      samePhone,
    );
    for (const answering of [phone, samePhone]) {
      ctx.transport.sent.length = 0;
      await ctx.runJob(PUSH_TEST_JOB, {
        userId,
        locale: "en",
        sendAtMs: Temporal.Now.instant().epochMilliseconds - 1,
      });
      expect(ctx.transport.sent).toHaveLength(1);
      await ctx.stack.http.writeOk(PushDeviceHandlers.answerTest, { result: "rang" }, answering);
      const listed = await ctx.stack.http.queryOk<{
        rows: { notifications: string; lastTest: { answer: string | null } | null }[];
      }>(PushDeviceQueries.myDevices, {}, computer);
      const phones = listed.rows.filter((row) => row.notifications === "on");
      expect(phones.map((row) => row.lastTest?.answer)).toEqual(["rang"]);
    }
  });

  test("a test alarm that runs more than two minutes late sends nothing and asks no answer", async () => {
    const { userId, phone } = await annaOnComputerAndPhone("anna-late@example.com");
    await ctx.runJob(PUSH_TEST_JOB, {
      userId,
      locale: "en",
      sendAtMs: Temporal.Now.instant().epochMilliseconds - PUSH_TEST_MAX_LATENESS_MS - 1000,
    });
    expect(ctx.transport.sent).toHaveLength(0);
    const [row] = await selectMany<Record<string, unknown>>(ctx.stack.db, pushDeviceTable, {
      sessionId: phone.sid,
    });
    expect(row?.["lastTestOutcome"]).toBe("too_late");
    const listed = await ctx.stack.http.queryOk<{
      rows: { sessionId: string; lastTest: { answerOpen: boolean } | null }[];
    }>(PushDeviceQueries.myDevices, {}, phone);
    expect(listed.rows.find((item) => item.sessionId === phone.sid)?.lastTest?.answerOpen).toBe(
      false,
    );
  });

  test("the phone can be signed out from the computer, and then it gets nothing", async () => {
    const { userId, computer, phone } = await annaOnComputerAndPhone("anna-revoke@example.com");
    await ctx.stack.http.writeOk(
      PushDeviceHandlers.signOutDevice,
      { sessionId: phone.sid },
      computer,
    );
    await ctx.stack.drainJobs();
    const [session] = await selectMany<{ revokedAt: unknown }>(ctx.stack.db, userSessionTable, {
      id: phone.sid,
    });
    expect(session?.revokedAt).not.toBeNull();
    expect(await selectMany(ctx.stack.db, pushDeviceTable, { userId })).toHaveLength(0);

    await createPushChannel({ transport: ctx.transport }).send(
      userId,
      { notificationType: "push-probe:notify:alarm", title: "Alarm", body: "down", data: {} },
      withSystemDbFor(
        buildChannelContext(ctx.stack.db, ctx.stack.registry, undefined, DEVICE_TENANT),
        ctx.stack.db,
        "push",
      ),
    );
    expect(ctx.transport.sent).toHaveLength(0);

    await ctx.runJob(PUSH_TEST_JOB, {
      userId,
      locale: "en",
      sendAtMs: Temporal.Now.instant().epochMilliseconds - 1,
    });
    expect(ctx.transport.sent).toHaveLength(0);
    const rows = await listFor(computer);
    expect(rows.map((row) => row.sessionId)).toEqual([computer.sid]);
  });

  test("a session of another person and an unknown id get the same refusal and nothing is signed out", async () => {
    const { computer } = await annaOnComputerAndPhone("anna-foreign@example.com");
    const bert = await ctx.h.seedUser("bert-foreign@example.com", DEVICE_PASSWORD);
    const bertSid = await ctx.mintSession(
      { id: bert.userId, tenantId: OTHER_TENANT, roles: ["User"] },
      { ip: "127.0.0.1", userAgent: "x" },
    );
    const refusal = async (sessionId: string) => {
      try {
        await ctx.stack.http.writeOk(PushDeviceHandlers.signOutDevice, { sessionId }, computer);
      } catch (error) {
        return String(error);
      }
      throw new Error("expected a refusal");
    };
    const foreign = await refusal(bertSid);
    const unknown = await refusal(crypto.randomUUID());
    expect(foreign).toBe(unknown);
    const [session] = await selectMany<{ revokedAt: unknown }>(ctx.stack.db, userSessionTable, {
      id: bertSid,
    });
    expect(session?.revokedAt ?? null).toBeNull();
  });

  test("signing out a device that is already signed out is refused and changes nothing", async () => {
    const { computer, phone } = await annaOnComputerAndPhone("anna-twice@example.com");
    await ctx.stack.http.writeOk(
      PushDeviceHandlers.signOutDevice,
      { sessionId: phone.sid },
      computer,
    );
    await expect(
      ctx.stack.http.writeOk(PushDeviceHandlers.signOutDevice, { sessionId: phone.sid }, computer),
    ).rejects.toThrow();
  });

  test("a device in the same administration can be signed out too", async () => {
    const { computer } = await annaOnComputerAndPhone("anna-same@example.com");
    const own = await ctx.mintSession(
      { id: computer.id, tenantId: DEVICE_TENANT, roles: ["User"] },
      { ip: "127.0.0.1", userAgent: "x" },
    );
    await ctx.stack.http.writeOk(PushDeviceHandlers.signOutDevice, { sessionId: own }, computer);
    const [session] = await selectMany<{ revokedAt: unknown }>(ctx.stack.db, userSessionTable, {
      id: own,
    });
    expect(session?.revokedAt).not.toBeNull();
  });
});

// The same phone signed in to both administrations: two sessions, one device token.
async function annaWithPhoneInBothAndTabletInOther(email: string) {
  const { userId, computer, phone } = await annaOnComputerAndPhone(email);
  const phoneInFirst = await ctx.mintSession(
    { id: userId, tenantId: DEVICE_TENANT, roles: ["User"] },
    { ip: "127.0.0.1", userAgent: "okhttp/4.12.0 (Android 14)" },
  );
  const phoneFirst: SignedInUser = {
    id: userId,
    tenantId: DEVICE_TENANT,
    roles: ["User"],
    sid: phoneInFirst,
  };
  await ctx.stack.http.writeOk(
    PushDeviceHandlers.registerDevice,
    { platform: "android", token: "token-phone", deviceName: "Anna's phone" },
    phoneFirst,
  );
  return { userId, computer, phone, phoneFirst };
}

async function liveSessionIds(userId: string): Promise<readonly string[]> {
  const rows = await selectMany<{ id: string; revokedAt: unknown }>(
    ctx.stack.db,
    userSessionTable,
    { userId },
  );
  return rows
    .filter((row) => row.revokedAt === null || row.revokedAt === undefined)
    .map((row) => row.id);
}

describe("one phone in two administrations is one device", () => {
  test("the list shows the phone once, as the own device when asked from one of its sessions", async () => {
    const { computer, phone, phoneFirst } =
      await annaWithPhoneInBothAndTabletInOther("anna-merge@example.com");
    const fromComputer = await listFor(computer);
    expect(fromComputer).toHaveLength(2);
    expect(fromComputer.filter((row) => row.current).map((row) => row.sessionId)).toEqual([
      computer.sid,
    ]);
    const fromPhone = await listFor(phone);
    expect(fromPhone).toHaveLength(2);
    const own = fromPhone.filter((row) => row.current);
    expect(own).toHaveLength(1);
    expect([phone.sid, phoneFirst.sid]).toContain(own[0]?.sessionId ?? "");
  });

  test("the test alarm names the phone once", async () => {
    const { computer } = await annaWithPhoneInBothAndTabletInOther("anna-merge-test@example.com");
    const reply = await ctx.stack.http.writeOk<TestReply>(
      PushDeviceHandlers.sendTest,
      {},
      computer,
    );
    expect(reply.goesTo).toHaveLength(1);
  });

  test("signing the phone out ends its sessions in both administrations", async () => {
    const { userId, computer, phone, phoneFirst } = await annaWithPhoneInBothAndTabletInOther(
      "anna-merge-out@example.com",
    );
    const shown = (await listFor(computer)).find((row) => !row.current);
    await ctx.stack.http.writeOk(
      PushDeviceHandlers.signOutDevice,
      { sessionId: shown?.sessionId },
      computer,
    );
    const live = await liveSessionIds(userId);
    expect(live).toEqual([computer.sid]);
    expect(live).not.toContain(phone.sid);
    expect(live).not.toContain(phoneFirst.sid);
  });
});

describe("sign out all other devices", () => {
  test("keeps this device with all its sessions, ends everything else in every administration", async () => {
    const { userId, computer, phone, phoneFirst } =
      await annaWithPhoneInBothAndTabletInOther("anna-others@example.com");
    const otherComputer = await ctx.mintSession(
      { id: userId, tenantId: OTHER_TENANT, roles: ["User"] },
      { ip: "127.0.0.1", userAgent: "x" },
    );
    const reply = await ctx.stack.http.writeOk<{ signedOut: number }>(
      PushDeviceHandlers.signOutOtherDevices,
      {},
      phoneFirst,
    );
    expect(reply.signedOut).toBe(2);
    const live = await liveSessionIds(userId);
    expect([...live].sort()).toEqual([phone.sid, phoneFirst.sid].sort());
    expect(live).not.toContain(computer.sid);
    expect(live).not.toContain(otherComputer);
  });

  test("another person's sessions stay signed in", async () => {
    const { computer } = await annaWithPhoneInBothAndTabletInOther("anna-only@example.com");
    const bert = await ctx.h.seedUser("bert-only@example.com", DEVICE_PASSWORD);
    const bertSid = await ctx.mintSession(
      { id: bert.userId, tenantId: OTHER_TENANT, roles: ["User"] },
      { ip: "127.0.0.1", userAgent: "x" },
    );
    await ctx.stack.http.writeOk(PushDeviceHandlers.signOutOtherDevices, {}, computer);
    expect(await liveSessionIds(bert.userId)).toEqual([bertSid]);
  });
});
