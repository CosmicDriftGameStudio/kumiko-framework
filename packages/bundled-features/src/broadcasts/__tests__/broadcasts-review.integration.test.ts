// Operator notifications across tenants, provider outages, the platform's end check, paging and who acted.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  access,
  SYSTEM_TENANT_ID,
  type TenantId,
  tenantChannel,
} from "@cosmicdrift/kumiko-framework/engine";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { createJobRunner } from "@cosmicdrift/kumiko-framework/jobs";
import { createTestUser } from "@cosmicdrift/kumiko-framework/seeding";
import { testRunQueueNamePrefix } from "@cosmicdrift/kumiko-testing/stack";
import { IN_APP_NOTIFICATION_DELIVERED_EVENT } from "@cosmicdrift/kumiko-types/in-app-notification-types";
import { Queue } from "bullmq";
import { DeliveryJobs } from "../../delivery/constants.ts";
import { deliveryProofsTable } from "../../delivery/tables.ts";
import { seedTenantMembership } from "../../tenant/seeding.ts";
import { chunksOf } from "../chunks.ts";
import {
  BROADCAST_HAND_OVER_JOB,
  BroadcastHandlers,
  BroadcastQueries,
  BroadcastScope,
  BroadcastState,
} from "../constants.ts";
import {
  firstTenantId,
  type Operator,
  sampleContent,
  secondTenantId,
  seedOperator,
} from "./broadcasts-harness.ts";
import {
  appEntriesOf,
  approvedBroadcast,
  deliverQueuedMails,
  detailOf,
  jobClock,
  mailAttemptsOf,
  mailProvider,
  mailsTo,
  newMember,
  resetSendState,
  runHandOver,
  runSendJob,
  runStartJob,
  type SendStack,
  seedExtraTenant,
  sendLimits,
  setupSendStack,
  stopBroadcast,
  stoppedChannels,
  tenantMinute,
} from "./broadcasts-send-harness.ts";

let send: SendStack;
let author: Operator;
let reviewer: Operator;

beforeAll(async () => {
  send = await setupSendStack();
  author = await seedOperator(send.stack, "Anna Betrieb");
  reviewer = await seedOperator(send.stack, "Ben Betrieb");
});

afterAll(async () => {
  await send.stack.cleanup();
});

beforeEach(resetSendState);

const chosenFor = (tenantId: string) => ({
  ...sampleContent,
  scope: BroadcastScope.chosen,
  chosenTenantIds: [tenantId],
});

const draft = async (content: Record<string, unknown> = sampleContent): Promise<string> =>
  (await send.stack.http.writeOk<{ id: string }>(BroadcastHandlers.create, content, author)).id;

const resume = async (id: string) => {
  const { version } = await detailOf(send, id, reviewer);
  await send.stack.http.writeOk(BroadcastHandlers.resume, { id, version }, reviewer);
};

describe("probe mail", () => {
  test("the probe mail leaves no proof, the broadcast mail does", async () => {
    const tenant = await seedExtraTenant(send);
    await newMember(send, tenant);
    const proofs = async () => (await selectMany(send.stack.db, deliveryProofsTable, {})).length;

    const before = await proofs();
    const probed = await draft(chosenFor(tenant));
    await send.stack.http.writeOk(BroadcastHandlers.probe, { id: probed }, author);
    await deliverQueuedMails(send);
    expect(await proofs()).toBe(before);

    await approvedBroadcast(send, author, reviewer, chosenFor(tenant));
    await tenantMinute(send, tenant);
    expect(await proofs()).toBe(before + 1);
  });
});

