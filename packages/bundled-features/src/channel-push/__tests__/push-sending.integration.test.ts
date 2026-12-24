import { describe, expect, test } from "bun:test";
import { createTestUser } from "@cosmicdrift/kumiko-framework/seeding";
import { waitFor } from "@cosmicdrift/kumiko-testing/helpers";
import { PASSWORD, storedTenant } from "../../__tests__/account-stage.ts";
import { buildChannelContext, withSystemDbFor } from "../../delivery/index.ts";
import { makeSessionHelpers } from "../../sessions/__tests__/test-helpers.ts";
import { TenantHandlers } from "../../tenant/index.ts";
import { PushDeviceHandlers } from "../constants.ts";
import { pushTokenHashOf } from "../token-hash.ts";
import { PushPermanentError } from "../types.ts";
import { ALARM, PING, pushSuite, type SignedIn } from "./push-stage.ts";

const {
  stack,
  provider,
  switches,
  logged,
  newPerson,
  register,
  signInWithToken,
  expire,
  liveSidsOf,
  devicesOf,
  deviceOf,
  notify,
  attemptsOf,
  send,
} = pushSuite();

/** A failure that quotes the token, as provider texts do. */
const providerDown = (token: string) => new Error(`provider rejected ${token}`);
const unregistered = () => new PushPermanentError("DeviceNotRegistered");

/** Signed in on both: in one administration, or with the tablet in the other one. */
async function personWithPhoneAndTablet(tablets: "sameTenant" | "elsewhere" = "sameTenant") {
  const person = await newPerson();
  const phone = await signInWithToken(person, "token-phone");
  const tabletTenant = tablets === "elsewhere" ? person.elsewhere : person.tenantId;
  const tablet = await signInWithToken(person, "token-tablet", tabletTenant);
  return { person, phone, tablet, sent: { status: "sent" as const, address: person.id } };
}

const sidsOf = (devices: Awaited<ReturnType<typeof devicesOf>>) =>
  devices.map(({ sessionId }) => sessionId);

describe("a notification to a person", () => {
  test("reaches every device, and a sign-out removes only its own", async () => {
    const person = await newPerson();
    const { login, authedPost } = makeSessionHelpers(stack, person.tenantId);
    const registerOverHttp = async (token: string) => {
      const session = await login(person.email, PASSWORD);
      const payload = { platform: "ios", token };
      const command = { type: PushDeviceHandlers.registerDevice, payload };
      expect((await authedPost("/api/write", session.token, command)).status).toBe(200);
      return session;
    };
    const phone = await registerOverHttp("token-phone");
    const tablet = await registerOverHttp("token-tablet");
    await notify(person, ALARM, {});
    expect(provider.sentTokens()).toEqual(["token-phone", "token-tablet"]);

    // The revoke lives in the /auth/logout route; the logout write handler only acknowledges.
    expect((await authedPost("/api/auth/logout", phone.token)).status).toBe(200);
    await waitFor(async () => {
      await stack.eventDispatcher?.runOnce();
      await stack.drainJobs();
      expect(sidsOf(await devicesOf(person))).toEqual([tablet.sid]);
    });

    provider.reset();
    await notify(person, ALARM, {});
    expect(provider.sentTokens()).toEqual(["token-tablet"]);
  });

  test("of the catalog carries the named fields next to the unchanged target", async () => {
    const { person } = await personWithPhoneAndTablet();
    const target = { screenId: "push-probe:screen:monitor", entityId: "7" };
    const named = { screen: "monitors", id: "7", BEFORE_START: true };
    await notify(person, ALARM, {
      customerName: "Ada Lovelace",
      target,
      pushData: { ...named, target: "overwritten" },
    });
    const data = { ...named, target };
    expect(provider.sent.map((message) => message.data)).toStrictEqual([data, data]);
  });

  test("skips an expired session, and without a live device ends in no_address", async () => {
    const { person, phone, tablet } = await personWithPhoneAndTablet();
    await expire(phone);
    await notify(person);
    expect(provider.attempts).toEqual(["token-tablet"]);

    await expire(tablet);
    provider.reset();
    await notify(person);
    expect(provider.attempts).toEqual([]);
    expect((await attemptsOf(person)).map(({ error }) => error)).toContain("no_address");
  });

  test("who never registered a device ends in no_address", async () => {
    const person = await newPerson();
    await notify(person);
    expect(provider.attempts).toEqual([]);
    expect((await attemptsOf(person)).map(({ error }) => error)).toEqual(["no_address"]);
  });

  test("that the provider refuses for good is a failed attempt, logged without the token", async () => {
    const person = await newPerson();
    const phone = await signInWithToken(person, "token-secret-value");
    await register(phone, { platform: "android", token: "token-secret-value" });
    provider.refuse("token-secret-value", new PushPermanentError("MessageTooBig"));
    await notify(person);

    const attempts = await attemptsOf(person);
    expect(attempts).toHaveLength(1);
    expect(attempts).toMatchObject([{ status: "failed", error: "send_failed" }]);
    expect(logged()).toContain("push device send failed: PushPermanentError");
    expect(logged()).toContain('"platform":"android"');
    expect(logged()).toContain((await deviceOf(phone)).id);
    expect(JSON.stringify([attempts, logged()])).not.toContain("token-secret-value");
  });
});

