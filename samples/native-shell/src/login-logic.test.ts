import { describe, expect, test } from "bun:test";
import { interpretLoginReply } from "./login-logic.ts";

describe("interpretLoginReply", () => {
  test("a successful reply carries token and user roles", () => {
    expect(
      interpretLoginReply(200, {
        isSuccess: true,
        token: "t-1",
        user: { id: "u-1", tenantId: "x", roles: ["Admin", "TenantAdmin"] },
      }),
    ).toEqual({
      kind: "signed-in",
      session: { token: "t-1", user: { id: "u-1", roles: ["Admin", "TenantAdmin"] } },
    });
  });

  test("401 is wrong credentials", () => {
    expect(interpretLoginReply(401, null)).toEqual({ kind: "wrong-credentials" });
  });

  test("a reply without roles is unexpected", () => {
    expect(interpretLoginReply(200, { isSuccess: true, token: "t", user: { id: "u" } })).toEqual({
      kind: "unexpected",
    });
  });

  test("MFA is reported, not treated as a sign-in", () => {
    expect(interpretLoginReply(200, { isSuccess: true, mfaRequired: true })).toEqual({
      kind: "mfa-required",
    });
  });
});
