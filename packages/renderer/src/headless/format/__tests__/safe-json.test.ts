import { describe, expect, test } from "bun:test";
import { safeStringify } from "../safe-json.ts";

describe("safeStringify", () => {
  test("a Date in a payload renders as its ISO string, not an empty object", () => {
    const at = new Date("2026-03-04T05:06:07.000Z");
    expect(JSON.parse(safeStringify({ at, nested: [at] }, 2))).toEqual({
      at: "2026-03-04T05:06:07.000Z",
      nested: ["2026-03-04T05:06:07.000Z"],
    });
  });

  test("a custom toJSON result is walked like any other value", () => {
    const value = { toJSON: () => ({ id: 1n }) };
    expect(JSON.parse(safeStringify(value, 0))).toEqual({ id: "1n" });
  });

  test("cycles and BigInt still render", () => {
    const loop: Record<string, unknown> = { count: 2n };
    loop["self"] = loop;
    expect(JSON.parse(safeStringify(loop, 0))).toEqual({ count: "2n", self: "[Circular]" });
  });
});
