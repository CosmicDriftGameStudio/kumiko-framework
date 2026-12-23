import { describe, expect, setSystemTime, test } from "bun:test";
import { selectMany, updateMany } from "@cosmicdrift/kumiko-framework/db";
import { createJobRunner } from "@cosmicdrift/kumiko-framework/jobs";
import { testRunQueueNamePrefix } from "@cosmicdrift/kumiko-testing/stack";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { Queue } from "bullmq";
import type { Account } from "../../__tests__/account-stage.ts";
import { chooseMode } from "../../delivery/__tests__/delivery-stage.ts";
import { runAttemptLogRetention } from "../../delivery/attempt-log-retention.ts";
import { DeliveryJobs } from "../../delivery/constants.ts";
import { deliveryAttemptsTable, deliveryProofsTable } from "../../delivery/tables.ts";
import { chunksOf } from "../chunks.ts";
import {
  BROADCAST_HAND_OVER_JOB,
  BroadcastHandlers,
  BroadcastNotifications,
  BroadcastState,
  RecipientState,
} from "../constants.ts";
import { broadcastRecipientsTable } from "../tables.ts";
import {
  BERGER,
  broadcastStage,
  NORTH,
  NOTHING,
  ONCE,
  ONLY_IN_APP,
  sums,
} from "./broadcasts-stage.ts";

const stage = broadcastStage();
const { stack, approved, detail, member, minutes, received, settings } = stage;

const DAY = 24 * 3_600_000;
const daysAhead = (days: number) => setSystemTime(new Date(Date.now() + days * DAY));

async function expectDoneWithOneEach(id: string, ...people: readonly Account[]): Promise<void> {
  expect(await received(...people)).toEqual(people.map(() => ONCE));
  expect((await detail(id)).state).toBe(BroadcastState.done);
}

/** Forgets what the job noted about the recipients, like a crash before the write. */
const loseNote = (note: Partial<{ state: string; mailOnly: boolean }>, broadcastId: string) =>
  updateMany(stack.db, broadcastRecipientsTable, note, { broadcastId });

