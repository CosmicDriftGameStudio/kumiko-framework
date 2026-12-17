import { describe, expect, test } from "bun:test";
import type { HandlerContext, TenantId } from "@cosmicdrift/kumiko-framework/engine";
import { testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import type { PasskeyMfaVerifier } from "../config.ts";
import { reauthMfaVerifier } from "../reauth.ts";

const OWN = testTenantId(1);
const FOREIGN_B = testTenantId(2);
const FOREIGN_C = testTenantId(3);

type Call = { readonly tenantId: TenantId; readonly code: string | undefined };

function setup(enrolledIn: readonly TenantId[], memberships: readonly TenantId[]) {
  const calls: Call[] = [];
  const verify: PasskeyMfaVerifier = async (_ctx, _userId, tenantId, code) => {
    calls.push({ tenantId, code });
    const enrolled = enrolledIn.includes(tenantId);
    return enrolled
      ? { enrolled: true, ok: code === "123456", method: "totp" }
      : { enrolled: false, ok: false };
  };
  const ctx = {
    dispatch: {
      queryAs: async () => memberships.map((tenantId) => ({ tenantId })),
    },
  } as unknown as HandlerContext;
  const verifier = reauthMfaVerifier({
    rpId: "x.test",
    rpName: "x",
    origins: ["https://x.test"],
    mfaVerifier: verify,
  });
  if (verifier === undefined) throw new Error("verifier expected");
  return { calls, ctx, verifier };
}

describe("passkey re-auth verifier across tenants", () => {
  test("a wrong code is tried in one tenant only, foreign tenants see no code", async () => {
    const { calls, ctx, verifier } = setup(
      [OWN, FOREIGN_B, FOREIGN_C],
      [OWN, FOREIGN_B, FOREIGN_C],
    );

    const result = await verifier(ctx, "user-1", OWN, "000000");

    expect(result.ok).toBe(false);
    expect(calls.filter((call) => call.code !== undefined)).toEqual([
      { tenantId: OWN, code: "000000" },
    ]);
  });

  test("a factor enrolled only in another tenant is the single one that receives the code", async () => {
    const { calls, ctx, verifier } = setup([FOREIGN_C, FOREIGN_B], [OWN, FOREIGN_C, FOREIGN_B]);

    const wrong = await verifier(ctx, "user-1", OWN, "000000");
    expect(wrong).toMatchObject({ enrolled: true, ok: false });
    const right = await verifier(ctx, "user-1", OWN, "123456");
    expect(right).toMatchObject({ enrolled: true, ok: true });

    const withCode = calls.filter((call) => call.code !== undefined);
    expect(withCode.map((call) => call.tenantId)).toEqual([FOREIGN_B, FOREIGN_B]);
  });

  test("an enrollment check without a code spends no code anywhere", async () => {
    const { calls, ctx, verifier } = setup([FOREIGN_B], [OWN, FOREIGN_B]);

    const result = await verifier(ctx, "user-1", OWN, undefined);

    expect(result.enrolled).toBe(true);
    expect(calls.every((call) => call.code === undefined)).toBe(true);
  });

  test("no enrolled factor in any tenant reports not enrolled", async () => {
    const { ctx, verifier } = setup([], [OWN, FOREIGN_B]);

    expect(await verifier(ctx, "user-1", OWN, "123456")).toMatchObject({
      enrolled: false,
      ok: false,
    });
  });
});
