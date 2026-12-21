// The send job and the resume against the real delivery: nobody twice, one failing person blocks no one,
// a closed tenant does not hold the end back, and the page counts what the log says.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { updateMany } from "@cosmicdrift/kumiko-framework/db";
import { createTestUser } from "@cosmicdrift/kumiko-framework/seeding";
import { updateRows } from "@cosmicdrift/kumiko-testing/helpers";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { tenantTable } from "../../tenant/schema/tenant.ts";
import { seedTenantMembership } from "../../tenant/seeding.ts";
import {
  BROADCAST_HAND_OVER_JOB,
  BroadcastHandlers,
  BroadcastNotifications,
  BroadcastScope,
  BroadcastState,
  RecipientState,
} from "../constants.ts";
import { broadcastRecipientsTable, broadcastsTable } from "../tables.ts";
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
  failingPeople,
  jobClock,
  mailAttemptsOf,
  mailsTo,
  newMember,
  oneMinute,
  pruneWholeLog,
  resetSendState,
  runSendJob,
  runSettleJob,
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

const moveApprovalBack = (id: string) =>
  updateRows(
    send.stack.db,
    broadcastsTable,
    { approvedAt: Temporal.Now.instant().subtract({ hours: 15 * 24 }) },
    { id },
    { projectionOnly: "test moves the approval beyond the lifetime of the message" },
  );

const resume = async (id: string) => {
  const stopped = await detailOf(send, id, reviewer);
  await send.stack.http.writeOk(
    BroadcastHandlers.resume,
    { id, version: stopped.version },
    reviewer,
  );
};

