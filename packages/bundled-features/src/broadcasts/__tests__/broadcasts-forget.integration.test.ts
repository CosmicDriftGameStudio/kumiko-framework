// Forgetting a person must not change a proof: the sums read the same before and after, and the
// person's id is nowhere in the send list afterwards. The export names nothing but the person's own rows.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import {
  broadcastRecipientDeleteHook,
  broadcastRecipientExportHook,
} from "../../user-data-rights-defaults/hooks/broadcast-recipient.userdata-hook.ts";
import { BroadcastState } from "../constants.ts";
import { broadcastRecipientsTable } from "../tables.ts";
import { firstTenantId, type Operator, seedOperator } from "./broadcasts-harness.ts";
import {
  approvedBroadcast,
  detailOf,
  newMember,
  oneMinute,
  resetSendState,
  type SendStack,
  setupSendStack,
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

const hookCtx = (userId: string) => ({
  db: createTenantDb({ db: send.stack.db, tenantId: firstTenantId, mode: "tenant" }),
  registry: send.stack.registry,
  tenantId: firstTenantId,
  userId,
});

describe("forgetting a person", () => {
  test("the numbers of a finished message stay, and the id is gone from the list", async () => {
    const gone = await newMember(send, firstTenantId);
    await newMember(send, firstTenantId);
    const id = await approvedBroadcast(send, author, reviewer);
    await oneMinute(send);
    await oneMinute(send);
    const before = await detailOf(send, id, reviewer);
    expect(before.state).toBe(BroadcastState.done);

    const exported = await broadcastRecipientExportHook(hookCtx(gone));
    expect(exported?.rows).toHaveLength(1);
    const row = exported?.rows[0] as Record<string, unknown>;
    expect(Object.keys(row).sort()).toEqual(["broadcastId", "createdAt", "state"]);
    expect(row["broadcastId"]).toBe(id);

    await broadcastRecipientDeleteHook(hookCtx(gone), "delete");

    const after = await detailOf(send, id, reviewer);
    expect(after.sums).toEqual(before.sums);
    expect(after.resultText).toBe(before.resultText);
    expect(after.state).toBe(BroadcastState.done);
    expect(
      await selectMany(send.stack.db, broadcastRecipientsTable, { userId: gone }),
    ).toHaveLength(0);
    expect(await broadcastRecipientExportHook(hookCtx(gone))).toBeNull();
  });
});
