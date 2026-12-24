import { describe, expect, test } from "bun:test";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/db";
import type { TenantId } from "@cosmicdrift/kumiko-framework/engine";
import { runJob } from "@cosmicdrift/kumiko-testing/helpers";
import { PushDeviceHandlers } from "../constants.ts";
import { pushDeviceUserIds, tenantHasPushDevices } from "../tenant-devices.ts";
import { pushTokenHashOf } from "../token-hash.ts";
import { ALARM, pushSuite } from "./push-stage.ts";

const {
  stack,
  provider,
  newPerson,
  signIn,
  register,
  signInWithToken,
  writeOutcome,
  expire,
  devicesOf,
  deviceOf,
  listFor,
  notify,
  attemptsOf,
} = pushSuite();

describe("a session registers its device", () => {
  test("registering again from the same session replaces the token", async () => {
    const anna = await newPerson();
    const phone = await signInWithToken(anna, "token-old");
    await register(phone, { platform: "android", token: "token-new" });

    expect((await devicesOf(anna)).map(({ platform }) => platform)).toEqual(["android"]);
    await notify(anna);
    expect(provider.sentTokens()).toEqual(["token-new"]);
  });

  test("a colleague registers their own device and never touches another person's", async () => {
    const anna = await newPerson();
    const bert = await newPerson([anna.tenantId, anna.elsewhere]);
    const annaPhone = await signInWithToken(anna, "token-anna");
    const bertPhone = await signInWithToken(bert, "token-bert");

    const owners = (await devicesOf(anna, bert)).map((row) => `${row.userId}:${row.sessionId}`);
    expect(owners.sort()).toEqual(
      [`${anna.id}:${annaPhone.sid}`, `${bert.id}:${bertPhone.sid}`].sort(),
    );
    await notify(anna);
    expect(provider.sentTokens()).toEqual(["token-anna"]);
  });

  test("an old call without permission counts as allowed", async () => {
    const phone = await signInWithToken(await newPerson(), "token-legacy");
    const { permission, tokenHash } = await deviceOf(phone);
    expect(permission ?? "granted").toBe("granted");
    expect(tokenHash).toBe(pushTokenHashOf("token-legacy"));
  });

  test("the sweep removes the device of an expired session and keeps a live one", async () => {
    const anna = await newPerson();
    await expire(await signInWithToken(anna, "token-expired"));
    const live = await signInWithToken(anna, "token-live");

    await runJob(stack, "channel-push:job:remove-dead-session-devices");
    expect((await devicesOf(anna)).map(({ sessionId }) => sessionId)).toEqual([live.sid]);
  });
});

describe("notifications turned off on the device", () => {
  const OFF = { permission: "denied", token: null, tokenHash: null };

  test("are stored without a token, and the device is skipped on send", async () => {
    const anna = await newPerson();
    await signInWithToken(anna, "token-phone");
    const tablet = await signIn(anna);
    const device = { platform: "android", permission: "denied", deviceName: "Kitchen tablet" };
    await register(tablet, device);

    expect(await deviceOf(tablet)).toMatchObject(OFF);
    await notify(anna);
    expect(provider.sentTokens()).toEqual(["token-phone"]);
  });

  test("a token sent along is never stored, a missing one with permission is refused", async () => {
    const anna = await newPerson();
    const phone = await signIn(anna);
    const withoutToken = { platform: "ios", permission: "granted" };
    expect(await writeOutcome(phone, PushDeviceHandlers.registerDevice, withoutToken)).toBe(
      "422 push_device_token_permission_mismatch",
    );
    expect(await devicesOf(anna)).toEqual([]);

    await register(phone, { token: "token-not-stored", permission: "denied" });
    expect(await deviceOf(phone)).toMatchObject(OFF);
  });

  test("turning them on later replaces the off state with a token", async () => {
    const anna = await newPerson();
    const phone = await signIn(anna);
    await register(phone, { permission: "denied" });
    await notify(anna);
    expect(provider.attempts).toEqual([]);

    await register(phone, { token: "token-now-on", permission: "granted" });
    await notify(anna);
    expect(provider.sentTokens()).toEqual(["token-now-on"]);
    expect(await devicesOf(anna)).toHaveLength(1);
  });
});

