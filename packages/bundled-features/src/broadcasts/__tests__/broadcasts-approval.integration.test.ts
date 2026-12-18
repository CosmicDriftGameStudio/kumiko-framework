// The second-person rule and the frozen count: nobody can send alone, and a changed text or count needs a new look.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createTestUser } from "@cosmicdrift/kumiko-framework/seeding";
import type { TestStack } from "@cosmicdrift/kumiko-testing/stack";
import { BroadcastHandlers, BroadcastQueries, BroadcastState } from "../constants.ts";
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
let thirdOperator: Operator;
let fourthOperator: Operator;
let peopleInFirstTenant = 0;

type Detail = {
  id: string;
  version: number;
  state: string;
  countNow: number;
  canApprove: boolean;
  rejectionNote: string;
  rejectedText: string;
};

beforeAll(async () => {
  stack = await setupBroadcastStack();
  author = await seedOperator(stack, "Anna Betrieb");
  reviewer = await seedOperator(stack, "Ben Betrieb");
  thirdOperator = await seedOperator(stack, "Cora Betrieb");
  fourthOperator = await seedOperator(stack, "Dora Betrieb");
  for (const name of ["Lea", "Max", "Ida"]) {
    await seedPerson(stack, name, { tenantId: firstTenantId });
    peopleInFirstTenant += 1;
  }
});

afterAll(async () => {
  await stack.cleanup();
});

async function draftBy(as: Operator): Promise<string> {
  const { id } = await stack.http.writeOk<{ id: string }>(
    BroadcastHandlers.create,
    sampleContent,
    as,
  );
  return id;
}
const detail = (id: string, as: Operator) =>
  stack.http.queryOk<Detail>(BroadcastQueries.detail, { id }, as);

async function inReview(id: string, as: Operator): Promise<Detail> {
  const draft = await detail(id, as);
  await stack.http.writeOk(BroadcastHandlers.submit, { id, version: draft.version }, as);
  return detail(id, as);
}

describe("approval needs a second person", () => {
  test("the author cannot approve, and the detail says why instead of offering the button", async () => {
    const id = await draftBy(author);
    const review = await inReview(id, author);
    expect(review.state).toBe(BroadcastState.inReview);
    expect(review.canApprove).toBe(false);
    await stack.http.writeErr(
      BroadcastHandlers.approve,
      { id, version: review.version, expectedCount: review.countNow },
      author,
    );
  });

  test("a person who only changed the text cannot approve either", async () => {
    const id = await draftBy(author);
    const draft = await detail(id, author);
    await stack.http.writeOk(
      BroadcastHandlers.change,
      { id, version: draft.version, ...sampleContent, text: "Neuer Text" },
      reviewer,
    );
    // The author and the editor both count as writers, so a fourth person must exist to submit at all.
    const review = await inReview(id, thirdOperator);
    await stack.http.writeErr(
      BroadcastHandlers.approve,
      { id, version: review.version, expectedCount: review.countNow },
      reviewer,
    );
  });

  test("taking a submission back does not turn the last editor into someone who may approve", async () => {
    const id = await draftBy(author);
    const draft = await detail(id, author);
    await stack.http.writeOk(
      BroadcastHandlers.change,
      { id, version: draft.version, ...sampleContent, text: "Text von Ben" },
      reviewer,
    );
    const review = await inReview(id, author);
    await stack.http.writeOk(BroadcastHandlers.recall, { id, version: review.version }, author);
    const again = await inReview(id, author);

    expect((await detail(id, reviewer)).canApprove).toBe(false);
    const refused = await stack.http.writeErr(
      BroadcastHandlers.approve,
      { id, version: again.version, expectedCount: again.countNow },
      reviewer,
    );
    expect(JSON.stringify(refused)).toContain("broadcast_same_author");
    expect((await detail(id, fourthOperator)).canApprove).toBe(true);
    await stack.http.writeOk(
      BroadcastHandlers.approve,
      { id, version: again.version, expectedCount: again.countNow },
      fourthOperator,
    );
  });

  test("a person who submitted cannot approve", async () => {
    const id = await draftBy(author);
    const review = await inReview(id, reviewer);
    await stack.http.writeErr(
      BroadcastHandlers.approve,
      { id, version: review.version, expectedCount: review.countNow },
      reviewer,
    );
  });

  test("a third person approves, and the count is frozen", async () => {
    const id = await draftBy(author);
    const review = await inReview(id, author);
    await stack.http.writeOk(
      BroadcastHandlers.approve,
      { id, version: review.version, expectedCount: review.countNow },
      reviewer,
    );
    const approved = await detail(id, reviewer);
    expect(approved.state).toBe(BroadcastState.approved);
    expect(approved.countNow).toBeGreaterThanOrEqual(peopleInFirstTenant);
  });

  test("a rejection shows who said no, and a new submission clears it", async () => {
    const id = await draftBy(author);
    const review = await inReview(id, author);
    await stack.http.writeOk(
      BroadcastHandlers.reject,
      { id, version: review.version, note: "Bitte kürzer fassen." },
      reviewer,
    );
    const rejected = await detail(id, author);
    expect(rejected.rejectionNote).toBe("Bitte kürzer fassen.");
    expect(rejected.rejectedText).toContain("Ben Betrieb");
    await stack.http.writeOk(BroadcastHandlers.submit, { id, version: rejected.version }, author);
    const again = await detail(id, author);
    expect(again.rejectionNote).toBe("");
    expect(again.rejectedText).toBe("");
  });

  test("a different count than the one shown is refused", async () => {
    const id = await draftBy(author);
    const review = await inReview(id, author);
    const result = await stack.http.writeErr(
      BroadcastHandlers.approve,
      { id, version: review.version, expectedCount: review.countNow - 1 },
      reviewer,
    );
    expect(JSON.stringify(result)).toContain("broadcast_count_changed");
  });

  test("a change after submitting takes the message back to a draft", async () => {
    const id = await draftBy(author);
    const review = await inReview(id, author);
    await stack.http.writeOk(
      BroadcastHandlers.change,
      { id, version: review.version, ...sampleContent, text: "Geändert" },
      author,
    );
    expect((await detail(id, author)).state).toBe(BroadcastState.draft);
  });
});

describe("only operators", () => {
  test("a team leader sees and may do nothing", async () => {
    const leader = createTestUser({ id: 8199, tenantId: firstTenantId, roles: ["TenantAdmin"] });
    await stack.http.writeErr(BroadcastHandlers.create, sampleContent, leader);
    await stack.http.queryErr(BroadcastQueries.list, {}, leader);
  });
});
