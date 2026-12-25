import { describe, expect, it } from "bun:test";
import { extractNextPermissionCursor, extractPermissionRows } from "../permission-rows.ts";

describe("extractPermissionRows", () => {
  it("reads the entity-list `rows` contract", () => {
    const data = {
      rows: [{ handlerQn: "demo-app:write:incident:open" }, { handlerQn: "a:write:b" }],
      nextCursor: null,
    };
    expect(extractPermissionRows(data).map((r) => r.handlerQn)).toEqual([
      "demo-app:write:incident:open",
      "a:write:b",
    ]);
  });

  it("drops rows without a string handlerQn", () => {
    const data = { rows: [{ handlerQn: 1 }, null, "x", { handlerQn: "a:write:b" }] };
    expect(extractPermissionRows(data)).toEqual([{ handlerQn: "a:write:b" }]);
  });

  it("returns empty for a missing, null or non-list payload", () => {
    expect(extractPermissionRows(undefined)).toEqual([]);
    expect(extractPermissionRows(null)).toEqual([]);
    expect(extractPermissionRows({})).toEqual([]);
    expect(extractPermissionRows({ rows: "nope" })).toEqual([]);
    // The pre-fix shape this function used to accept — an `items` payload is
    // not what the handler returns and must not silently pass.
    expect(extractPermissionRows({ items: [{ handlerQn: "a:write:b" }] })).toEqual([]);
  });
});

describe("extractNextPermissionCursor", () => {
  it("returns the cursor of the next page", () => {
    expect(extractNextPermissionCursor({ rows: [], nextCursor: "abc" })).toBe("abc");
  });

  it("returns null on the last page", () => {
    expect(extractNextPermissionCursor({ rows: [], nextCursor: null })).toBeNull();
  });

  it("returns null for a missing, non-string or malformed envelope", () => {
    expect(extractNextPermissionCursor(undefined)).toBeNull();
    expect(extractNextPermissionCursor(null)).toBeNull();
    expect(extractNextPermissionCursor({})).toBeNull();
    expect(extractNextPermissionCursor({ nextCursor: 5 })).toBeNull();
  });
});