describe("sending", () => {
  test("a minute without a due broadcast starts no run in any tenant", async () => {
    expect(await stage.platformRun()).toEqual([]);
    await member(BERGER);
    const id = await approved();
    expect(await stage.platformRun()).toEqual([BROADCAST_HAND_OVER_JOB]);
    await minutes(2);
    expect((await detail(id)).state).toBe(BroadcastState.done);
    expect(await stage.platformRun()).toEqual([]);
  });

  test("everyone gets one mail and one entry, also with a past date or two tenants", async () => {
    const people = [await member(BERGER), await member(NORTH), await member(BERGER, NORTH)];
    const id = await approved({ sendAt: new Date(Date.now() - 15 * DAY).toISOString() });
    await minutes(2);
    await expectDoneWithOneEach(id, ...people);
    expect((await detail(id)).sums).toEqual(sums({ sent: 3 }));
  });

  test("only the platform's minute run ends a broadcast, not a tenant's hand-over", async () => {
    await member(BERGER);
    const id = await approved();
    await stage.handOverIn(BERGER);
    await stage.sendQueuedMails();
    await stage.handOverIn(BERGER);
    expect((await detail(id)).state).toBe(BroadcastState.sending);
    await stage.platformRun();
    expect((await detail(id)).state).toBe(BroadcastState.done);
  });

  test("the results stay the same after the delivery log is pruned", async () => {
    await member(BERGER);
    await member(NORTH);
    const id = await approved();
    await minutes(2);
    const before = await detail(id);
    expect(before.sums).toEqual(sums({ sent: 2 }));

    await stage.settle();
    // Pruning refuses to run ahead of a consumer that has not read the events yet.
    await stack.eventDispatcher?.runOnce();
    const olderThan = Temporal.Now.instant().add({ hours: 1 });
    await runAttemptLogRetention(stack.db, { olderThan });
    expect(await selectMany(stack.db, deliveryAttemptsTable, {})).toEqual([]);
    expect(await detail(id)).toEqual(before);

    // A later run finds no mail any more and must not overwrite what is stored.
    await stage.settle();
    expect(await detail(id)).toEqual(before);
  });

  test("someone who switched mail off counts as only in the app", async () => {
    const quiet = await member(BERGER);
    const saved = await chooseMode(stack, quiet, BroadcastNotifications.message, "never");
    expect(saved.status).toBe(200);
    const id = await approved();
    await minutes(2);
    expect(await received(quiet)).toEqual([ONLY_IN_APP]);
    expect(await stage.mailLogOf(quiet)).toEqual(["skipped:preference_disabled"]);
    expect((await detail(id)).sums).toEqual(sums({ "only-app": 1 }));
  });

  test("one person who throws does not block the next ones", async () => {
    const [broken, fine] = [await member(BERGER), await member(BERGER)];
    stage.handOver.before = async (userId) => {
      if (userId === broken.id) throw new Error("provider down");
    };
    const id = await approved();
    await minutes(2);
    expect(await received(broken, fine)).toEqual([NOTHING, ONCE]);
    expect((await detail(id)).state).toBe(BroadcastState.sending);
  });

  test("a probe mail leaves no proof, a broadcast mail does", async () => {
    await member(BERGER);
    const proofs = async () => (await selectMany(stack.db, deliveryProofsTable, {})).length;
    await stage.act(BroadcastHandlers.probe, await stage.draft(), stage.crew.anna);
    await stage.sendQueuedMails();
    expect(stage.mailsTo(stage.crew.anna)).toHaveLength(1);
    expect(await proofs()).toBe(0);

    await approved();
    await minutes(1);
    expect(await proofs()).toBe(1);
  });

  test("id lists are read in blocks that lose and repeat nothing", () => {
    expect(chunksOf([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
    expect(chunksOf([], 2)).toEqual([]);
  });
});

describe("a crash sends nobody twice", () => {
  test("between handing over and saving the state", async () => {
    const lea = await member(BERGER);
    const id = await approved();
    await minutes(1);
    await loseNote({ state: RecipientState.waiting }, id);
    await minutes(2);
    await expectDoneWithOneEach(id, lea);
  });

  test("with a stop and resume after it", async () => {
    const lea = await member(BERGER);
    const id = await approved();
    await minutes(1);
    await loseNote({ state: RecipientState.waiting }, id);
    await stage.stop(id);
    await stage.resume(id);
    await minutes(2);
    await expectDoneWithOneEach(id, lea);
  });

  test("before a held-back mail was noted, and the mail is not lost", async () => {
    const lea = await member(BERGER);
    const id = await approved();
    settings.mailStopped = true;
    await minutes(1);
    await loseNote({ mailOnly: false }, id);
    settings.mailStopped = false;
    await minutes(4);
    await expectDoneWithOneEach(id, lea);
  });
});

describe("the end of a broadcast", () => {
  test("a closed tenant does not hold it back and counts as not reached", async () => {
    const [berger, north] = [await member(BERGER), await member(NORTH)];
    const id = await approved();
    await stage.closeTenant(NORTH);
    // The scheduler starts no job for a closed tenant.
    await minutes(2, [BERGER]);
    expect(await received(berger, north)).toEqual([ONCE, NOTHING]);
    expect(await detail(id)).toMatchObject({
      state: BroadcastState.done,
      sums: sums({ sent: 1, "not-reached": 1 }),
    });
  });

  test("it comes at once if all people sit in a closed tenant", async () => {
    const north = await member(NORTH);
    const id = await approved();
    await stage.closeTenant(NORTH);
    await stage.handOverAll([BERGER]);
    expect(await received(north)).toEqual([NOTHING]);
    expect((await detail(id)).state).toBe(BroadcastState.done);
  });

  test("someone still waiting after 14 days counts as not reached", async () => {
    await member(NORTH);
    const id = await approved();
    daysAhead(15);
    await stage.handOverAll([BERGER]);
    expect(await detail(id)).toMatchObject({
      state: BroadcastState.done,
      sums: sums({ "not-reached": 1 }),
    });
  });

  test("a resume after those 14 days starts them again", async () => {
    const north = await member(NORTH);
    const id = await approved();
    await stage.handOverAll([BERGER]);
    await stage.stop(id);
    daysAhead(15);
    await stage.resume(id);
    // The person in the other tenant still waits when the end is checked.
    await stage.handOverAll([BERGER]);
    expect((await detail(id)).state).toBe(BroadcastState.sending);
    await minutes(2);
    await expectDoneWithOneEach(id, north);
  });
});

describe("a provider outage", () => {
  /** A broadcast whose only mail failed. */
  async function failedBroadcast() {
    const lea = await member(BERGER);
    const id = await approved();
    await stage.handOverAll();
    stage.transport.failNext = { message: "provider down" };
    await expect(stage.sendQueuedMails()).rejects.toThrow("send_failed");
    expect(await stage.mailLogOf(lea)).toEqual(["failed:send_failed"]);
    return { lea, id };
  }

  test("a broadcast whose mails all failed is stopped and can be continued", async () => {
    const { lea, id } = await failedBroadcast();
    await stage.platformRun();
    const stopped = await detail(id);
    expect(stopped.state).toBe(BroadcastState.stopped);
    expect(stopped.stopReason).toContain("could not be sent");

    await stage.resume(id);
    await minutes(1);
    await stage.platformRun();
    await expectDoneWithOneEach(id, lea);
  });

  test("the failed mail is no bounce and goes out after a stop and resume", async () => {
    const { lea, id } = await failedBroadcast();
    await stage.stop(id);
    expect((await detail(id)).sums?.bounced).toBe(0);
    await stage.resume(id);
    await minutes(2);
    await expectDoneWithOneEach(id, lea);
    expect((await detail(id)).resumedText).toContain("Ben Betrieb");
  });
});

describe("a mail the delivery holds back", () => {
  const twoMembers = async () => [await member(BERGER), await member(BERGER)] as const;

  test("the hourly limit holds the rest back, logged once an hour, until it is free", async () => {
    const people = [...(await twoMembers()), await member(BERGER)];
    const id = await approved();
    stage.mailLimit.perHour = 1;
    await minutes(2);
    expect((await received(...people)).filter(({ mails }) => mails === 1)).toHaveLength(1);
    const log = (await Promise.all(people.map(stage.mailLogOf))).flat();
    expect(log.filter((entry) => entry.endsWith("rate_limited"))).toHaveLength(1);
    expect(await detail(id)).toMatchObject({
      state: BroadcastState.sending,
      sums: sums({ sent: 1, waiting: 2 }),
    });

    stage.mailLimit.perHour = 1_000_000;
    stage.mailLimit.window += 1;
    setSystemTime(new Date(Date.now() + 61 * 60_000));
    await minutes(1);
    expect(await received(...people)).toEqual([ONCE, ONCE, ONCE]);
    await minutes(1);
    await expectDoneWithOneEach(id, ...people);
  });

  test("a stopped mail channel gives the app entry at once and one mail later", async () => {
    const people = await twoMembers();
    const id = await approved();
    settings.mailStopped = true;
    await minutes(1);
    expect(await received(...people)).toEqual([ONLY_IN_APP, ONLY_IN_APP]);
    const logged = await Promise.all(people.map(stage.mailLogOf));

    await minutes(3);
    expect(await Promise.all(people.map(stage.mailLogOf))).toEqual(logged);
    expect(await received(...people)).toEqual([ONLY_IN_APP, ONLY_IN_APP]);
    expect(await detail(id)).toMatchObject({
      state: BroadcastState.sending,
      sums: sums({ waiting: 2 }),
    });

    settings.mailStopped = false;
    await minutes(3);
    await expectDoneWithOneEach(id, ...people);
  });

  test("a channel stopped after the hand-over, twice, keeps the broadcast open", async () => {
    const people = await twoMembers();
    const id = await approved();
    await stage.handOverAll();
    settings.mailStopped = true;
    await stage.sendQueuedMails();
    await minutes(2);
    expect(await received(...people)).toEqual([ONLY_IN_APP, ONLY_IN_APP]);
    expect((await detail(id)).state).toBe(BroadcastState.sending);

    // The second mail is dropped in the queue as well: its key is taken, a third needs a new one.
    settings.mailStopped = false;
    await stage.handOverAll();
    settings.mailStopped = true;
    await stage.sendQueuedMails();
    await minutes(1);
    expect(await received(...people)).toEqual([ONLY_IN_APP, ONLY_IN_APP]);
    settings.mailStopped = false;
    await minutes(5);
    await expectDoneWithOneEach(id, ...people);
  });
});

test("an urgent delivery runs before a hand-over that was queued first", async () => {
  const queueNamePrefix = testRunQueueNamePrefix("kumiko-test-broadcast-priority");
  const { redisUrl, redis } = stack.redis;
  const { host, port, db } = redis.options;
  // No consumer lane: the jobs stay in the queue, in the order a worker would take them.
  const runner = createJobRunner({
    registry: stack.registry,
    context: {},
    redisUrl,
    queueNamePrefix,
    getActiveTenantIds: async () => [BERGER],
  });
  const queue = new Queue(`${queueNamePrefix}-worker`, { connection: { host, port, db } });
  queue.on("error", () => {});
  try {
    await runner.dispatch(BROADCAST_HAND_OVER_JOB, {});
    const mail = { tenantId: BERGER, channelName: "email" };
    await runner.dispatch(DeliveryJobs.send, mail, { priority: 3 });
    expect((await queue.getPrioritized()).map((job) => job.name)).toEqual([
      expect.stringContaining(DeliveryJobs.send),
      expect.stringContaining(BROADCAST_HAND_OVER_JOB),
    ]);
  } finally {
    await queue.obliterate({ force: true });
    await queue.close();
    await runner.stop();
  }
});
