import { describe, expect, test } from "bun:test";
import { statusToneForValue } from "../status-tone.ts";

describe("statusToneForValue", () => {
  test("leaves unknown values and prototype keys without a tone", () => {
    expect(statusToneForValue("monitoring")).toBeUndefined();
    expect(statusToneForValue("constructor")).toBeUndefined();
  });
});
