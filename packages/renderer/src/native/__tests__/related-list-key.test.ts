import { describe, expect, test } from "bun:test";
import { relatedListKeyOf } from "../projection-detail-model.tsx";

describe("relatedListKeyOf", () => {
  test("an authored id is the key", () => {
    expect(relatedListKeyOf({ id: "payments", title: "t", query: "f:query:rows" })).toBe(
      "payments",
    );
  });

  test("lists that share a query but differ in title get distinct keys", () => {
    const base = { query: "f:query:rows", entity: "line", parentParam: "id" };
    expect(relatedListKeyOf({ ...base, title: "open" })).not.toBe(
      relatedListKeyOf({ ...base, title: "closed" }),
    );
  });
});
