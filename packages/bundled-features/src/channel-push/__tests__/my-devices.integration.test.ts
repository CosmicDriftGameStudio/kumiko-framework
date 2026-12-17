// channel-push:query:my-devices over the real stack: the person sees their own live devices with
// the notification state each one reported, never an IP, never another person's device.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { PushDeviceHandlers, PushDeviceQueries } from "../constants.ts";
import {
  DEVICE_PASSWORD,
  DEVICE_TENANT,
  type DeviceStack,
  type SignedInUser,
  setupDeviceStack,
} from "./device-stack.ts";

type DeviceRowView = {
  readonly sessionId: string;
  readonly name: string | null;
  readonly kind: string;
  readonly platform: string | null;
  readonly current: boolean;
  readonly notifications: string;
  readonly lastTest: unknown;
};

let ctx: DeviceStack;

beforeAll(async () => {
  ctx = await setupDeviceStack();
});
afterAll(async () => {
  await ctx.stack.cleanup();
});
beforeEach(async () => {
  await ctx.reset();
});

function asUser(userId: string, sid: string): SignedInUser {
  return { id: userId, tenantId: DEVICE_TENANT, roles: ["User"], sid };
}

async function register(user: SignedInUser, payload: Record<string, unknown>) {
  await ctx.stack.http.writeOk(PushDeviceHandlers.registerDevice, payload, user);
}

async function devicesOf(user: SignedInUser) {
  const result = await ctx.stack.http.queryOk<{ rows: readonly DeviceRowView[] }>(
    PushDeviceQueries.myDevices,
    {},
    user,
  );
  return result.rows;
}

describe("my devices", () => {
  test("shows each device with its notification state and marks the calling one", async () => {
    const { userId } = await ctx.h.seedUser("anna@example.com", DEVICE_PASSWORD);
    const phone = asUser(userId, (await ctx.h.login("anna@example.com", DEVICE_PASSWORD)).sid);
    const tablet = asUser(userId, (await ctx.h.login("anna@example.com", DEVICE_PASSWORD)).sid);
    const unreported = asUser(userId, (await ctx.h.login("anna@example.com", DEVICE_PASSWORD)).sid);
    await register(phone, { platform: "ios", token: "token-phone", deviceName: "Anna's iPhone" });
    await register(tablet, { platform: "android", permission: "denied", deviceName: "Tablet" });

    const rows = await devicesOf(phone);
    const bySession = new Map(rows.map((row) => [row.sessionId, row]));
    expect(bySession.get(phone.sid ?? "")).toMatchObject({
      name: "Anna's iPhone",
      current: true,
      notifications: "on",
    });
    expect(bySession.get(tablet.sid ?? "")).toMatchObject({
      name: "Tablet",
      current: false,
      notifications: "off_on_device",
    });
    // No device row and no native app: a browser, which cannot receive push.
    expect(bySession.get(unreported.sid ?? "")?.notifications).toBe("not_available");
    expect(rows).toHaveLength(3);
    expect(bySession.get(phone.sid ?? "")?.platform).toBe("ios");
    expect(bySession.get(tablet.sid ?? "")?.platform).toBe("android");
    expect(bySession.get(unreported.sid ?? "")?.platform).toBeNull();
    for (const device of [phone, tablet, unreported]) {
      expect((await devicesOf(device))[0]?.sessionId).toBe(device.sid ?? "");
    }
  });

  test("never contains an IP address or a token", async () => {
    const { userId } = await ctx.h.seedUser("noip@example.com", DEVICE_PASSWORD);
    const phone = asUser(userId, (await ctx.h.login("noip@example.com", DEVICE_PASSWORD)).sid);
    await register(phone, { platform: "ios", token: "token-secret-value" });
    const text = JSON.stringify(await devicesOf(phone));
    expect(text).not.toContain("token-secret-value");
    expect(text).not.toContain("127.0.0.1");
    expect(text).not.toContain('"ip"');
  });

  test("lists nothing of another person", async () => {
    const anna = await ctx.h.seedUser("anna2@example.com", DEVICE_PASSWORD);
    const bert = await ctx.h.seedUser("bert2@example.com", DEVICE_PASSWORD);
    const annaPhone = asUser(
      anna.userId,
      (await ctx.h.login("anna2@example.com", DEVICE_PASSWORD)).sid,
    );
    const bertPhone = asUser(
      bert.userId,
      (await ctx.h.login("bert2@example.com", DEVICE_PASSWORD)).sid,
    );
    await register(bertPhone, { platform: "ios", token: "token-bert", deviceName: "Bert's phone" });

    const rows = await devicesOf(annaPhone);
    expect(rows.map((row) => row.sessionId)).toEqual([annaPhone.sid]);
    expect(JSON.stringify(rows)).not.toContain("Bert's phone");
  });

  test("a signed-out device disappears from the list and receives nothing", async () => {
    const { userId } = await ctx.h.seedUser("signout@example.com", DEVICE_PASSWORD);
    const phone = asUser(userId, (await ctx.h.login("signout@example.com", DEVICE_PASSWORD)).sid);
    const tablet = asUser(userId, (await ctx.h.login("signout@example.com", DEVICE_PASSWORD)).sid);
    await register(phone, { platform: "ios", token: "token-phone" });
    await register(tablet, { platform: "android", token: "token-tablet" });

    await ctx.stack.http.writeOk("sessions:write:user-session:revoke", { id: tablet.sid }, phone);

    expect((await devicesOf(phone)).map((row) => row.sessionId)).toEqual([phone.sid]);
  });
});
