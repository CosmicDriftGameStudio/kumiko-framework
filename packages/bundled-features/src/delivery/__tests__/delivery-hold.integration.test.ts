// A hold pauses queued mails: waiting mail goes out after release with "send", is dropped after
// "discard", and expires on its own. Security mails are never held.

import { afterAll, afterEach, beforeAll, describe, expect, setSystemTime, test } from "bun:test";
import { type SessionUser, SYSTEM_TENANT_ID } from "@cosmicdrift/kumiko-framework/engine";
import { colleagueOf, userOfNewTenant } from "@cosmicdrift/kumiko-testing/helpers";
import { DeliveryHandlers, DeliveryQueries } from "../constants.ts";
import {
  type FeedbackHarness,
  NOTICE,
  notifyMember,
  PLAIN,
  SECURITY,
  sentMails,
  setupFeedbackHarness,
} from "./address-feedback-harness.ts";
import { holdDelivery, operator, outcomeOfAttempt, releaseHold } from "./delivery-stage.ts";

const TEN_MINUTES = 10 * 60 * 1000;

let harness: FeedbackHarness;
beforeAll(async () => {
  harness = await setupFeedbackHarness();
});
afterAll(() => harness.stack.cleanup());
afterEach(() => setSystemTime());

// A tenant per test keeps holds of other tests (which name their tenant) out of the way.
async function newMember(): Promise<SessionUser> {
  const member = userOfNewTenant(["Member"]);
  const id = await harness.newMember(member.tenantId, `hold-${member.id}@example.com`);
  harness.delays.length = 0;
  sentMails.length = 0;
  return { ...member, id };
}

const hold = (scope: Record<string, unknown>) => holdDelivery(harness.stack, scope);
const release = (id: string, mode: "send" | "discard") => releaseHold(harness.stack, id, mode);
const tryHold = (scope: Record<string, unknown>, user = operator) =>
  harness.stack.http.write(
    DeliveryHandlers.holdDelivery,
    { reason: "Provider incident", ...scope },
    user,
  );

/** Runs the waiting mail jobs; answers with the fate of the person's mails of `type`. */
async function send({ id, tenantId }: SessionUser, type = NOTICE) {
  await harness.runSendJobs(tenantId);
  return {
    // Another address would show by itself: the mail went to the wrong person.
    mails: sentMails.map(({ address }) => (address === `${id}@probe.test` ? "theirs" : address)),
    log: (await harness.attemptsOf(type, tenantId)).map(outcomeOfAttempt),
  };
}
const notifyAndSend = async (person: SessionUser, type = NOTICE) => {
  await notifyMember(harness, person.tenantId, type, person.id);
  return send(person, type);
};

const HELD = { mails: [], log: ["queued:held"] };
const SENT = { mails: ["theirs"], log: ["sent"] };
const DROPPED = { mails: [], log: ["skipped:held"] };

type HoldRow = {
  readonly id: string;
  readonly waiting: number;
  readonly state: string;
  readonly setByUserId: string | null;
  readonly releasedByUserId: string | null;
};
const listedHolds = async () =>
  (await harness.stack.http.queryOk<{ rows: HoldRow[] }>(DeliveryQueries.holds, {}, operator)).rows;

describe("placing a hold", () => {
  test("needs at least one scope or everything", async () => {
    expect((await tryHold({})).status).toBe(422);
  });

  test("only a system admin may hold", async () => {
    const admin = userOfNewTenant(["TenantAdmin"]);
    expect((await tryHold({ everything: true }, admin)).status).toBe(403);
  });

  test.each([
    { heldTenantId: "acme" },
    { channel: "e-mail" },
    { channel: "inApp" },
    { notificationType: "fb:notify:nonsense" },
    { notificationType: SECURITY },
  ])("refuses a target that would hold nothing: %p", async (target) => {
    expect((await tryHold(target)).status).toBe(400);
  });

  test("the hold form offers only what a hold can stop", async () => {
    const options = async (kind: "message" | "channel") =>
      (
        await harness.stack.http.queryOk<{ rows: { value: string }[] }>(
          DeliveryQueries.holdOptions,
          { kind },
          operator,
        )
      ).rows.map((row) => row.value);
    const messages = await options("message");
    expect(messages).toContain(NOTICE);
    expect(messages).not.toContain(SECURITY);
    const channels = await options("channel");
    expect(channels).toContain("email");
    expect(channels).not.toContain("inApp");
  });
});

