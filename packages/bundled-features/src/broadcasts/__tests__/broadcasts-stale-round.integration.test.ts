// A job that started before a stop and resume must not mark anyone handed over afterwards.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { BroadcastHandlers, RecipientState } from "../constants.ts";
import { broadcastRecipientsTable } from "../tables.ts";
import { firstTenantId, type Operator, seedOperator } from "./broadcasts-harness.ts";
import {
  approvedBroadcast,
  beforeNotify,
  detailOf,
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

describe("a job of the round before a resume", () => {
  test("leaves the person waiting, and the resume then sends exactly one mail", async () => {
    const lea = await newMember(send, firstTenantId);
    const id = await approvedBroadcast(send, author, reviewer);
    beforeNotify.hook = async () => {
      beforeNotify.hook = undefined;
      await stopBroadcast(send, id, reviewer);
      const stopped = await detailOf(send, id, reviewer);
      await send.stack.http.writeOk(
        BroadcastHandlers.resume,
        { id, version: stopped.version },
        reviewer,
      );
    };
    await runSendJob(send, firstTenantId);

    const people = await selectMany<{ readonly userId: string; readonly state: string }>(
      send.stack.db,
      broadcastRecipientsTable,
      { broadcastId: id },
      { fields: ["userId", "state"] },
    );
    expect(people.find((p) => p.userId === lea)?.state).toBe(RecipientState.waiting);

    await oneMinute(send);
    await oneMinute(send);
    expect(mailsTo(lea)).toBe(1);
  });
});
