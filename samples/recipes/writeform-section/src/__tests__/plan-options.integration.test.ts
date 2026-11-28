// optionsQuery rows with disabled, hint and aside: the query hands the form its choices,
// and the write handler refuses the disabled one the renderer only greys out.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import { setupTestStack, type TestStack } from "@cosmicdrift/kumiko-testing/stack";
import { noteDeskFeature } from "../feature";

let stack: TestStack;
const admin = TestUsers.admin;

beforeAll(async () => {
  stack = await setupTestStack({ features: [noteDeskFeature] });
});

afterAll(async () => {
  await stack.cleanup();
});

describe("plan options query", () => {
  test("answers every plan with its aside and marks the one that is not available", async () => {
    const result = await stack.http.queryOk<{
      rows: { value: string; aside: string; disabled?: boolean; hint?: string }[];
    }>("note-desk:query:note:plan-options", {}, admin);
    expect(result.rows.map((row) => [row.value, row.aside, row.disabled === true])).toEqual([
      ["free", "0 €/month", false],
      ["pro", "12 €/month", false],
      ["enterprise", "Price on request", true],
    ]);
    expect(result.rows.find((row) => row.value === "enterprise")?.hint).toBe(
      "Needs a signed contract first",
    );
  });

  test("the write accepts an available plan and refuses the disabled one", async () => {
    await stack.http.writeOk("note-desk:write:note:comment", { title: "Hi", plan: "pro" }, admin);
    const refused = await stack.http.writeErr(
      "note-desk:write:note:comment",
      { title: "Hi", plan: "enterprise" },
      admin,
    );
    expect(refused.code).toBe("unprocessable");
  });
});