describe("what a hold does to mails", () => {
  test("held then released with send: exactly one mail, 'held' shown once meanwhile", async () => {
    const person = await newMember();
    const { id } = await hold({ heldTenantId: person.tenantId });
    expect(await notifyAndSend(person)).toEqual(HELD);
    expect(await send(person)).toEqual(HELD);
    expect(harness.delays).toHaveLength(2);
    expect(Math.max(...harness.delays)).toBeLessThanOrEqual(TEN_MINUTES);
    expect((await listedHolds()).find((row) => row.id === id)?.waiting).toBe(1);

    await release(id, "send");
    expect(await send(person)).toEqual(SENT);
    expect(await send(person)).toEqual(SENT);
  });

  test("held and expired meanwhile: no mail, ends as expired", async () => {
    const person = await newMember();
    const { id } = await hold({ heldTenantId: person.tenantId });
    expect(await notifyAndSend(person)).toEqual(HELD);
    await release(id, "send");
    setSystemTime(new Date(Date.now() + 2 * 60 * 60 * 1000));
    expect(await send(person)).toEqual({ mails: [], log: ["skipped:expired"] });
  });

  test("released with discard: the waiting mail is dropped, a new one goes out", async () => {
    const person = await newMember();
    const { id } = await hold({ heldTenantId: person.tenantId });
    expect(await notifyAndSend(person)).toEqual(HELD);
    await release(id, "discard");
    expect(await send(person)).toEqual(DROPPED);
    const { mails, log } = await notifyAndSend(person);
    expect(mails).toEqual(["theirs"]);
    expect(log.sort()).toEqual(["sent", "skipped:held"]);
  });

  test("discard also drops a message type without a catalog entry", async () => {
    const person = await newMember();
    const { id } = await hold({ heldTenantId: person.tenantId, notificationType: PLAIN });
    expect(await notifyAndSend(person, PLAIN)).toEqual(HELD);
    await release(id, "discard");
    expect(await send(person, PLAIN)).toEqual(DROPPED);
  });

  test("a security mail goes out despite an active hold of everything", async () => {
    const person = await newMember();
    const { id } = await hold({ everything: true });
    expect(await notifyAndSend(person, SECURITY)).toEqual(SENT);
    await release(id, "discard");
  });

  test("everything wins over a tenant chosen before it was switched on", async () => {
    const person = await newMember();
    const { id } = await hold({ everything: true, heldTenantId: crypto.randomUUID() });
    expect(await notifyAndSend(person)).toEqual(HELD);
    await release(id, "send");
  });

  test("a hold of another tenant does not touch this one", async () => {
    const person = await newMember();
    await hold({ heldTenantId: crypto.randomUUID() });
    expect(await notifyAndSend(person)).toEqual(SENT);
  });
});

describe("the list of holds", () => {
  test("releasing twice is refused", async () => {
    const { id } = await hold({ heldTenantId: crypto.randomUUID() });
    await release(id, "send");
    const again = { id, mode: "send" };
    const response = await harness.stack.http.write(DeliveryHandlers.releaseHold, again, operator);
    expect(response.status).toBe(422);
  });

  test("the list says who set and who released a hold", async () => {
    const setter = colleagueOf(operator, ["SystemAdmin"]);
    const releaser = colleagueOf(operator, ["SystemAdmin"]);
    expect(setter.tenantId).toBe(SYSTEM_TENANT_ID);
    expect(setter.id).not.toBe(releaser.id);
    const { id } = await holdDelivery(harness.stack, { heldTenantId: crypto.randomUUID() }, setter);
    await releaseHold(harness.stack, id, "discard", releaser);
    expect((await listedHolds()).find((row) => row.id === id)).toMatchObject({
      setByUserId: setter.id,
      releasedByUserId: releaser.id,
    });
  });

  test("an old active hold stays listed behind more released ones than the history shows", async () => {
    const active = await hold({ heldTenantId: crypto.randomUUID() });
    for (let index = 0; index < 201; index += 1) {
      const released = await hold({ heldTenantId: crypto.randomUUID() });
      await release(released.id, "discard");
    }
    const rows = await listedHolds();
    expect(rows.map((row) => row.id)).toContain(active.id);
    expect(rows.filter((row) => row.state !== "active")).toHaveLength(200);
  });
});
