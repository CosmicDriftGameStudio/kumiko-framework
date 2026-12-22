// Stop against real sending: whatever is queued, handed over or collected stays unsent, in every tenant.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { deleteRows, updateRows } from "@cosmicdrift/kumiko-testing/helpers";
import { wasWithdrawn } from "../../delivery/delivery-withdrawal.ts";
import { tenantTable } from "../../tenant/schema/tenant.ts";
import { BroadcastState, broadcastSubjectKey } from "../constants.ts";
import {
  firstTenantId,
  type Operator,
  secondTenantId,
  seedOperator,
} from "./broadcasts-harness.ts";
import {
  approvedBroadcast,
  beforeNotify,
  deliverQueuedMails,
  detailOf,
  mailAttemptsOf,
  mailsTo,
  newMember,
  resetSendState,
  runSendJob,
  type SendStack,
  seedExtraTenant,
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

describe("stop catches what is queued", () => {
  test("mails already queued in another tenant are not sent after the stop", async () => {
    const north = await newMember(send, secondTenantId);
    const id = await approvedBroadcast(send, author, reviewer);
    await runSendJob(send, secondTenantId);
    expect((await mailAttemptsOf(send, north)).map((a) => a.status)).toEqual(["queued"]);

    await stopBroadcast(send, id, reviewer);
    await deliverQueuedMails(send);

    expect(mailsTo(north)).toBe(0);
    const attempts = await mailAttemptsOf(send, north);
    expect(attempts.map((a) => `${a.status}:${a.error}`)).toContain("skipped:withdrawn");
    expect((await detailOf(send, id, reviewer)).state).toBe(BroadcastState.stopped);
  });

  test("a stop exactly between reading the state and handing over holds that person back", async () => {
    const lea = await newMember(send, firstTenantId);
    const id = await approvedBroadcast(send, author, reviewer);
    beforeNotify.hook = async () => {
      beforeNotify.hook = undefined;
      await stopBroadcast(send, id, reviewer);
    };
    await runSendJob(send, firstTenantId);
    await deliverQueuedMails(send);

    expect(mailsTo(lea)).toBe(0);
    expect((await detailOf(send, id, reviewer)).state).toBe(BroadcastState.stopped);
  });

  test("a stop after everyone is handed over but before anything was sent holds every mail back", async () => {
    const ida = await newMember(send, firstTenantId);
    const id = await approvedBroadcast(send, author, reviewer);
    await runSendJob(send, firstTenantId);
    await runSendJob(send, secondTenantId);
    expect((await mailAttemptsOf(send, ida)).map((a) => a.status)).toEqual(["queued"]);
    // Queued mails still wait, so the broadcast must not read as finished.
    expect((await detailOf(send, id, reviewer)).state).not.toBe(BroadcastState.done);

    await stopBroadcast(send, id, reviewer);
    await deliverQueuedMails(send);

    expect(mailsTo(ida)).toBe(0);
    expect((await detailOf(send, id, reviewer)).state).toBe(BroadcastState.stopped);
  });

  test("closing and then deleting a tenant leaves the sums of a stopped message as they were", async () => {
    const tenant = await seedExtraTenant(send);
    await newMember(send, tenant);
    const id = await approvedBroadcast(send, author, reviewer);
    await stopBroadcast(send, id, reviewer);
    const stopped = (await detailOf(send, id, reviewer)).sums;
    expect(stopped?.["stopped"]).toBeGreaterThanOrEqual(1);

    await updateRows(
      send.stack.db,
      tenantTable,
      { isEnabled: false },
      { id: tenant },
      { projectionOnly: "test closes the tenant after the stop" },
    );
    expect((await detailOf(send, id, reviewer)).sums).toEqual(stopped);

    await deleteRows(
      send.stack.db,
      tenantTable,
      { id: tenant },
      { projectionOnly: "test removes the closed tenant" },
    );
    expect((await detailOf(send, id, reviewer)).sums).toEqual(stopped);
  });

  // A broadcast message carries a proof entry, so the delivery never collects it; the collection job
  // asks the same question before it sends an item, so it is answered here directly.
  test("the check the collection job runs on every waiting item sees the stop", async () => {
    const id = await approvedBroadcast(send, author, reviewer);
    const key = broadcastSubjectKey(id, 1);
    const queuedAt = Date.now() - 60_000;
    expect(await wasWithdrawn(send.stack.db, firstTenantId, key, queuedAt)).toBe(false);

    await stopBroadcast(send, id, reviewer);

    expect(await wasWithdrawn(send.stack.db, firstTenantId, key, queuedAt)).toBe(true);
    expect(await wasWithdrawn(send.stack.db, secondTenantId, key, queuedAt)).toBe(true);
    expect(
      await wasWithdrawn(send.stack.db, firstTenantId, broadcastSubjectKey(id, 2), queuedAt),
    ).toBe(false);
  });
});
