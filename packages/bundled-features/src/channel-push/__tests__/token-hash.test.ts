import { describe, expect, test } from "bun:test";
import { pushCollapseKeyOf } from "../token-hash.ts";

describe("pushCollapseKeyOf", () => {
  test("same tenant and subject key give the same key", () => {
    expect(pushCollapseKeyOf("tenant-a", "printer-7")).toBe(
      pushCollapseKeyOf("tenant-a", "printer-7"),
    );
  });

  test("the same subject key in two tenants gives different keys", () => {
    expect(pushCollapseKeyOf("tenant-a", "printer-7")).not.toBe(
      pushCollapseKeyOf("tenant-b", "printer-7"),
    );
  });
});
