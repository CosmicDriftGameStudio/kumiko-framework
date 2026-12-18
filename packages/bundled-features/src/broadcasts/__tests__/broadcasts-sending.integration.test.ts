// The send job and the resume against the real delivery: nobody twice, one failing person blocks no one,
// a closed tenant does not hold the end back, and the page counts what the log says.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { selectMany, updateMany } from "@cosmicdrift/kumiko-framework/db";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import { createTestUser } from "@cosmicdrift/kumiko-framework/seeding";
import { updateRows } from "@cosmicdrift/kumiko-testing/helpers";
import { tenantTable } from "../../tenant/schema/tenant.ts";
import { seedTenantMembership } from "../../tenant/seeding.ts";
import { broadcastRecipientDeleteHook } from "../../user-data-rights-defaults/hooks/broadcast-recipient.userdata-hook.ts";
import {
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
  resetSendState,
  runSendJob,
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
  test("everyone gets one mail and one app entry, and the broadcast ends as done", async () => {
    const lea = await newMember(send, firstTenantId);
    const id = await approvedBroadcast(send, author, reviewer);
    await oneMinute(send);
    await oneMinute(send);
    expect(mailsTo(lea)).toBe(1);
    expect(await appEntriesOf(send, lea)).toHaveLength(1);
    expect((await detailOf(send, id, reviewer)).state).toBe(BroadcastState.done);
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

  test("deleting a person removes their rows from every broadcast", async () => {
    const gone = await newMember(send, firstTenantId);
    await approvedBroadcast(send, author, reviewer);
    await broadcastRecipientDeleteHook(
      {
        db: createTenantDb({ db: send.stack.db, tenantId: firstTenantId, mode: "tenant" }),
        registry: send.stack.registry,
        tenantId: firstTenantId,
        userId: gone,
      },
      "delete",
    );
    expect(
      await selectMany(send.stack.db, broadcastRecipientsTable, { userId: gone }),
    ).toHaveLength(0);
  });
});