describe("a notification sent by the delivery job", () => {
  test("is delivered once after a transient failure, no token in the log", async () => {
    const person = await newPerson();
    await signInWithToken(person, "token-secret-value");
    provider.refuse("token-secret-value", providerDown("token-secret-value"), { times: 1 });
    switches.deliverThroughJobs = true;
    await notify(person);
    await stack.drainJobs();

    expect(provider.attempts).toHaveLength(2);
    expect(provider.sentTokens()).toEqual(["token-secret-value"]);
    const attempts = await attemptsOf(person);
    expect(attempts.map(({ status }) => status)).toEqual(["sent"]);
    expect(logged()).toContain("push device send failed");
    expect(JSON.stringify([attempts, logged()])).not.toContain("token-secret-value");
  });

  test("removes a device the provider no longer knows", async () => {
    const person = await newPerson();
    await signInWithToken(person, "token-gone");
    provider.refuse("token-gone", unregistered());
    switches.deliverThroughJobs = true;
    await notify(person);
    await stack.drainJobs();

    expect(provider.attempts).toEqual(["token-gone"]);
    expect(await devicesOf(person)).toEqual([]);
    expect(logged()).not.toContain("push device removal failed");
  });
});

describe("a send of the channel", () => {
  test("throws when no device is reached and a failure was transient, so the job tries again", async () => {
    const person = await newPerson();
    await signInWithToken(person, "token-secret-value");
    provider.refuse("token-secret-value", providerDown("token-secret-value"));
    const failure = await send(person).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(Error);
    expect(String(failure)).toBe("Error: send_failed");
  });

  test.each([
    ["gets it on a retry, the other one not twice", 2, ["token-phone", "token-tablet"]],
    ["is given up after the retries", Number.POSITIVE_INFINITY, ["token-phone"]],
  ])("counts as sent: a device that missed it %s", async (_title, times, delivered) => {
    const { person, sent } = await personWithPhoneAndTablet();
    provider.refuse("token-tablet", providerDown("token-tablet"), { times });
    expect(await send(person)).toEqual(sent);
    expect(provider.sentTokens()).toEqual(delivered);
    const retried = ["token-tablet", "token-tablet"];
    expect(provider.attempts.sort()).toEqual(["token-phone", "token-tablet", ...retried]);
  });

  test("fails without a throw when every failure is permanent, and keeps the device", async () => {
    const person = await newPerson();
    await signInWithToken(person, "token-phone");
    provider.refuse("token-phone", new PushPermanentError("MessageTooBig"));
    const failed = { status: "failed", error: "send_failed", address: person.id } as const;
    expect(await send(person)).toEqual(failed);
    expect(await devicesOf(person)).toHaveLength(1);
  });

  test.each([
    ["the same administration", "sameTenant"],
    ["another administration, in its own tenant", "elsewhere"],
  ] as const)(
    "removes an unregistered device in %s, the live one stays",
    async (_title, tablets) => {
      const { person, phone, sent } = await personWithPhoneAndTablet(tablets);
      provider.refuse("token-tablet", unregistered());
      expect(await send(person)).toEqual(sent);
      expect(sidsOf(await devicesOf(person))).toEqual([phone.sid]);
      expect(logged()).toContain("push device send failed");
      expect(logged()).not.toContain("token-tablet");
    },
  );

  describe("reads the devices again before a retry", () => {
    const newToken = (tablet: SignedIn) => () =>
      register(tablet, { platform: "android", token: "token-tablet-new" });

    test("a session that ended meanwhile gets nothing", async () => {
      const { person, tablet, sent } = await personWithPhoneAndTablet();
      const meanwhile = () => expire(tablet);
      provider.refuse("token-tablet", providerDown("token-tablet"), { meanwhile });
      expect(await send(person)).toEqual(sent);
      expect(provider.attempts.sort()).toEqual(["token-phone", "token-tablet"]);
    });

    test("a token registered meanwhile is used", async () => {
      const { person, tablet } = await personWithPhoneAndTablet();
      const meanwhile = newToken(tablet);
      provider.refuse("token-tablet", providerDown("token-tablet"), { meanwhile });
      await send(person);
      expect(provider.attempts.sort()).toEqual(["token-phone", "token-tablet", "token-tablet-new"]);
    });

    test("an unregistered report for the old token keeps the row with the new one", async () => {
      const { person, tablet } = await personWithPhoneAndTablet();
      provider.refuse("token-tablet", unregistered(), { meanwhile: newToken(tablet) });
      await send(person);
      expect(provider.attempts).toContain("token-tablet");
      expect((await deviceOf(tablet)).tokenHash).toBe(pushTokenHashOf("token-tablet-new"));
    });
  });
});

