import { describe, expect, test } from "bun:test";
import { PushDeviceHandlers } from "../constants.ts";
import { pushSuite, type SignedIn } from "./push-stage.ts";

const {
  stack,
  provider,
  newPerson,
  signIn,
  register,
  signInWithToken,
  writeOutcome,
  liveSidsOf,
  devicesOf,
  listFor,
  send,
  ringTestAlarm,
} = pushSuite();

const listedSids = async (session: SignedIn) =>
  (await listFor(session)).map(({ sessionId }) => sessionId).sort();
const signOut = (session: SignedIn, sessionId: string) =>
  writeOutcome(session, PushDeviceHandlers.signOutDevice, { sessionId });

/** Signed in at the computer in the first administration and on the phone in the other one. */
async function atComputerAndPhone() {
  const anna = await newPerson();
  const computer = await signIn(anna);
  return { anna, computer, phone: await signInWithToken(anna, "token-phone", anna.elsewhere) };
}

/** The phone is signed in to the first administration too: two sessions, one device. */
async function withPhoneInBoth() {
  const signedIn = await atComputerAndPhone();
  return { ...signedIn, samePhone: await signInWithToken(signedIn.anna, "token-phone") };
}

describe("my devices", () => {
  test("shows each device with its notification state, the calling one marked and first", async () => {
    const anna = await newPerson();
    const phone = await signIn(anna);
    const tablet = await signIn(anna);
    const browser = await signIn(anna);
    await register(phone, { token: "token-phone", deviceName: "Anna's iPhone" });
    const denied = { platform: "android", permission: "denied", deviceName: "Tablet" };
    await register(tablet, denied);

    const rows = await listFor(phone);
    expect(rows).toHaveLength(3);
    const rowOf = ({ sid }: SignedIn) => rows.find(({ sessionId }) => sessionId === sid);
    const named = { name: "Anna's iPhone", platform: "ios" };
    expect(rowOf(phone)).toMatchObject({ ...named, current: true, notifications: "on" });
    const off = { name: "Tablet", platform: "android", notifications: "off_on_device" };
    expect(rowOf(tablet)).toMatchObject({ ...off, current: false });
    // No device row and no native app: a browser, which cannot receive push.
    expect(rowOf(browser)).toMatchObject({ platform: null, notifications: "not_available" });
    for (const device of [phone, tablet, browser]) {
      expect((await listFor(device))[0]?.sessionId).toBe(device.sid);
    }
  });

  test("never contains an IP address or a token", async () => {
    const phone = await signInWithToken(await newPerson(), "token-secret-value");
    const rows = await listFor(phone);
    expect(rows).toHaveLength(1);
    const text = JSON.stringify(rows);
    expect(text).not.toContain("token-secret-value");
    expect(text).not.toContain("127.0.0.1");
    expect(text).not.toContain('"ip"');
  });

  test("shows the phone signed in to the other administration", async () => {
    const { computer, phone } = await atComputerAndPhone();
    expect(await listedSids(computer)).toEqual([computer.sid, phone.sid].sort());
    const [first, second] = await listFor(computer);
    expect(first).toMatchObject({ sessionId: computer.sid, current: true });
    expect(second).toMatchObject({ sessionId: phone.sid, notifications: "on" });
  });

  test("lists nothing of a colleague, in no administration", async () => {
    const { anna, computer, phone } = await atComputerAndPhone();
    const bert = await newPerson([anna.tenantId, anna.elsewhere]);
    for (const tenantId of [bert.tenantId, bert.elsewhere]) {
      const device = { token: `token-of-${tenantId}`, deviceName: "Bert's phone" };
      await register(await signIn(bert, tenantId), device);
    }
    expect(await listedSids(computer)).toEqual([computer.sid, phone.sid].sort());
    expect(JSON.stringify(await listFor(computer))).not.toContain("Bert's phone");
  });

  test("shows a phone signed in to both administrations once, as the own one when asked from it", async () => {
    const { computer, phone, samePhone } = await withPhoneInBoth();
    const fromComputer = await listFor(computer);
    expect(fromComputer.map(({ current }) => current)).toEqual([true, false]);
    expect(fromComputer[0]?.sessionId).toBe(computer.sid);
    for (const session of [phone, samePhone]) {
      const [own, other] = await listFor(session);
      expect(own).toMatchObject({ sessionId: session.sid, current: true });
      expect(other).toMatchObject({ sessionId: computer.sid, current: false });
    }
    expect(await listFor(phone)).toHaveLength(2);
  });
});

