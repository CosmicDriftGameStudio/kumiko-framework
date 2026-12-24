// Aborted, repeated and failed runs: an item is never lost and never mailed twice.

import { describe, expect, setSystemTime, test } from "bun:test";
import type { EnvelopeCipher } from "@cosmicdrift/kumiko-framework/secrets";
import { deleteRows, updateRows } from "@cosmicdrift/kumiko-testing/helpers";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import type { Account } from "../../__tests__/account-stage.ts";
import { queueCollectedItem } from "../collected-items.ts";
import { COLLECTED_MAIL_NOTIFICATION } from "../constants.ts";
import { deliverySendJob } from "../jobs.ts";
import { deliveryAttemptsTable, deliveryCollectedItemsTable } from "../tables.ts";
import {
  chooseMode,
  DEADLINE,
  deliverySuite,
  holdDelivery,
  LATER_THAT_MORNING,
  leaveTenant,
  markRead,
  NEXT_COLLECTION,
  QUEUED_AT,
  releaseHold,
} from "./delivery-stage.ts";

const suite = deliverySuite();
const { stack, cipher, transport, settings, jobContext, runSendJobs, takeSendJobs } = suite;
const { notify, member, memberWithItem, queueItem, startCollection, collect } = suite;
const { mailsTo, waiting, attemptsOf, fateOf } = suite;

const ONE_ITEM = "1 new notification in Acme";
const WAITING = { mails: [], waiting: 1, log: ["queued:collected"] };
const IN_ONE_MAIL = { mails: [ONE_ITEM], waiting: 0, log: ["skipped:collected_into"] };
const later = { at: LATER_THAT_MORNING };

const removeWaiting = ({ id }: Account) =>
  deleteRows(
    stack.db,
    deliveryCollectedItemsTable,
    { recipientId: id },
    { projectionOnly: "test takes the waiting item away without its event" },
  );
const changeWaiting = ({ id }: Account, values: Record<string, unknown>) =>
  updateRows(
    stack.db,
    deliveryCollectedItemsTable,
    values,
    { recipientId: id },
    { projectionOnly: "test puts the waiting item into a state only an aborted run leaves" },
  );
const changeAttempts = (person: Account, type: string, values: Record<string, unknown>) =>
  updateRows(
    stack.db,
    deliveryAttemptsTable,
    values,
    { recipientId: person.id, notificationType: type, channel: "email" },
    { projectionOnly: "test gives the log row the state of a verdict or of a lost job" },
  );

/** Every one of the jobs fails; without `context` the runner would still retry them. */
async function failSendJobs(
  { tenantId }: Account,
  jobs: ReturnType<typeof takeSendJobs>,
  context: { readonly finalAttempt?: boolean } = {},
): Promise<void> {
  expect(jobs).toHaveLength(1);
  for (const job of jobs) {
    transport.failNext = { message: "smtp down" };
    await expect(deliverySendJob(job, { ...jobContext(tenantId), ...context })).rejects.toThrow();
  }
}

describe("a send job that runs twice", () => {
  test("after the collection took the item: no new waiting item, no second mail, row unchanged", async () => {
    const person = await member("collected");
    const jobs = await queueItem(person);
    await collect(person);
    expect(await fateOf(person)).toEqual(IN_ONE_MAIL);
    const before = await attemptsOf(person);
    await runSendJobs(person.tenantId, jobs);
    await collect(person);
    expect(await fateOf(person)).toEqual(IN_ONE_MAIL);
    expect(await attemptsOf(person)).toEqual(before);
  });

  test("after the item was lost between the event and the insert: the retry creates it, one mail goes out", async () => {
    const person = await member("collected");
    const jobs = await queueItem(person);
    await removeWaiting(person);
    expect(await fateOf(person)).toEqual({ ...WAITING, waiting: 0 });
    await runSendJobs(person.tenantId, jobs);
    expect(await fateOf(person)).toEqual(WAITING);
    await collect(person);
    expect(await fateOf(person)).toEqual(IN_ONE_MAIL);
  });

  test("whose first send threw and who then switched to collected: one waiting item, one collected mail", async () => {
    const person = await member("immediate");
    const jobs = await notify(person);
    await failSendJobs(person, jobs);
    // The runner still retries: on its way with the reason, not failed.
    expect(await fateOf(person)).toEqual({ mails: [], waiting: 0, log: ["queued:send_failed"] });
    await chooseMode(stack, person, DEADLINE, "collected");
    await runSendJobs(person.tenantId, jobs);
    expect(await fateOf(person)).toEqual(WAITING);
    await collect(person);
    expect(await fateOf(person)).toEqual(IN_ONE_MAIL);
  });

  test.each(["undeliverable", "mailbox_full", "marked_as_spam"])(
    "after the provider's verdict %s: no waiting item, the row stays failed",
    async (verdict) => {
      const person = await member("collected");
      const jobs = await queueItem(person);
      await removeWaiting(person);
      await changeAttempts(person, DEADLINE, { status: "failed", error: verdict });
      await runSendJobs(person.tenantId, jobs);
      expect(await fateOf(person)).toEqual({ mails: [], waiting: 0, log: [`failed:${verdict}`] });
    },
  );

  test("twice before the collection: still one waiting item", async () => {
    const person = await member("collected");
    await runSendJobs(person.tenantId, await queueItem(person));
    expect(await fateOf(person)).toEqual(WAITING);
  });
});

