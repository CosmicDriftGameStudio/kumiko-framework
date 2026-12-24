import { describe, expect, test } from "bun:test";
import { createTestUser } from "@cosmicdrift/kumiko-framework/seeding";
import { updateRows } from "@cosmicdrift/kumiko-testing/helpers";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { TenantHandlers } from "../../tenant/index.ts";
import { tenantTable } from "../../tenant/schema/tenant.ts";
import {
  PUSH_TEST_MAX_LATENESS_MS,
  PUSH_TEST_RATE_LIMIT,
  PushDeviceHandlers,
} from "../constants.ts";
import { pushDeviceTable } from "../executor.ts";
import { PushPermanentError } from "../types.ts";
import { type Person, pushSuite, type SignedIn } from "./push-stage.ts";

type TestReply = {
  readonly delaySeconds: number;
  readonly goesTo: readonly { readonly sessionId: string }[];
  readonly notSent: readonly { readonly sessionId: string; readonly reason: string }[];
};

const {
  stack,
  provider,
  switches,
  newPerson,
  signIn,
  register,
  signInWithToken,
  writeOutcome,
  expire,
  devicesOf,
  deviceOf,
  listFor,
  ringTestAlarm,
} = pushSuite();

const { sendTest, answerTest } = PushDeviceHandlers;
const startTest = (session: SignedIn) => stack.http.writeOk<TestReply>(sendTest, {}, session);
const answer = (session: SignedIn) => writeOutcome(session, answerTest, { result: "rang" });

/** The tenant is being destroyed, but its sessions still live. */
const destroy = ({ elsewhere }: Person) =>
  updateRows(
    stack.db,
    tenantTable,
    { status: "destroying" },
    { id: elsewhere },
    { projectionOnly: "test puts the tenant into destruction without ending its sessions" },
  );

describe("starting a test alarm", () => {
  test("names the devices it goes to and the ones it does not, each with a reason", async () => {
    const anna = await newPerson();
    const phone = await signInWithToken(anna, "token-phone");
    const elsewhere = await signInWithToken(anna, "token-elsewhere", anna.elsewhere);
    const tablet = await signIn(anna);
    await register(tablet, { permission: "denied" });
    const browser = await signIn(anna);

    const { delaySeconds, goesTo, notSent } = await startTest(phone);
    expect(delaySeconds).toBe(10);
    expect(goesTo.map(({ sessionId }) => sessionId).sort()).toEqual(
      [phone.sid, elsewhere.sid].sort(),
    );
    expect(new Map(notSent.map(({ sessionId, reason }) => [sessionId, reason]))).toEqual(
      new Map([
        [tablet.sid, "permission_off"],
        [browser.sid, "browser"],
      ]),
    );
  });

  test("names a phone signed in to both administrations once", async () => {
    const anna = await newPerson();
    await signInWithToken(anna, "token-phone");
    await signInWithToken(anna, "token-phone", anna.elsewhere);
    expect((await startTest(await signIn(anna))).goesTo).toHaveLength(1);
  });

  test("does not name a device in an administration being destroyed", async () => {
    const anna = await newPerson();
    const phone = await signInWithToken(anna, "token-phone");
    await signInWithToken(anna, "token-closing", anna.elsewhere);
    await destroy(anna);
    const { goesTo } = await startTest(phone);
    expect(goesTo.map(({ sessionId }) => sessionId)).toEqual([phone.sid]);
  });

  test("is allowed five times per ten minutes and person, the sixth is refused", async () => {
    const phone = await signInWithToken(await newPerson(), "token-phone");
    for (let i = 0; i < PUSH_TEST_RATE_LIMIT.max; i += 1) await startTest(phone);
    expect(await writeOutcome(phone, sendTest)).toStartWith("429");
  });
});

