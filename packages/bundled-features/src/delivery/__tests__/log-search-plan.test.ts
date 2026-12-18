import { describe, expect, test } from "bun:test";
import { canOpenProofOf, MAX_SEARCHED_PEOPLE, searchPlanFor } from "../handlers/log.query.ts";

describe("searchPlanFor", () => {
  test("up to the cap people are searched by name", () => {
    expect(searchPlanFor(MAX_SEARCHED_PEOPLE, 0)).toBe("by-name");
    expect(searchPlanFor(MAX_SEARCHED_PEOPLE, 3)).toBe("by-name");
  });

  test("over the cap a matching kind of message still narrows the search", () => {
    expect(searchPlanFor(MAX_SEARCHED_PEOPLE + 1, 2)).toBe("by-kind");
  });

  test("over the cap without a matching kind the search is refused", () => {
    expect(searchPlanFor(MAX_SEARCHED_PEOPLE + 1, 0)).toBe("too-many");
  });
});

describe("canOpenProofOf", () => {
  test("only an email of the caller's own workspace", () => {
    expect(canOpenProofOf({ channel: "email", tenantId: "t1" }, "t1")).toBe(true);
    expect(canOpenProofOf({ channel: "inApp", tenantId: "t1" }, "t1")).toBe(false);
    expect(canOpenProofOf({ channel: "email", tenantId: "t2" }, "t1")).toBe(false);
  });
});
