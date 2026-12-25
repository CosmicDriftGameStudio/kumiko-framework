import { describe, expect, test } from "bun:test";
import { promptRevisionAggregateId } from "../feature.ts";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe("promptRevisionAggregateId", () => {
  test("is a valid v5 UUID", () => {
    expect(promptRevisionAggregateId("t1", "greeting", 1)).toMatch(UUID_RE);
  });

  test("is deterministic for the same (tenant, promptKey, revision)", () => {
    const a = promptRevisionAggregateId("t1", "greeting", 2);
    const b = promptRevisionAggregateId("t1", "greeting", 2);
    expect(a).toBe(b);
  });

  test("differs across tenant, promptKey and revision", () => {
    const base = promptRevisionAggregateId("t1", "greeting", 1);
    expect(promptRevisionAggregateId("t2", "greeting", 1)).not.toBe(base);
    expect(promptRevisionAggregateId("t1", "farewell", 1)).not.toBe(base);
    expect(promptRevisionAggregateId("t1", "greeting", 2)).not.toBe(base);
  });

  test("uses a separator → boundary-shifted args do not collide", () => {
    // A naive concat without a delimiter would make "t1farewell"+"" === "t1"+"farewell"
    // → a 409-stream collision that the "differs across" test cannot catch.
    expect(promptRevisionAggregateId("t1farewell", "", 1)).not.toBe(
      promptRevisionAggregateId("t1", "farewell", 1),
    );
  });
});