describe("signing out one device", () => {
  test("a session revoked in the session list disappears from the devices", async () => {
    const anna = await newPerson();
    const phone = await signInWithToken(anna, "token-phone");
    const tablet = await signInWithToken(anna, "token-tablet");
    expect(await listedSids(phone)).toEqual([phone.sid, tablet.sid].sort());
    const revoke = "sessions:write:user-session:revoke";
    expect(await writeOutcome(phone, revoke, { id: tablet.sid })).toBe("200");
    expect(await listedSids(phone)).toEqual([phone.sid]);
  });

  test("the phone can be signed out from the computer, and then it gets nothing", async () => {
    const { anna, computer, phone } = await atComputerAndPhone();
    await send(anna);
    await ringTestAlarm(anna);
    expect(provider.attempts).toEqual(["token-phone", "token-phone"]);

    expect(await signOut(computer, phone.sid)).toBe("200");
    await stack.drainJobs();
    expect(await liveSidsOf(anna)).toEqual([computer.sid]);
    expect(await devicesOf(anna)).toEqual([]);
    provider.reset();
    await send(anna);
    await ringTestAlarm(anna);
    expect(provider.attempts).toEqual([]);
    expect(await listedSids(computer)).toEqual([computer.sid]);
  });

  test("a device in the same administration can be signed out too", async () => {
    const { anna, computer, phone } = await atComputerAndPhone();
    const own = await signIn(anna);
    expect(await signOut(computer, own.sid)).toBe("200");
    expect(await liveSidsOf(anna)).toEqual([computer.sid, phone.sid].sort());
  });

  test("ends the sessions of that phone in both administrations", async () => {
    const { anna, computer } = await withPhoneInBoth();
    const shown = (await listFor(computer)).find(({ current }) => !current);
    expect(await signOut(computer, shown?.sessionId ?? "not listed")).toBe("200");
    expect(await liveSidsOf(anna)).toEqual([computer.sid]);
  });

  test("a colleague's session, an unknown and an already signed-out one get the same refusal", async () => {
    const { anna, computer, phone } = await atComputerAndPhone();
    const bert = await newPerson([anna.tenantId, anna.elsewhere]);
    const foreign = await signIn(bert, bert.elsewhere);
    expect(await signOut(computer, phone.sid)).toBe("200");

    const refusalOf = async (sessionId: string) => {
      const { signOutDevice } = PushDeviceHandlers;
      const { code, i18nKey, message, details } = await stack.http.writeErr(
        signOutDevice,
        { sessionId },
        computer,
      );
      return { code, i18nKey, message, details };
    };
    const unknown = await refusalOf(crypto.randomUUID());
    expect(unknown).toMatchObject({ details: { reason: "ownership_denied", userId: anna.id } });
    expect(await refusalOf(foreign.sid)).toEqual(unknown);
    expect(await refusalOf(phone.sid)).toEqual(unknown);
    expect(await liveSidsOf(bert)).toEqual([foreign.sid]);
    expect(await liveSidsOf(anna)).toEqual([computer.sid]);
  });
});

describe("signing out all other devices", () => {
  const signOutOthers = (session: SignedIn) =>
    stack.http.writeOk<{ signedOut: number }>(PushDeviceHandlers.signOutOtherDevices, {}, session);

  test("keeps this device with all its sessions and ends the rest in every administration", async () => {
    const { anna, phone, samePhone } = await withPhoneInBoth();
    await signIn(anna, anna.elsewhere);
    expect((await signOutOthers(samePhone)).signedOut).toBe(2);
    expect(await liveSidsOf(anna)).toEqual([phone.sid, samePhone.sid].sort());
  });

  test("ends several sign-ins of one browser in the same administration", async () => {
    const anna = await newPerson();
    const current = await signIn(anna);
    await signIn(anna);
    await signIn(anna);
    expect((await signOutOthers(current)).signedOut).toBe(2);
    expect(await liveSidsOf(anna)).toEqual([current.sid]);
  });

  test("a colleague's sessions stay signed in", async () => {
    const { anna, computer } = await withPhoneInBoth();
    const bert = await newPerson([anna.tenantId, anna.elsewhere]);
    const { sid } = await signIn(bert, bert.elsewhere);
    await signOutOthers(computer);
    expect(await liveSidsOf(anna)).toEqual([computer.sid]);
    expect(await liveSidsOf(bert)).toEqual([sid]);
  });
});