describe("push to the devices of every administration", () => {
  test("marks the device in the other one with the tenant of the message", async () => {
    const { person } = await personWithPhoneAndTablet("elsewhere");
    await send(person);
    expect(provider.sentTokens()).toEqual(["token-phone", "token-tablet"]);
    const tenants = new Map(provider.sent.map(({ token, data }) => [token, data?.["tenantId"]]));
    expect(tenants.get("token-phone")).toBeUndefined();
    expect(tenants.get("token-tablet")).toBe(person.tenantId);
  });

  test("needs the cross-tenant reader, which only a channel of a system-scoped feature gets", async () => {
    const { person } = await personWithPhoneAndTablet("elsewhere");
    const plain = buildChannelContext(stack.db, stack.registry, undefined, person.tenantId);
    expect(plain.systemDb).toBeUndefined();
    expect(withSystemDbFor(plain, stack.db, "push").systemDb).toBeDefined();
    expect(withSystemDbFor(plain, stack.db, "inApp").systemDb).toBeUndefined();
    expect(withSystemDbFor(plain, stack.db, "unknown").systemDb).toBeUndefined();

    await send(person, { ownTenantOnly: true });
    expect(provider.attempts).toEqual(["token-phone"]);
  });

  test("needs a catalog entry: any other message stays in its own administration", async () => {
    const { person } = await personWithPhoneAndTablet("elsewhere");
    await send(person, { type: PING });
    expect(provider.attempts).toEqual(["token-phone"]);
  });

  test("sends once to a device signed in to both", async () => {
    const { person } = await personWithPhoneAndTablet("elsewhere");
    await signInWithToken(person, "token-phone", person.elsewhere);
    await send(person);
    expect(provider.attempts.sort()).toEqual(["token-phone", "token-tablet"]);
  });

  test("skips a session that ended in the other one", async () => {
    const { person, tablet } = await personWithPhoneAndTablet("elsewhere");
    await expire(tablet);
    await send(person);
    expect(provider.attempts).toEqual(["token-phone"]);
  });

  test("skips an administration the person was removed from, whose session ended too", async () => {
    const { person, phone } = await personWithPhoneAndTablet("elsewhere");
    await stack.http.writeOk(
      TenantHandlers.removeMember,
      { userId: person.id, tenantId: person.elsewhere },
      createTestUser({ roles: ["SystemAdmin"] }),
    );
    expect(await liveSidsOf(person)).toEqual([phone.sid]);
    await send(person);
    expect(provider.attempts).toEqual(["token-phone"]);
  });

  test("reaches nothing with a message of a tenant the person does not belong to", async () => {
    const { person } = await personWithPhoneAndTablet("elsewhere");
    const skipped = { status: "skipped", error: "no_address" } as const;
    expect(await send(person, { tenantId: await storedTenant(stack) })).toEqual(skipped);
    expect(provider.attempts).toEqual([]);
  });

  test("never reaches a colleague's devices", async () => {
    const { person } = await personWithPhoneAndTablet("elsewhere");
    const colleague = await newPerson([person.tenantId, person.elsewhere]);
    await signInWithToken(colleague, "token-bert");
    await send(person);
    expect(provider.attempts.sort()).toEqual(["token-phone", "token-tablet"]);
  });
});