describe("a phone changes hands", () => {
  test.each([
    ["in the same administration", "tenantId", "granted", ["token-shared"]],
    ["in the same administration, notifications off", "tenantId", "denied", []],
    ["in another administration", "elsewhere", "granted", ["token-shared"]],
    ["in another administration, notifications off", "elsewhere", "denied", []],
  ] as const)(
    "%s: the previous person loses it, the new one learns nothing",
    async (_title, tenant, permission, tokensOfBert) => {
      const anna = await newPerson();
      const bert = await newPerson([anna.tenantId, anna.elsewhere]);
      const annaPhone = await signIn(anna);
      await register(annaPhone, { token: "token-shared", deviceName: "Anna's phone" });
      const bertPhone = await signIn(bert, bert[tenant]);
      const reply = await register(bertPhone, { token: "token-shared", permission });

      expect(JSON.stringify([reply, await listFor(bertPhone)])).not.toContain("Anna");
      expect(await devicesOf(anna)).toEqual([]);
      const { token, tokenHash } = await deviceOf(bertPhone);
      expect(tokenHash).toBe(permission === "granted" ? pushTokenHashOf("token-shared") : null);
      expect(token === null).toBe(permission === "denied");

      await notify(anna, ALARM, {});
      expect(provider.attempts).toEqual([]);
      expect(await attemptsOf(anna)).toMatchObject([{ error: "no_address" }]);
      await notify(bert, ALARM, {});
      expect(provider.sentTokens()).toEqual([...tokensOfBert]);
    },
  );

  test("releasing the token removes the previous person's device and registers nothing", async () => {
    const anna = await newPerson();
    const bert = await newPerson([anna.tenantId, anna.elsewhere]);
    await signInWithToken(anna, "token-released");
    const release = { token: "token-released" };
    expect(
      await writeOutcome(await signIn(bert), PushDeviceHandlers.releaseDeviceToken, release),
    ).toBe("200");

    expect(await devicesOf(anna, bert)).toEqual([]);
    await notify(anna);
    expect(provider.attempts).toEqual([]);
    expect(await attemptsOf(anna)).toMatchObject([{ error: "no_address" }]);
  });

  test("releasing a token keeps the caller's own device", async () => {
    const phone = await signInWithToken(await newPerson(), "token-own");
    const release = { token: "token-own" };
    expect(await writeOutcome(phone, PushDeviceHandlers.releaseDeviceToken, release)).toBe("200");
    expect((await deviceOf(phone)).tokenHash).toBe(pushTokenHashOf("token-own"));
  });

  test.each([
    ["one administration", "tenantId"],
    ["two administrations", "elsewhere"],
  ] as const)(
    "two people registering it at once in %s leave exactly one device",
    async (_title, tenant) => {
      const anna = await newPerson();
      const bert = await newPerson([anna.tenantId, anna.elsewhere]);
      const annaPhone = await signIn(anna);
      const bertPhone = await signIn(bert, bert[tenant]);

      // Several rounds, because one lucky interleaving would hide a lock that only covers one tenant.
      for (let round = 0; round < 8; round += 1) {
        const token = `token-raced-${round}`;
        await Promise.all([register(annaPhone, { token }), register(bertPhone, { token })]);
        expect(await devicesOf(anna, bert)).toHaveLength(1);
      }
    },
  );
});

describe("who in a tenant has a device", () => {
  const dbOf = (tenantId: TenantId) => createTenantDb({ db: stack.db, tenantId, mode: "tenant" });

  test("tenantHasPushDevices is true once anyone in that tenant registered one", async () => {
    const anna = await newPerson();
    expect(await tenantHasPushDevices(dbOf(anna.tenantId))).toBe(false);
    await signInWithToken(anna, "token-phone");
    expect(await tenantHasPushDevices(dbOf(anna.tenantId))).toBe(true);
    expect(await tenantHasPushDevices(dbOf(anna.elsewhere))).toBe(false);
  });

  test("pushDeviceUserIds names each member with a device once, only of that tenant", async () => {
    const anna = await newPerson();
    const { tenantId, elsewhere } = anna;
    await newPerson([tenantId, elsewhere]);
    await signInWithToken(anna, "token-phone");
    await signInWithToken(anna, "token-tablet");
    expect([...(await pushDeviceUserIds(dbOf(tenantId), tenantId))]).toEqual([anna.id]);
    expect([...(await pushDeviceUserIds(dbOf(elsewhere), elsewhere))]).toEqual([]);
  });
});