describe("an item whose content cannot be opened", () => {
  test("a key service that is briefly away loses nothing: the item waits and the next run sends it", async () => {
    const person = await memberWithItem({ title: "First" });
    await queueItem(person, { title: "Second" });
    let calls = 0;
    const unreachableOnce: EnvelopeCipher = {
      ...cipher,
      decrypt: async (stored, scope) => {
        calls += 1;
        if (calls === 1) throw new Error("key service unreachable");
        return cipher.decrypt(stored, scope);
      },
    };
    await collect(person, { cipher: unreachableOnce });
    expect(await fateOf(person)).toEqual({
      mails: [ONE_ITEM],
      waiting: 1,
      log: ["queued:collected", "skipped:collected_into"],
    });
    await collect(person, later);
    expect(await fateOf(person)).toEqual({
      mails: [ONE_ITEM, ONE_ITEM],
      waiting: 0,
      log: ["skipped:collected_into", "skipped:collected_into"],
    });
  });

  test.each<[string, (person: Account) => Promise<string>]>([
    ["is no sealed text at all", async () => "not an envelope"],
    [
      "was sealed as something else",
      ({ tenantId }) => cipher.encrypt('{"purpose":"other"}', { tenantId }),
    ],
  ])("content that %s ends as failed, the person's other items still go out", async (_, broken) => {
    const person = await memberWithItem({ title: "Broken" });
    await changeWaiting(person, { content: await broken(person) });
    await queueItem(person, { title: "Fine" });
    await collect(person);
    expect(await fateOf(person)).toEqual({
      mails: [ONE_ITEM],
      waiting: 0,
      log: ["failed:send_failed", "skipped:collected_into"],
    });
    expect(mailsTo(person)[0]?.html).toContain("Fine");
  });
});

describe("a run that stopped halfway", () => {
  type Waiting = Awaited<ReturnType<typeof waiting>>[number];

  // Puts a waiting item back, as if the removal after the mail had never happened.
  async function requeue(person: Account, item: Waiting | undefined): Promise<void> {
    if (item === undefined) throw new Error("no waiting item");
    await queueCollectedItem(stack.db, {
      tenantId: person.tenantId,
      recipientId: person.id,
      deliveryAttemptId: item.deliveryAttemptId,
      notificationType: DEADLINE,
      priority: "normal",
      notifyCallId: undefined,
      subjectKey: undefined,
      queuedAtEpochMs: QUEUED_AT.getTime(),
      sealedContent: item.content,
    });
  }

  test("running the job again after it finished sends nothing more", async () => {
    const person = await memberWithItem();
    await collect(person);
    expect(await collect(person, later)).toBe(0);
    expect(await fateOf(person)).toEqual(IN_ONE_MAIL);
  });

  test("a crash after the mail was queued but before the items were removed repeats nothing", async () => {
    const person = await memberWithItem();
    const [item] = await waiting(person);
    await collect(person);
    await requeue(person, item);
    await collect(person, later);
    expect(await fateOf(person)).toEqual(IN_ONE_MAIL);
  });

  test("the second run closes the leftover against the mail that exists, without a second mail", async () => {
    const person = await memberWithItem({ title: "First" });
    await queueItem(person, { title: "Second" });
    const [leftover] = await waiting(person);
    await collect(person);
    const [mail] = await attemptsOf(person, COLLECTED_MAIL_NOTIFICATION);
    expect(mail?.idempotencyKey).toEqual(expect.any(String));
    await requeue(person, leftover);
    await changeWaiting(person, { mailKey: mail?.idempotencyKey });
    await collect(person, later);
    expect(await fateOf(person)).toEqual({
      mails: ["2 new notifications in Acme"],
      waiting: 0,
      log: ["skipped:collected_into", "skipped:collected_into"],
    });
  });

  test.each<[string, (person: Account) => Promise<unknown>, Awaited<ReturnType<typeof fateOf>>]>([
    [
      "read in the app meanwhile: checked again, not in the mail",
      (person) => markRead(stack, person),
      { mails: [], waiting: 0, log: ["skipped:already_read"] },
    ],
    [
      "no longer a member meanwhile: checked again, not in the mail",
      (person) => leaveTenant(stack, person),
      { mails: [], waiting: 0, log: ["skipped:not_a_member"] },
    ],
    ["still wanted: goes out under a new key in the same run", async () => {}, IN_ONE_MAIL],
  ])("a key without a mail behind it, %s", async (_name, meanwhile, fate) => {
    const person = await memberWithItem();
    await changeWaiting(person, { mailKey: "collected-mail:orphan-key" });
    await meanwhile(person);
    await collect(person);
    expect(await fateOf(person)).toEqual(fate);
  });

  test("an item the mail could not take yet loses its key and is judged again by the next run", async () => {
    const person = await memberWithItem();
    settings.mailStopped = true;
    await collect(person);
    expect((await waiting(person)).map((item) => item.mailKey ?? null)).toEqual([null]);
    settings.mailStopped = false;
    setSystemTime(new Date("2026-06-10T07:40:00Z"));
    await holdDelivery(stack, { heldTenantId: person.tenantId, notificationType: DEADLINE });
    await collect(person, later);
    expect(await fateOf(person)).toMatchObject({ mails: [], waiting: 1 });
  });
});

