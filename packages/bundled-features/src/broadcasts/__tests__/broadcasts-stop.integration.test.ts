// One press on stop catches what is already queued, in every tenant, and the prefix `broadcast:` belongs to this feature.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { SYSTEM_TENANT_ID } from "@cosmicdrift/kumiko-framework/engine";
import type { TestStack } from "@cosmicdrift/kumiko-testing/stack";
import { deliveryWithdrawalsTable } from "../../delivery/tables.ts";
import {
  BroadcastHandlers,
  BroadcastQueries,
  BroadcastState,
  broadcastSubjectKey,
} from "../constants.ts";
import {
  firstTenantId,
  type Operator,
  sampleContent,
  seedOperator,
  seedPerson,
  setupBroadcastStack,
} from "./broadcasts-harness.ts";

let stack: TestStack;
let author: Operator;
let reviewer: Operator;

type Detail = { id: string; version: number; state: string; countNow: number };

beforeAll(async () => {
  stack = await setupBroadcastStack();
  author = await seedOperator(stack, "Anna Betrieb");
  reviewer = await seedOperator(stack, "Ben Betrieb");
  await seedPerson(stack, "Lea", { tenantId: firstTenantId });
});

afterAll(async () => {
  await stack.cleanup();
});

const detail = (id: string) =>
  stack.http.queryOk<Detail>(BroadcastQueries.detail, { id }, reviewer);

describe("stopping", () => {
  test("stop writes one withdrawal on the platform tenant and the message is stopped", async () => {
    const { id } = await stack.http.writeOk<{ id: string }>(
      BroadcastHandlers.create,
      sampleContent,
      author,
    );
    const draft = await detail(id);
    await stack.http.writeOk(BroadcastHandlers.submit, { id, version: draft.version }, author);
    const review = await detail(id);
    await stack.http.writeOk(
      BroadcastHandlers.approve,
      { id, version: review.version, expectedCount: review.countNow },
      reviewer,
    );
    await stack.http.writeOk(BroadcastHandlers.stop, { id, reason: "Falscher Termin" }, reviewer);
    expect((await detail(id)).state).toBe(BroadcastState.stopped);

    const withdrawals = await selectMany(stack.db, deliveryWithdrawalsTable, {
      subjectKey: broadcastSubjectKey(id, 1),
    });
    expect(withdrawals).toHaveLength(1);
    expect(withdrawals[0]?.["tenantId"]).toBe(SYSTEM_TENANT_ID);
  });

  test("another caller cannot withdraw or hold a subject key with the prefix broadcast:", async () => {
    await stack.http.writeErr(
      "delivery:write:withdraw",
      { subjectKey: "broadcast:someone-elses" },
      reviewer,
    );
  });
});