describe("sending and resuming", () => {
  test("a minute without a due broadcast starts no run in any tenant", async () => {
    expect(await runStartJob(send)).toEqual([]);

    await newMember(send, firstTenantId);
    const id = await approvedBroadcast(send, author, reviewer);
    expect((await runStartJob(send)).map((job) => job.name)).toEqual([BROADCAST_HAND_OVER_JOB]);

    await oneMinute(send);
    await oneMinute(send);
    expect((await detailOf(send, id, reviewer)).state).toBe(BroadcastState.done);
    expect(await runStartJob(send)).toEqual([]);
  });

  test("everyone gets one mail and one app entry, and the broadcast ends as done", async () => {
    const lea = await newMember(send, firstTenantId);
    const id = await approvedBroadcast(send, author, reviewer);
    await oneMinute(send);
    await oneMinute(send);
    expect(mailsTo(lea)).toBe(1);
    expect(await appEntriesOf(send, lea)).toHaveLength(1);
    expect((await detailOf(send, id, reviewer)).state).toBe(BroadcastState.done);
  });

  test("the results of every tenant stay the same after the delivery log is pruned", async () => {
    await newMember(send, firstTenantId);
    await newMember(send, secondTenantId);
    const id = await approvedBroadcast(send, author, reviewer);
    await oneMinute(send);
    await oneMinute(send);
    const before = await detailOf(send, id, reviewer);
    expect(before.sums?.["sent"]).toBeGreaterThanOrEqual(2);

    await runSettleJob(send);
    await pruneWholeLog(send);

    expect((await detailOf(send, id, reviewer)).sums).toEqual(before.sums);
    // A later run finds no mail any more and must not overwrite what is stored.
    await runSettleJob(send);
    expect((await detailOf(send, id, reviewer)).resultText).toBe(before.resultText);
  });

  test("after a stop, the resume sends each missing person one mail and no second app entry", async () => {
    const lea = await newMember(send, firstTenantId);
    const id = await approvedBroadcast(send, author, reviewer);
    await runSendJob(send, firstTenantId);
    await stopBroadcast(send, id, reviewer);
    await oneMinute(send);
    expect(mailsTo(lea)).toBe(0);

    await resume(id);
    await oneMinute(send);
    await oneMinute(send);

    expect(mailsTo(lea)).toBe(1);
    expect(await appEntriesOf(send, lea)).toHaveLength(1);
  });

  test("someone who switched mail off gets nothing by mail on the resume, and the page counts that as only in the app", async () => {
    const quiet = await newMember(send, firstTenantId);
    await send.stack.http.writeOk(
      "delivery:write:set-preference",
      { notificationType: BroadcastNotifications.message, channel: "email", mode: "never" },
      createTestUser({ id: quiet, tenantId: firstTenantId }),
    );
    const id = await approvedBroadcast(send, author, reviewer);
    await oneMinute(send);
    await oneMinute(send);
    expect(mailsTo(quiet)).toBe(0);
    expect((await mailAttemptsOf(send, quiet)).map((a) => a.error)).toContain(
      "preference_disabled",
    );
    expect((await detailOf(send, id, reviewer)).sums?.["only-app"]).toBeGreaterThanOrEqual(1);
  });

  test("a stopped mail counts as stopped, the sent ones as sent, and both match the log", async () => {
    const lea = await newMember(send, firstTenantId);
    const id = await approvedBroadcast(send, author, reviewer);
    await runSendJob(send, firstTenantId);
    await runSendJob(send, secondTenantId);
    await stopBroadcast(send, id, reviewer);
    await oneMinute(send);
    const detail = await detailOf(send, id, reviewer);
    expect(mailsTo(lea)).toBe(0);
    expect(detail.sums?.["stopped"]).toBeGreaterThanOrEqual(1);
    expect(detail.sums?.["sent"]).toBe(0);
    expect(detail.resultText).toMatch(/^0 sent, .*\d+ stopped$/);
    expect(detail.versionText).toBe("Approved text. It can no longer be changed.");
  });

  test("a person in two tenants gets one mail and one app entry", async () => {
    const both = await newMember(send, firstTenantId);
    await seedTenantMembership(send.stack.db, {
      userId: both,
      tenantId: secondTenantId,
      roles: ["TenantMember"],
    });
    const id = await approvedBroadcast(send, author, reviewer);
    await oneMinute(send);
    await oneMinute(send);
    expect(mailsTo(both)).toBe(1);
    expect(await appEntriesOf(send, both)).toHaveLength(1);
    expect((await detailOf(send, id, reviewer)).state).toBe(BroadcastState.done);
  });

  test("one person who throws does not block the next ones", async () => {
    const broken = await newMember(send, firstTenantId);
    const fine = await newMember(send, firstTenantId);
    failingPeople.add(broken);
    const id = await approvedBroadcast(send, author, reviewer);
    await oneMinute(send);
    await oneMinute(send);
    expect(mailsTo(broken)).toBe(0);
    expect(mailsTo(fine)).toBe(1);
    expect((await detailOf(send, id, reviewer)).state).not.toBe(BroadcastState.done);
    await stopBroadcast(send, id, reviewer);
  });

  test("a crash between handing over and saving the state sends nobody twice", async () => {
    const lea = await newMember(send, firstTenantId);
    const id = await approvedBroadcast(send, author, reviewer);
    await oneMinute(send);
    // The state write was lost: the person is waiting again although the hand-over happened.
    await updateMany(
      send.stack.db,
      broadcastRecipientsTable,
      { state: RecipientState.waiting },
      { userId: lea },
    );
    await oneMinute(send);
    await oneMinute(send);
    expect(mailsTo(lea)).toBe(1);
    expect(await appEntriesOf(send, lea)).toHaveLength(1);
    expect((await detailOf(send, id, reviewer)).state).toBe(BroadcastState.done);
  });

  test("a stop and resume after the crash still sends nobody twice", async () => {
    const mia = await newMember(send, firstTenantId);
    const id = await approvedBroadcast(send, author, reviewer);
    await oneMinute(send);
    // The hand-over happened but the state write was lost; then the operator stops and resumes.
    await updateMany(
      send.stack.db,
      broadcastRecipientsTable,
      { state: RecipientState.waiting },
      { userId: mia },
    );
    await stopBroadcast(send, id, reviewer);
    await resume(id);
    await oneMinute(send);
    await oneMinute(send);
    expect(mailsTo(mia)).toBe(1);
    expect(await appEntriesOf(send, mia)).toHaveLength(1);
    expect((await detailOf(send, id, reviewer)).state).toBe(BroadcastState.done);
  });

  test("a closed tenant does not hold the end back and counts as not reached", async () => {
    const north = await newMember(send, secondTenantId);
    const id = await approvedBroadcast(send, author, reviewer);
    await updateRows(
      send.stack.db,
      tenantTable,
      { isEnabled: false },
      { id: secondTenantId },
      { projectionOnly: "test closes the tenant after seeding" },
    );
    // The scheduler does not start the job of a closed tenant.
    await runSendJob(send, firstTenantId);
    await deliverQueuedMails(send);
    await runSendJob(send, firstTenantId);
    const detail = await detailOf(send, id, reviewer);
    expect(mailsTo(north)).toBe(0);
    expect(detail.state).toBe(BroadcastState.done);
    expect(detail.sums?.["not-reached"]).toBeGreaterThanOrEqual(1);
    await updateRows(
      send.stack.db,
      tenantTable,
      { isEnabled: true },
      { id: secondTenantId },
      { projectionOnly: "test reopens the tenant" },
    );
  });

  test("a resume after the 14 days of the first run starts the lifetime again", async () => {
    const north = await newMember(send, secondTenantId);
    const id = await approvedBroadcast(send, author, reviewer);
    await runSendJob(send, firstTenantId);
    await stopBroadcast(send, id, reviewer);
    await moveApprovalBack(id);
    await resume(id);

    // Only the first tenant's run came before the end check; the other tenant's person still waits.
    await runSendJob(send, firstTenantId);
    expect((await detailOf(send, id, reviewer)).state).toBe(BroadcastState.sending);
    await oneMinute(send);
    await oneMinute(send);
    expect(mailsTo(north)).toBe(1);
    expect((await detailOf(send, id, reviewer)).state).toBe(BroadcastState.done);
  });

  test("someone still waiting when the 14 days end counts as not reached", async () => {
    await newMember(send, secondTenantId);
    const id = await approvedBroadcast(send, author, reviewer);
    await moveApprovalBack(id);
    await runSendJob(send, firstTenantId);

    const detail = await detailOf(send, id, reviewer);
    expect(detail.state).toBe(BroadcastState.done);
    expect(detail.sums?.["waiting"]).toBe(0);
    expect(detail.sums?.["not-reached"]).toBeGreaterThanOrEqual(1);
  });
});