describe("between queueing and sending the collected mail", () => {
  const mailLog = async (person: Account) =>
    (await fateOf(person, COLLECTED_MAIL_NOTIFICATION)).log;

  async function memberWithQueuedMail(): Promise<Account> {
    const person = await memberWithItem({ title: "On its way" });
    await startCollection(person);
    expect(await waiting(person)).toHaveLength(1);
    return person;
  }

  test("a hold meeting the queued mail ends it as held, and a release does not bring it back", async () => {
    const person = await memberWithQueuedMail();
    const { id } = await holdDelivery(stack, { heldTenantId: person.tenantId, channel: "email" });
    await runSendJobs(person.tenantId);
    expect(mailsTo(person)).toEqual([]);
    expect(await mailLog(person)).toEqual(["skipped:held"]);

    await releaseHold(stack, id, "send");
    await collect(person, later);
    expect(await fateOf(person)).toMatchObject({ mails: [], waiting: 0 });
    const [mail] = await attemptsOf(person, COLLECTED_MAIL_NOTIFICATION);
    expect(await attemptsOf(person)).toEqual([
      expect.objectContaining({ status: "skipped", collectedIntoAttemptId: mail?.id }),
    ]);
  });

  test("a mail that finally failed leaves the notices for the next collected mail", async () => {
    const person = await memberWithQueuedMail();
    await failSendJobs(person, takeSendJobs(), { finalAttempt: true });
    expect(await mailLog(person)).toEqual(["failed:send_failed"]);
    expect(await waiting(person)).toHaveLength(1);
    await collect(person, { at: NEXT_COLLECTION });
    expect(await fateOf(person)).toEqual(IN_ONE_MAIL);
    expect(mailsTo(person)[0]?.html).toContain("On its way");
  });

  test("a mail that bounced before the items were closed is not sent a second time", async () => {
    const person = await memberWithQueuedMail();
    const bounce = { status: "failed", error: "mailbox_full" };
    await changeAttempts(person, COLLECTED_MAIL_NOTIFICATION, bounce);
    await collect(person, { at: NEXT_COLLECTION });
    expect(await fateOf(person)).toMatchObject({ mails: [], waiting: 0 });
  });

  test("a mail whose job got lost is failed after a day and sent again", async () => {
    const person = await memberWithQueuedMail();
    await changeAttempts(person, COLLECTED_MAIL_NOTIFICATION, {
      createdAt: Temporal.Instant.from("2026-06-09T04:00:00Z"),
    });
    await collect(person, { at: NEXT_COLLECTION });
    expect(await fateOf(person)).toEqual(IN_ONE_MAIL);
    expect((await mailLog(person))[0]).toBe("failed:channel_error");
    expect(await mailLog(person)).toHaveLength(2);
  });

  test("a person who left meanwhile gets nothing", async () => {
    const person = await memberWithQueuedMail();
    await leaveTenant(stack, person);
    await runSendJobs(person.tenantId);
    expect(mailsTo(person)).toEqual([]);
    expect(await mailLog(person)).toEqual(["skipped:not_a_member"]);
  });
});