describe("sending", () => {
  test("a broadcast whose mails all failed is stopped instead of done and can be continued", async () => {
    const tenant = await seedExtraTenant(send);
    const person = await newMember(send, tenant);
    const id = await approvedBroadcast(send, author, reviewer, chosenFor(tenant));
    await runSendJob(send, tenant);
    mailProvider.down = true;
    await deliverQueuedMails(send);
    await runStartJob(send);
    mailProvider.down = false;
    const stopped = await detailOf(send, id, reviewer);
    expect(stopped["state"]).toBe(BroadcastState.stopped);
    expect(stopped["stopReason"]).toContain("could not be sent");

    await send.stack.http.writeOk(
      BroadcastHandlers.resume,
      { id, version: stopped["version"] },
      reviewer,
    );
    await runSendJob(send, tenant);
    await deliverQueuedMails(send);
    await runStartJob(send);
    expect(mailsTo(person)).toBe(1);
    expect((await detailOf(send, id, reviewer))["state"]).toBe(BroadcastState.done);
  });

  test("id lists are read in blocks that lose and repeat nothing", () => {
    expect(chunksOf([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
    expect(chunksOf([], 2)).toEqual([]);
  });

  test("a mail that failed during a provider outage goes out after stop and resume", async () => {
    const tenant = await seedExtraTenant(send);
    const person = await newMember(send, tenant);
    const id = await approvedBroadcast(send, author, reviewer, chosenFor(tenant));
    await runSendJob(send, tenant);
    mailProvider.down = true;
    await deliverQueuedMails(send);
    await stopBroadcast(send, id, reviewer);
    mailProvider.down = false;
    expect((await detailOf(send, id, reviewer)).sums?.["bounced"] ?? 0).toBe(0);

    await resume(id);
    await tenantMinute(send, tenant);
    await tenantMinute(send, tenant);

    expect(mailsTo(person)).toBe(1);
    expect((await detailOf(send, id, reviewer)).resumedText).toContain("Ben Betrieb");
  });

  test("only the platform's minute run ends a broadcast, not a tenant's hand-over", async () => {
    const tenant = await seedExtraTenant(send);
    await newMember(send, tenant);
    const id = await approvedBroadcast(send, author, reviewer, chosenFor(tenant));
    await runHandOver(send, tenant);
    await deliverQueuedMails(send);
    await runHandOver(send, tenant);
    expect((await detailOf(send, id, reviewer)).state).toBe(BroadcastState.sending);

    await runStartJob(send);
    expect((await detailOf(send, id, reviewer)).state).toBe(BroadcastState.done);
  });

  test("a stopped mail channel writes nothing more to the log each minute", async () => {
    const tenant = await seedExtraTenant(send);
    const person = await newMember(send, tenant);
    await approvedBroadcast(send, author, reviewer, chosenFor(tenant));
    stoppedChannels.add("email");
    await tenantMinute(send, tenant);
    await tenantMinute(send, tenant);
    const logged = (await mailAttemptsOf(send, person)).length;

    await tenantMinute(send, tenant);
    await tenantMinute(send, tenant);
    expect(await mailAttemptsOf(send, person)).toHaveLength(logged);
  });

  test("a stopped mail channel still gives everyone the app entry at once, and one mail later", async () => {
    const tenant = await seedExtraTenant(send);
    const people = [
      await newMember(send, tenant),
      await newMember(send, tenant),
      await newMember(send, tenant),
    ];
    await approvedBroadcast(send, author, reviewer, chosenFor(tenant));
    const attempts = async () =>
      (await Promise.all(people.map((person) => mailAttemptsOf(send, person)))).flat().length;
    stoppedChannels.add("email");

    await tenantMinute(send, tenant);
    for (const person of people) expect(await appEntriesOf(send, person)).toHaveLength(1);
    const logged = await attempts();

    await tenantMinute(send, tenant);
    await tenantMinute(send, tenant);
    expect(await attempts()).toBe(logged);

    stoppedChannels.clear();
    for (let minute = 0; minute < 3; minute += 1) await tenantMinute(send, tenant);
    for (const person of people) {
      expect(mailsTo(person)).toBe(1);
      expect(await appEntriesOf(send, person)).toHaveLength(1);
    }
  });
});

describe("the delivery's hourly limit", () => {
  test("logs one held mail per hour, and the run after the window hands over", async () => {
    const tenant = await seedExtraTenant(send);
    const people = [await newMember(send, tenant), await newMember(send, tenant)];
    await approvedBroadcast(send, author, reviewer, chosenFor(tenant));
    const skipped = async () =>
      (await Promise.all(people.map((person) => mailAttemptsOf(send, person))))
        .flat()
        .filter((attempt) => attempt.error === "rate_limited").length;
    sendLimits.maxPerHour = 1;

    await tenantMinute(send, tenant);
    await tenantMinute(send, tenant);
    expect(await skipped()).toBe(1);

    jobClock.aheadMinutes = 61;
    sendLimits.window += 1;
    await tenantMinute(send, tenant);
    expect(people.map(mailsTo)).toEqual([1, 1]);
  });
});

describe("job order", () => {
  test("an urgent delivery runs before a hand-over that was queued first", async () => {
    const queueNamePrefix = testRunQueueNamePrefix("kumiko-test-broadcast-priority");
    const { redisUrl } = send.stack.redis;
    const { host, port, db } = send.stack.redis.redis.options;
    // No consumer lane: the jobs stay in the queue, in the order a worker would take them.
    const runner = createJobRunner({
      registry: send.stack.registry,
      context: {},
      redisUrl,
      queueNamePrefix,
      getActiveTenantIds: async () => [firstTenantId],
    });
    const queue = new Queue(`${queueNamePrefix}-worker`, { connection: { host, port, db } });
    queue.on("error", () => {});

    try {
      await runner.dispatch(BROADCAST_HAND_OVER_JOB, {});
      await runner.dispatch(
        DeliveryJobs.send,
        { tenantId: firstTenantId, channelName: "email" },
        { priority: 3 },
      );
      const inOrder = (await queue.getPrioritized()).map((job) => job.name);
      expect(inOrder).toHaveLength(2);
      expect(inOrder[0]).toContain(DeliveryJobs.send);
      expect(inOrder[1]).toContain(BROADCAST_HAND_OVER_JOB);
    } finally {
      await queue.obliterate({ force: true });
      await queue.close();
      await runner.stop();
    }
  });
});

describe("paging and who acted", () => {
  test("recipients and list are read page by page with the full total", async () => {
    const tenant = await seedExtraTenant(send);
    for (let n = 0; n < 3; n += 1) await newMember(send, tenant);
    const id = await draft(chosenFor(tenant));
    await draft(chosenFor(tenant));
    type Page = { total: number; rows: { id: string }[] };
    const page = (query: string, payload: Record<string, unknown>) =>
      send.stack.http.queryOk<Page>(query, payload, author);
    const expectTwoPages = async () => {
      const first = await page(BroadcastQueries.recipients, { id, limit: 2 });
      const rest = await page(BroadcastQueries.recipients, { id, limit: 2, offset: 2 });
      expect([first.total, first.rows.length, rest.rows.length]).toEqual([3, 2, 1]);
      expect(new Set([...first.rows, ...rest.rows].map((row) => row.id)).size).toBe(3);
    };

    await expectTwoPages();
    const { version } = await detailOf(send, id, author);
    await send.stack.http.writeOk(BroadcastHandlers.submit, { id, version }, author);
    const review = await send.stack.http.queryOk<{ version: number; countNow: number }>(
      BroadcastQueries.detail,
      { id },
      reviewer,
    );
    await send.stack.http.writeOk(
      BroadcastHandlers.approve,
      { id, version: review.version, expectedCount: review.countNow },
      reviewer,
    );
    await expectTwoPages();

    const newest = await page(BroadcastQueries.list, { limit: 1 });
    const next = await page(BroadcastQueries.list, { limit: 1, offset: 1 });
    expect(newest.total).toBeGreaterThanOrEqual(2);
    expect(next.rows[0]?.id).not.toBe(newest.rows[0]?.id);
  });

  test("removing a draft records the person, not the system user", async () => {
    const id = await draft();
    await send.stack.http.writeOk(BroadcastHandlers.remove, { id }, author);
    const events = await selectMany<{ createdBy: string }>(send.stack.db, eventsTable, {
      aggregateId: id,
    });
    expect(events.map((event) => event.createdBy)).toEqual([author.id, author.id]);
  });
});

describe("operator notices in the home tenant", () => {
  let plain: SendStack;
  let writer: Operator;
  let ben: Operator;
  let cora: Operator;
  let dora: Operator;
  let emil: Operator;

  beforeAll(async () => {
    plain = await setupSendStack();
    writer = await seedOperator(plain.stack, "Anna Betrieb");
    ben = await seedOperator(plain.stack, "Ben Betrieb");
    cora = await seedOperator(plain.stack, "Cora Betrieb");
    dora = await seedOperator(plain.stack, "Dora Betrieb");
    emil = await seedOperator(plain.stack, "Emil Betrieb");
    // Dora has two memberships, the older one in the first tenant; Emil has none.
    for (const [operator, tenantId] of [
      [writer, firstTenantId],
      [ben, firstTenantId],
      [cora, secondTenantId],
      [dora, firstTenantId],
      [dora, secondTenantId],
    ] as const) {
      await seedTenantMembership(plain.stack.db, {
        userId: operator.id,
        tenantId,
        roles: ["TenantMember"],
      });
    }
  });

  afterAll(async () => {
    await plain.stack.cleanup();
  });

  const signedIn = (operator: Operator, tenantId: TenantId) =>
    createTestUser({ id: operator.id, tenantId, roles: [...access.systemAdmin] });
  const inboxOf = async (operator: Operator, tenantId: TenantId) =>
    (
      await plain.stack.http.queryOk<{ rows: { id: number }[] }>(
        "channel-in-app:query:inbox",
        {},
        signedIn(operator, tenantId),
      )
    ).rows;
  const unreadOf = async (operator: Operator, tenantId: TenantId) =>
    (
      await plain.stack.http.queryOk<{ count: number }>(
        "channel-in-app:query:unread-count",
        {},
        signedIn(operator, tenantId),
      )
    ).count;
  const listen = (tenantId: TenantId) => {
    const frames: unknown[] = [];
    plain.stack.sseBroker.addClient(
      tenantChannel(tenantId),
      (event) => {
        if (event.type === IN_APP_NOTIFICATION_DELIVERED_EVENT) {
          frames.push(event.data);
        }
      },
      () => {},
    );
    return frames;
  };
  const submitted = async () => {
    const { id } = await plain.stack.http.writeOk<{ id: string }>(
      BroadcastHandlers.create,
      sampleContent,
      writer,
    );
    const { version } = await detailOf(plain, id, writer);
    await plain.stack.http.writeOk(BroadcastHandlers.submit, { id, version }, writer);
    return id;
  };

  test("an approval request shows live in each operator's home inbox, once", async () => {
    const first = listen(firstTenantId);
    const second = listen(secondTenantId);
    await submitted();

    expect(await unreadOf(ben, firstTenantId)).toBe(1);
    expect(await unreadOf(cora, secondTenantId)).toBe(1);
    expect(await unreadOf(dora, firstTenantId)).toBe(1);
    expect(await unreadOf(dora, secondTenantId)).toBe(0);
    expect(await unreadOf(emil, SYSTEM_TENANT_ID)).toBe(1);
    expect(await appEntriesOf(plain, dora.id)).toHaveLength(1);
    expect(first).toContainEqual(expect.objectContaining({ userId: ben.id }));
    expect(second).toContainEqual(expect.objectContaining({ userId: cora.id }));

    const [entry] = await inboxOf(ben, firstTenantId);
    const refused = await plain.stack.http.writeErr(
      "channel-in-app:write:mark-read",
      { id: entry?.id },
      signedIn(cora, secondTenantId),
    );
    expect(refused.httpStatus).toBe(404);
    await plain.stack.http.writeOk(
      "channel-in-app:write:mark-read",
      { id: entry?.id },
      signedIn(ben, firstTenantId),
    );
    expect(await unreadOf(ben, firstTenantId)).toBe(0);
    expect(await unreadOf(cora, secondTenantId)).toBe(1);
  });

  test("a rejection reaches the author in their home inbox", async () => {
    const id = await submitted();
    const { version } = await detailOf(plain, id, ben);
    await plain.stack.http.writeOk(
      BroadcastHandlers.reject,
      { id, version, note: "Bitte kürzer fassen." },
      ben,
    );
    expect(await unreadOf(writer, firstTenantId)).toBe(1);
  });
});
