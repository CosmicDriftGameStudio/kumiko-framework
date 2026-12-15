import { describe, expect, test } from "bun:test";
import { maskEmailAddress } from "../login-link-mask.ts";

describe("maskEmailAddress", () => {
  test("keeps the first letter of the name and of the host plus the ending", () => {
    expect(maskEmailAddress("dora@alba.es")).toBe("d***@a***.es");
    expect(maskEmailAddress("a.b@mail.example.com")).toBe("a***@m***.com");
  });

  test("gives nothing for text that is no address", () => {
    expect(maskEmailAddress("no-at-sign")).toBeNull();
    expect(maskEmailAddress("@host.es")).toBeNull();
  });
});
