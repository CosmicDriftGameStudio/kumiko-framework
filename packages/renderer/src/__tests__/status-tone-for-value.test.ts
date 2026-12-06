import { describe, expect, test } from "bun:test";
import { statusToneForValue } from "../status-tone.ts";

describe("statusToneForValue", () => {
  test("knows the whole severity scale, not only its top", () => {
    expect(statusToneForValue("minor")).toBe("warn");
    expect(statusToneForValue("major")).toBe("bad");
    expect(statusToneForValue("critical")).toBe("bad");
  });

  test("leaves unknown values and prototype keys without a tone", () => {
    expect(statusToneForValue("monitoring")).toBeUndefined();
    expect(statusToneForValue("constructor")).toBeUndefined();
  });
});