describe("the job of the test alarm", () => {
  test("sends the fixed text silently to devices that can receive and stores the outcome", async () => {
    const anna = await newPerson();
    const phone = await signInWithToken(anna, "token-phone");
    await register(await signIn(anna), { platform: "android", permission: "denied" });
    await ringTestAlarm(anna);

    expect(provider.sent).toHaveLength(1);
    const [message] = provider.sent;
    expect(message).toMatchObject({ token: "token-phone", title: "Test alarm", sound: false });
    const { lastTestOutcome, lastTestAt } = await deviceOf(phone);
    expect(lastTestOutcome).toBe("accepted");
    expect(lastTestAt).not.toBeNull();
  });

  test("rings a phone signed in to both administrations once", async () => {
    const anna = await newPerson();
    await signInWithToken(anna, "token-phone");
    await signInWithToken(anna, "token-phone", anna.elsewhere);
    await ringTestAlarm(anna);
    expect(provider.attempts).toEqual(["token-phone"]);
  });

  test("sends nothing and stores no outcome during an emergency stop of push", async () => {
    const anna = await newPerson();
    const phone = await signInWithToken(anna, "token-phone");
    switches.pushStopped = true;
    await ringTestAlarm(anna);
    expect(provider.attempts).toEqual([]);
    expect((await deviceOf(phone)).lastTestOutcome).toBeNull();

    switches.pushStopped = false;
    await ringTestAlarm(anna);
    expect(provider.attempts).toEqual(["token-phone"]);
  });

  test.each<[string, (anna: Person, other: SignedIn) => Promise<unknown>]>([
    [
      "in a disabled administration",
      ({ elsewhere }) => {
        const operator = createTestUser({ roles: ["SystemAdmin"] });
        return stack.http.writeOk(TenantHandlers.disable, { id: elsewhere }, operator);
      },
    ],
    ["in an administration being destroyed, even while its session lives", destroy],
    ["signed out before the time comes", (_anna, other) => expire(other)],
  ])("skips a device %s", async (_title, close) => {
    const anna = await newPerson();
    await signInWithToken(anna, "token-phone");
    const other = await signInWithToken(anna, "token-other", anna.elsewhere);
    await ringTestAlarm(anna);
    expect(provider.sentTokens()).toEqual(["token-other", "token-phone"]);

    await close(anna, other);
    provider.reset();
    await ringTestAlarm(anna);
    expect(provider.attempts).toEqual(["token-phone"]);
  });

  test("removes a device whose token the provider no longer knows", async () => {
    const anna = await newPerson();
    await signInWithToken(anna, "token-dead");
    provider.refuse("token-dead", new PushPermanentError("DeviceNotRegistered"));
    await ringTestAlarm(anna);
    expect(provider.attempts).toEqual(["token-dead"]);
    expect(await devicesOf(anna)).toEqual([]);
  });

  test("keeps the device after a failed send and stores the outcome rejected", async () => {
    const anna = await newPerson();
    const phone = await signInWithToken(anna, "token-down");
    provider.refuse("token-down", new Error("provider unreachable"));
    await ringTestAlarm(anna);
    expect((await deviceOf(phone)).lastTestOutcome).toBe("rejected");
  });

  test("does not reach a colleague's devices", async () => {
    const anna = await newPerson();
    await signInWithToken(anna, "token-anna");
    await signInWithToken(await newPerson([anna.tenantId, anna.elsewhere]), "token-bert");
    await ringTestAlarm(anna);
    expect(provider.attempts).toEqual(["token-anna"]);
  });

  test("that runs more than two minutes late sends nothing and asks no answer", async () => {
    const anna = await newPerson();
    const phone = await signInWithToken(anna, "token-phone", anna.elsewhere);
    await ringTestAlarm(anna, PUSH_TEST_MAX_LATENESS_MS + 1000);
    expect(provider.attempts).toEqual([]);
    expect((await listFor(phone))[0]?.lastTest).toMatchObject({ answerOpen: false });

    expect(await answer(phone)).toBe("422 push_test_not_sent");
    const { lastTestOutcome, lastTestAnswer } = await deviceOf(phone);
    expect(lastTestOutcome).toBe("too_late");
    expect(lastTestAnswer).toBeNull();
  });

  describe("in an app with the test sound on", () => {
    const loud = pushSuite({ testSound: true });

    test("rings", async () => {
      const anna = await loud.newPerson();
      await loud.signInWithToken(anna, "token-phone");
      await loud.ringTestAlarm(anna);
      expect(loud.provider.sent.map(({ sound }) => sound)).toStrictEqual([true]);
    });
  });
});

describe("answering a test alarm", () => {
  test("lands on the calling device only and is refused before any test reached it", async () => {
    const anna = await newPerson();
    const phone = await signInWithToken(anna, "token-phone");
    const tablet = await signInWithToken(anna, "token-tablet");
    expect(await answer(phone)).toBe("422 push_test_not_sent");

    await ringTestAlarm(anna);
    expect(await answer(phone)).toBe("200");
    expect((await deviceOf(phone)).lastTestAnswer).toBe("rang");
    expect((await deviceOf(tablet)).lastTestAnswer).toBeNull();
    expect((await listFor(phone))[0]?.lastTest?.answer).toBe("rang");
  });

  test("works from either session of a phone signed in to both administrations", async () => {
    const anna = await newPerson();
    const computer = await signIn(anna);
    const phone = await signInWithToken(anna, "token-phone", anna.elsewhere);
    const samePhone = await signInWithToken(anna, "token-phone");
    for (const answering of [phone, samePhone]) {
      provider.reset();
      await ringTestAlarm(anna);
      expect(provider.sent).toHaveLength(1);
      expect(await answer(answering)).toBe("200");
      const phones = (await listFor(computer)).filter(({ current }) => !current);
      expect(phones.map(({ lastTest }) => lastTest?.answer)).toStrictEqual(["rang"]);
    }
  });

  test("is refused when the newest test of that phone was never sent, although an older one was", async () => {
    const anna = await newPerson();
    const first = await signInWithToken(anna, "token-first");
    const second = await signInWithToken(anna, "token-second");
    const now = Temporal.Now.instant();
    const { tokenHash } = await deviceOf(first);
    for (const [{ sid }, history] of [
      [first, { lastTestAt: now.subtract({ minutes: 5 }), lastTestOutcome: "accepted" }],
      [second, { tokenHash, lastTestAt: now, lastTestOutcome: "too_late" }],
    ] as const) {
      await updateRows(
        stack.db,
        pushDeviceTable,
        history,
        { sessionId: sid },
        { projectionOnly: "test gives both sessions one device token and a test history" },
      );
    }
    expect(await answer(first)).toBe("422 push_test_not_sent");
  });
});