// These two send to a tenant of their own and come last: a broadcast to all tenants in a later test
// would wait for people that no minute run of this file hands over.
describe("a mail the delivery holds back for the whole tenant", () => {
  const chosenFor = (tenantId: string) => ({
    ...sampleContent,
    scope: BroadcastScope.chosen,
    chosenTenantIds: [tenantId],
  });

  test("a limit below the audience holds the rest back, and once it is free everyone has one mail and one app entry", async () => {
    const tenant = await seedExtraTenant(send);
    const people = [
      await newMember(send, tenant),
      await newMember(send, tenant),
      await newMember(send, tenant),
    ];
    const id = await approvedBroadcast(send, author, reviewer, chosenFor(tenant));
    sendLimits.maxPerHour = 1;

    await tenantMinute(send, tenant);
    await tenantMinute(send, tenant);
    const early = await detailOf(send, id, reviewer);
    expect(people.filter((person) => mailsTo(person) === 1)).toHaveLength(1);
    expect(early.state).toBe(BroadcastState.sending);
    expect(early.sums?.["only-app"]).toBe(0);
    expect(early.sums?.["waiting"]).toBe(2);

    sendLimits.maxPerHour = 1_000_000;
    jobClock.aheadMinutes = 61;
    await tenantMinute(send, tenant);
    await tenantMinute(send, tenant);
    for (const person of people) {
      expect(mailsTo(person)).toBe(1);
      expect(await appEntriesOf(send, person)).toHaveLength(1);
    }
    expect((await detailOf(send, id, reviewer)).state).toBe(BroadcastState.done);
  });

  test("a stopped mail channel leaves everyone with their mail still to come, and nobody gets a second app entry", async () => {
    const tenant = await seedExtraTenant(send);
    const people = [await newMember(send, tenant), await newMember(send, tenant)];
    const id = await approvedBroadcast(send, author, reviewer, chosenFor(tenant));
    stoppedChannels.add("email");

    await tenantMinute(send, tenant);
    await tenantMinute(send, tenant);
    const early = await detailOf(send, id, reviewer);
    expect(people.map((person) => mailsTo(person))).toEqual([0, 0]);
    expect(early.state).toBe(BroadcastState.sending);
    expect(early.sums?.["only-app"]).toBe(0);

    stoppedChannels.clear();
    await tenantMinute(send, tenant);
    await tenantMinute(send, tenant);
    await tenantMinute(send, tenant);
    for (const person of people) {
      expect(mailsTo(person)).toBe(1);
      expect(await appEntriesOf(send, person)).toHaveLength(1);
    }
    expect((await detailOf(send, id, reviewer)).state).toBe(BroadcastState.done);
  });

  test("a channel stopped after the hand-over keeps the broadcast open, and once it runs again everyone gets one mail", async () => {
    const tenant = await seedExtraTenant(send);
    const people = [await newMember(send, tenant), await newMember(send, tenant)];
    const id = await approvedBroadcast(send, author, reviewer, chosenFor(tenant));
    await runSendJob(send, tenant);
    stoppedChannels.add("email");
    await deliverQueuedMails(send);
    await tenantMinute(send, tenant);
    await tenantMinute(send, tenant);
    expect(people.map((person) => mailsTo(person))).toEqual([0, 0]);
    expect((await detailOf(send, id, reviewer)).state).toBe(BroadcastState.sending);

    // The second mail is dropped in the queue as well: its key is taken, a third one needs a new key.
    stoppedChannels.clear();
    await runSendJob(send, tenant);
    stoppedChannels.add("email");
    await deliverQueuedMails(send);
    await tenantMinute(send, tenant);
    stoppedChannels.clear();
    for (let minute = 0; minute < 5; minute += 1) await tenantMinute(send, tenant);

    for (const person of people) {
      expect(mailsTo(person)).toBe(1);
      expect(await appEntriesOf(send, person)).toHaveLength(1);
    }
    expect((await detailOf(send, id, reviewer)).state).toBe(BroadcastState.done);
  });

  test("a crash before the held-back mail was noted does not lose it", async () => {
    const tenant = await seedExtraTenant(send);
    const person = await newMember(send, tenant);
    const id = await approvedBroadcast(send, author, reviewer, chosenFor(tenant));
    stoppedChannels.add("email");
    await tenantMinute(send, tenant);
    // The state a crash between the hand-over and its note leaves behind.
    await updateMany(
      send.stack.db,
      broadcastRecipientsTable,
      { mailOnly: false },
      { broadcastId: id },
    );
    stoppedChannels.clear();
    for (let minute = 0; minute < 4; minute += 1) await tenantMinute(send, tenant);

    expect(mailsTo(person)).toBe(1);
    expect(await appEntriesOf(send, person)).toHaveLength(1);
    expect((await detailOf(send, id, reviewer)).state).toBe(BroadcastState.done);
  });
});
