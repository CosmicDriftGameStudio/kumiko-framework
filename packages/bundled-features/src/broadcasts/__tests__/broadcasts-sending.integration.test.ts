// The send job and the resume against the real delivery: nobody twice, one failing person blocks no one,
// a closed tenant does not hold the end back, and the page counts what the log says.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { updateMany } from "@cosmicdrift/kumiko-framework/db";
import { createTestUser } from "@cosmicdrift/kumiko-framework/seeding";
import { updateRows } from "@cosmicdrift/kumiko-testing/helpers";
import { tenantTable } from "../../tenant/schema/tenant.ts";
import { seedTenantMembership } from "../../tenant/seeding.ts";
import {
  BROADCAST_HAND_OVER_JOB,
  BroadcastHandlers,
  BroadcastNotifications,
  BroadcastState,
  RecipientState,
} from "../constants.ts";
import { broadcastRecipientsTable } from "../tables.ts";
import {
  firstTenantId,
  type Operator,
  secondTenantId,
  seedOperator,
} from "./broadcasts-harness.ts";
import {
  appEntriesOf,
  approvedBroadcast,
  deliverQueuedMails,
  detailOf,
  failingPeople,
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
  setupSendStack,
  stopBroadcast,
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
});
