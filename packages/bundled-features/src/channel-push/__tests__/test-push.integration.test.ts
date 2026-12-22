// The test alarm over the real stack: the reply names who gets it and who does not, the job sends
// to devices that can receive at that moment only, and the answer lands on the calling device.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { selectMany, updateMany } from "@cosmicdrift/kumiko-framework/db";
import { testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { updateRows } from "@cosmicdrift/kumiko-testing/helpers";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { userSessionTable } from "../../sessions/schema/user-session.ts";
import { TenantHandlers } from "../../tenant/index.ts";
import { tenantTable } from "../../tenant/schema/tenant.ts";
import { seedTenant, seedTenantMembership } from "../../tenant/seeding.ts";
import {
  PUSH_TEST_JOB,
  PUSH_TEST_RATE_LIMIT,
  PushDeviceHandlers,
  PushDeviceQueries,
} from "../constants.ts";
import { pushDeviceTable } from "../executor.ts";
import { PushPermanentError } from "../types.ts";
import {
  DEVICE_PASSWORD,
  DEVICE_TENANT,
  type DeviceStack,
  type SignedInUser,
  setupDeviceStack,
} from "./device-stack.ts";

type TestReply = {
  readonly delaySeconds: number;
  readonly goesTo: readonly { sessionId: string; name: string | null }[];
  readonly notSent: readonly { sessionId: string; reason: string }[];
};

let ctx: DeviceStack;
let pushStopped = false;

beforeAll(async () => {
  ctx = await setupDeviceStack({
    isChannelKilled: async (_tenantId, channelName) => pushStopped && channelName === "push",
  });
});
afterAll(async () => {
  await ctx.stack.cleanup();
});
beforeEach(async () => {
  await ctx.reset();
});

const tokenOfSession = new Map<string, string>();

async function loginAs(userId: string, email: string): Promise<SignedInUser> {
  const { token, sid } = await ctx.h.login(email, DEVICE_PASSWORD);
  tokenOfSession.set(sid, token);
  return { id: userId, tenantId: DEVICE_TENANT, roles: ["User"], sid };
}

async function signIn(email: string) {
  const { userId } = await ctx.h.seedUser(email, DEVICE_PASSWORD);
  return { userId, user: await loginAs(userId, email) };
}

function extraDevice(userId: string, email: string) {
  return loginAs(userId, email);
}

function writeRaw(user: SignedInUser, type: string, payload: Record<string, unknown>) {
  return ctx.h.authedPost("/api/write", tokenOfSession.get(user.sid ?? "") ?? "", {
    type,
    payload,
  });
}

async function register(user: SignedInUser, payload: Record<string, unknown>) {
  await ctx.stack.http.writeOk(PushDeviceHandlers.registerDevice, payload, user);
}

// A past due time runs the job at once; the real handler schedules it 10 seconds ahead.
async function runJobNow(userId: string, locale = "en") {
  await ctx.runJob(PUSH_TEST_JOB, {
    userId,
    locale,
    sendAtMs: Temporal.Now.instant().epochMilliseconds - 1,
  });
}

describe("send-test", () => {
  test("names the devices it goes to and the ones it does not, each with a reason", async () => {
    const { userId, user: phone } = await signIn("alarm@example.com");
    const tablet = await extraDevice(userId, "alarm@example.com");
    const browser = await extraDevice(userId, "alarm@example.com");
    await register(phone, { platform: "ios", token: "token-phone", deviceName: "Phone" });
    await register(tablet, { platform: "android", permission: "denied", deviceName: "Tablet" });

    const reply = await ctx.stack.http.writeOk<TestReply>(PushDeviceHandlers.sendTest, {}, phone);
    expect(reply.delaySeconds).toBe(10);
    expect(reply.goesTo.map((device) => device.sessionId)).toEqual([phone.sid]);
    const reasons = new Map(reply.notSent.map((device) => [device.sessionId, device.reason]));
    expect(reasons.get(tablet.sid ?? "")).toBe("permission_off");
    expect(reasons.has(browser.sid ?? "")).toBe(true);
  });

  test("does not name a device in an administration being destroyed as a receiver", async () => {
    const { userId, user: phone } = await signIn("closing-reply@example.com");
    const closing = testTenantId(79);
    await seedTenant(ctx.stack.db, { id: closing, key: "closing-reply", name: "Closing" });
    await seedTenantMembership(ctx.stack.db, { userId, tenantId: closing, roles: ["User"] });
    await register(phone, { platform: "ios", token: "token-phone" });
    const closingUser = { id: userId, tenantId: closing, roles: ["User"] };
    const sid = await ctx.mintSession(closingUser, { ip: "127.0.0.1", userAgent: "test" });
    await register({ ...closingUser, sid }, { platform: "android", token: "token-closing" });
    await updateRows(
      ctx.stack.db,
      tenantTable,
      { status: "destroying" },
      { id: closing },
      {
        projectionOnly: "test puts the tenant into destruction without ending its sessions",
      },
    );

    const reply = await ctx.stack.http.writeOk<TestReply>(PushDeviceHandlers.sendTest, {}, phone);
    expect(reply.goesTo.map((device) => device.sessionId)).toEqual([phone.sid]);
  });

  test("allows five per ten minutes per person and refuses the sixth", async () => {
    const { user } = await signIn("limit@example.com");
    await register(user, { platform: "ios", token: "token-phone" });
    for (let i = 0; i < PUSH_TEST_RATE_LIMIT.max; i += 1) {
      await ctx.stack.http.writeOk(PushDeviceHandlers.sendTest, {}, user);
    }
    const sixth = await writeRaw(user, PushDeviceHandlers.sendTest, {});
    expect(sixth.status).toBe(429);
  });
});

describe("test alarm job", () => {
  test("sends the fixed text silently to devices that can receive and stores the outcome", async () => {
    const { userId, user: phone } = await signIn("job@example.com");
    const tablet = await extraDevice(userId, "job@example.com");
    await register(phone, { platform: "ios", token: "token-phone" });
    await register(tablet, { platform: "android", permission: "denied" });

    await runJobNow(userId);

    expect(ctx.transport.sent).toHaveLength(1);
    const [message] = ctx.transport.sent;
    expect(message?.token).toBe("token-phone");
    expect(message?.title).toBe("Test alarm");
    expect(message?.sound).toBe(false);
    const rows = await selectMany<Record<string, unknown>>(ctx.stack.db, pushDeviceTable, {
      sessionId: phone.sid,
    });
    expect(rows[0]?.["lastTestOutcome"]).toBe("accepted");
    expect(rows[0]?.["lastTestAt"]).not.toBeNull();
  });

  test("an emergency stop of push sends no test alarm and stores no outcome", async () => {
    const { userId, user: phone } = await signIn("stopped@example.com");
    await register(phone, { platform: "ios", token: "token-phone" });
    pushStopped = true;
    try {
      await runJobNow(userId);
    } finally {
      pushStopped = false;
    }
    expect(ctx.transport.sent).toHaveLength(0);
    const rows = await selectMany<Record<string, unknown>>(ctx.stack.db, pushDeviceTable, {
      sessionId: phone.sid,
    });
    expect(rows[0]?.["lastTestOutcome"] ?? null).toBeNull();
  });

  test("a device in a disabled administration gets nothing", async () => {
    const { userId, user: phone } = await signIn("disabled@example.com");
    const disabled = testTenantId(77);
    await seedTenant(ctx.stack.db, { id: disabled, key: "disabled", name: "Disabled" });
    await seedTenantMembership(ctx.stack.db, { userId, tenantId: disabled, roles: ["User"] });
    await register(phone, { platform: "ios", token: "token-phone" });
    const oldUser = { id: userId, tenantId: disabled, roles: ["User"] };
    const sid = await ctx.mintSession(oldUser, { ip: "127.0.0.1", userAgent: "test" });
    await register({ ...oldUser, sid }, { platform: "android", token: "token-disabled" });
    await ctx.stack.http.writeOk(
      TenantHandlers.disable,
      { id: disabled },
      { id: crypto.randomUUID(), tenantId: DEVICE_TENANT, roles: ["SystemAdmin"] },
    );

    await runJobNow(userId);
    expect(ctx.transport.sent.map((message) => message.token)).toEqual(["token-phone"]);
  });

  test("a device in an administration being destroyed gets nothing, even while its session lives", async () => {
    const { userId, user: phone } = await signIn("destroying@example.com");
    const closing = testTenantId(78);
    await seedTenant(ctx.stack.db, { id: closing, key: "closing", name: "Closing" });
    await seedTenantMembership(ctx.stack.db, { userId, tenantId: closing, roles: ["User"] });
    await register(phone, { platform: "ios", token: "token-phone" });
    const closingUser = { id: userId, tenantId: closing, roles: ["User"] };
    const sid = await ctx.mintSession(closingUser, { ip: "127.0.0.1", userAgent: "test" });
    await register({ ...closingUser, sid }, { platform: "android", token: "token-closing" });
    await updateRows(
      ctx.stack.db,
      tenantTable,
      { status: "destroying" },
      { id: closing },
      {
        projectionOnly: "test puts the tenant into destruction without ending its sessions",
      },
    );

    await runJobNow(userId);
    expect(ctx.transport.sent.map((message) => message.token)).toEqual(["token-phone"]);
  });

  test("a device signed out before the time comes gets nothing", async () => {
    const { userId, user: phone } = await signIn("late@example.com");
    const tablet = await extraDevice(userId, "late@example.com");
    await register(phone, { platform: "ios", token: "token-phone" });
    await register(tablet, { platform: "android", token: "token-tablet" });
    await updateMany(
      ctx.stack.db,
      userSessionTable,
      { expiresAt: Temporal.Now.instant().subtract({ hours: 1 }) },
      { id: tablet.sid },
    );

    await runJobNow(userId);
    expect(ctx.transport.sent.map((message) => message.token)).toEqual(["token-phone"]);
  });

  test("a token the provider no longer knows is removed and the outcome is rejected", async () => {
    const { userId, user: phone } = await signIn("dead@example.com");
    await register(phone, { platform: "ios", token: "token-dead" });
    const sendOriginal = ctx.transport.send;
    ctx.transport.send = async () => {
      throw new PushPermanentError("DeviceNotRegistered");
    };
    try {
      await runJobNow(userId);
    } finally {
      ctx.transport.send = sendOriginal;
    }

    const rows = await selectMany<Record<string, unknown>>(ctx.stack.db, pushDeviceTable, {
      sessionId: phone.sid,
    });
    expect(rows).toHaveLength(0);
  });

  test("a failed send keeps the device and stores the outcome rejected", async () => {
    const { userId, user: phone } = await signIn("down@example.com");
    await register(phone, { platform: "ios", token: "token-down" });
    const sendOriginal = ctx.transport.send;
    ctx.transport.send = async () => {
      throw new Error("provider unreachable");
    };
    try {
      await runJobNow(userId);
    } finally {
      ctx.transport.send = sendOriginal;
    }

    const rows = await selectMany<Record<string, unknown>>(ctx.stack.db, pushDeviceTable, {
      sessionId: phone.sid,
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]?.["lastTestOutcome"]).toBe("rejected");
  });

  test("another person's devices are not reached", async () => {
    const anna = await signIn("anna-t@example.com");
    const bert = await signIn("bert-t@example.com");
    await register(anna.user, { platform: "ios", token: "token-anna" });
    await register(bert.user, { platform: "ios", token: "token-bert" });

    await runJobNow(anna.userId);
    expect(ctx.transport.sent.map((message) => message.token)).toEqual(["token-anna"]);
  });
});

describe("answer-test", () => {
  test("lands on the calling device only and is refused before any test reached it", async () => {
    const { userId, user: phone } = await signIn("answer@example.com");
    const tablet = await extraDevice(userId, "answer@example.com");
    await register(phone, { platform: "ios", token: "token-phone" });
    await register(tablet, { platform: "android", token: "token-tablet" });

    const early = await writeRaw(phone, PushDeviceHandlers.answerTest, { result: "rang" });
    expect(early.status).not.toBe(200);

    await runJobNow(userId);
    await ctx.stack.http.writeOk(PushDeviceHandlers.answerTest, { result: "rang" }, phone);

    const rows = await selectMany<{ sessionId: string; lastTestAnswer: string | null }>(
      ctx.stack.db,
      pushDeviceTable,
      {},
    );
    const answers = new Map(rows.map((row) => [row.sessionId, row.lastTestAnswer]));
    expect(answers.get(phone.sid ?? "")).toBe("rang");
    expect(answers.get(tablet.sid ?? "") ?? null).toBeNull();

    const listed = await ctx.stack.http.queryOk<{
      rows: { sessionId: string; lastTest: { answer: string | null } | null }[];
    }>(PushDeviceQueries.myDevices, {}, phone);
    expect(listed.rows.find((row) => row.sessionId === phone.sid)?.lastTest?.answer).toBe("rang");
  });

  test("is refused when the test arrived too late and was never sent", async () => {
    const { userId, user: phone } = await signIn("too-late@example.com");
    await register(phone, { platform: "ios", token: "token-phone" });
    await ctx.runJob(PUSH_TEST_JOB, {
      userId,
      locale: "en",
      sendAtMs: Temporal.Now.instant().epochMilliseconds - 60 * 60 * 1000,
    });
    expect(ctx.transport.sent).toHaveLength(0);

    const answer = await writeRaw(phone, PushDeviceHandlers.answerTest, { result: "rang" });
    expect(answer.status).not.toBe(200);
    const rows = await selectMany<{
      lastTestOutcome: string | null;
      lastTestAnswer: string | null;
    }>(ctx.stack.db, pushDeviceTable, { sessionId: phone.sid });
    expect(rows[0]?.lastTestOutcome).toBe("too_late");
    expect(rows[0]?.lastTestAnswer ?? null).toBeNull();
  });
});

describe("answer-test across the sessions of one phone", () => {
  test("is refused when the newest test of that phone was never sent, although an older one was", async () => {
    const { userId, user: first } = await signIn("same-phone@example.com");
    const second = await extraDevice(userId, "same-phone@example.com");
    await register(first, { platform: "ios", token: "token-first" });
    await register(second, { platform: "ios", token: "token-second" });
    const [own] = await selectMany<{ tokenHash: string }>(ctx.stack.db, pushDeviceTable, {
      sessionId: first.sid,
    });
    const now = Temporal.Now.instant();
    const projectionOnly = "test gives both sessions one device token and a test history";
    await updateRows(
      ctx.stack.db,
      pushDeviceTable,
      { lastTestAt: now.subtract({ minutes: 5 }), lastTestOutcome: "accepted" },
      { sessionId: first.sid },
      { projectionOnly },
    );
    await updateRows(
      ctx.stack.db,
      pushDeviceTable,
      { tokenHash: own?.tokenHash, lastTestAt: now, lastTestOutcome: "too_late" },
      { sessionId: second.sid },
      { projectionOnly },
    );

    const answer = await writeRaw(first, PushDeviceHandlers.answerTest, { result: "rang" });

    expect(answer.status).not.toBe(200);
    expect(await answer.text()).toContain("push_test_not_sent");
  });
});
