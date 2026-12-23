import { describe, expect, test } from "bun:test";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/db";
import type { SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import { testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { subjectKeysForEachTest, userOfNewTenant } from "@cosmicdrift/kumiko-testing/helpers";
import { currentTotpCode } from "../totp.ts";
import { userMfaDeleteHook, userMfaExportHook } from "../user-data-hooks.ts";
import { AuthMfaHandlers } from "../web/constants.ts";
import { confirmationOf, mfaStackForSuite, secretOf, type TotpStart } from "./mfa-stage.ts";

const stage = mfaStackForSuite();
const { stack, startTotp, confirmTotp, enrollTotp, disable, mfaStatus, send } = stage;

const ENABLED = { enabled: true, method: "totp" };
const DISABLED = { enabled: false, method: null };
const newUser = () => userOfNewTenant(["User"]);

async function enrolledUser() {
  const user = newUser();
  return { user, ...(await enrollTotp(user)) };
}

async function regenerate(user: SessionUser, secret: Buffer): Promise<readonly string[]> {
  const { recoveryCodes } = await stack.http.writeOk<{ recoveryCodes: string[] }>(
    AuthMfaHandlers.regenerateRecovery,
    { code: currentTotpCode(secret) },
    user,
  );
  expect(recoveryCodes).toHaveLength(8);
  return recoveryCodes;
}

describe("enable", () => {
  test("start returns setup token, otpauth URI, secret and 8 recovery codes", async () => {
    const start = await startTotp(newUser(), "jane@example.com");

    expect(start.setupToken.split(".")).toHaveLength(2);
    expect(start.otpauthUri).toStartWith("otpauth://totp/");
    expect(start.otpauthUri).toContain("jane%40example.com");
    expect(start.recoveryCodes).toHaveLength(8);
    for (const code of start.recoveryCodes) expect(code).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    // The secret for typing in by hand is the one in the URI, not a new exposure.
    expect(new URLSearchParams(start.otpauthUri.split("?")[1]).get("secret")).toBe(
      start.totpSecret,
    );
  });

  test("without an accountLabel the server takes the caller's own address", async () => {
    const member = await stage.seedMember();
    const start = await stack.http.writeOk<TotpStart>(AuthMfaHandlers.enableStart, {}, member);
    expect(start.otpauthUri).toContain(encodeURIComponent(member.email));
  });

  test("the right code enables MFA, a second start is refused", async () => {
    const user = newUser();
    expect(await confirmTotp(await startTotp(user), user)).toMatchObject({ enabled: true });
    expect(await send(AuthMfaHandlers.enableStart, { accountLabel: "again" }, user)).toBe(
      "422 mfa_already_enabled",
    );
  });

  test("a wrong code is rejected and creates no row", async () => {
    const user = newUser();
    const { setupToken } = await startTotp(user);
    expect(await send(AuthMfaHandlers.enableConfirm, { setupToken, code: "000000" }, user)).toBe(
      "422 invalid_totp_code",
    );
    expect((await startTotp(user)).setupToken).toBeTruthy();
  });

  test("a setup token signed for a different user is rejected", async () => {
    const start = await startTotp(newUser());
    expect(await confirmTotp(start, newUser())).toBe("422 invalid_setup_token");
  });

  // The status query is the only read surface: it must never serve the secret or the codes again.
  test("the status follows the enrollment and carries neither secret nor codes", async () => {
    const user = newUser();
    expect(await mfaStatus(user)).toEqual(DISABLED);
    await enrollTotp(user);
    expect(await mfaStatus(user)).toEqual(ENABLED);
  });

  test("abandoned start leaves MFA off, a new one issues another token and codes", async () => {
    const user = newUser();
    const first = await startTotp(user);
    expect(await mfaStatus(user)).toEqual(DISABLED);

    const second = await startTotp(user);
    expect(second.setupToken).not.toBe(first.setupToken);
    expect(second.recoveryCodes).not.toEqual(first.recoveryCodes);
  });

  // Without the burn, the token would bring back the secret the user just discarded.
  test("replaying the setup token after a disable does not re-enable MFA", async () => {
    const user = newUser();
    const start = await startTotp(user);
    expect(await confirmTotp(start, user)).toMatchObject({ enabled: true });
    expect(await disable(user, confirmationOf(start).code)).toEqual({ disabled: true });

    expect(await confirmTotp(start, user)).toBe("422 invalid_setup_token");
    expect(await mfaStatus(user)).toEqual(DISABLED);
  });

  test("a second confirm of the same setup token is rejected, not a raw db error", async () => {
    const user = newUser();
    const start = await startTotp(user);
    expect(await confirmTotp(start, user)).toMatchObject({ enabled: true });
    expect(await confirmTotp(start, user)).toBe("422 invalid_setup_token");
  });

  // Both tokens are minted before the first confirm, because start refuses once a row exists.
  test("another unused setup token confirmed while enabled is mfa_already_enabled", async () => {
    const user = newUser();
    const [first, second] = [await startTotp(user), await startTotp(user)];
    expect(await confirmTotp(first, user)).toMatchObject({ enabled: true });
    expect(await confirmTotp(second, user)).toBe("422 mfa_already_enabled");
  });

  // Neither confirm sees the other's uncommitted row, so the unique index picks the winner.
  test("two concurrent confirms create one row, the loser gets mfa_already_enabled", async () => {
    const user = newUser();
    // One after the other: two tokens of the same millisecond share one burn key.
    const starts = [await startTotp(user), await startTotp(user)];
    const answers = await Promise.all(starts.map((start) => confirmTotp(start, user)));
    expect(answers.filter((answer) => typeof answer === "string")).toEqual([
      "422 mfa_already_enabled",
    ]);
  });
});

describe("disable", () => {
  test("a TOTP code disables MFA, and a fresh start succeeds afterward", async () => {
    const { user, secret } = await enrolledUser();
    expect(await disable(user, currentTotpCode(secret))).toEqual({ disabled: true });
    expect((await startTotp(user)).setupToken).toBeTruthy();
  });

  test("MFA can be re-enabled on the deleted aggregate and disabled again", async () => {
    const { user, secret } = await enrolledUser();
    expect(await disable(user, currentTotpCode(secret))).toEqual({ disabled: true });

    const restart = await startTotp(user);
    expect(await confirmTotp(restart, user)).toMatchObject({ enabled: true });
    expect(await disable(user, currentTotpCode(secretOf(restart)))).toEqual({ disabled: true });
  });

  test.each([
    ["as issued", (code: string) => code],
    ["in lowercase and without the dash", (code: string) => code.toLowerCase().replace("-", "")],
  ])("a recovery code typed %s disables MFA", async (_typed, typed) => {
    const { user, recoveryCode } = await enrolledUser();
    expect(await disable(user, typed(recoveryCode))).toEqual({ disabled: true });
  });

  test("a wrong code is rejected and MFA stays enabled", async () => {
    const { user, secret } = await enrolledUser();
    expect(await disable(user, "000000")).toBe("422 invalid_totp_code");
    expect(await disable(user, currentTotpCode(secret))).toEqual({ disabled: true });
  });

  test("the sixth wrong attempt within the window is rate limited", async () => {
    const { user } = await enrolledUser();
    for (let attempt = 0; attempt < 5; attempt++) {
      expect(await disable(user, "000000")).toBe("422 invalid_totp_code");
    }
    expect(await disable(user, "000000")).toBe("429 rate_limited");
  });
});

describe("regenerate-recovery", () => {
  test("issues 8 fresh codes and invalidates the old ones", async () => {
    const { user, secret, recoveryCode, recoveryCodes } = await enrolledUser();
    const fresh = await regenerate(user, secret);

    expect(fresh).not.toEqual(recoveryCodes);
    expect(await disable(user, recoveryCode)).toBe("422 invalid_totp_code");
    expect(await disable(user, fresh[0] ?? "")).toEqual({ disabled: true });
  });
});

test.each([
  ["disable", AuthMfaHandlers.disable],
  ["regenerate-recovery", AuthMfaHandlers.regenerateRecovery],
])("%s without MFA is rejected", async (_name, handler) => {
  expect(await send(handler, { code: "123456" }, newUser())).toBe("422 mfa_not_enabled");
});

describe("status", () => {
  test("goes from on to off with a disable", async () => {
    const { user, secret } = await enrolledUser();
    expect(await mfaStatus(user)).toEqual(ENABLED);
    expect(await disable(user, currentTotpCode(secret))).toEqual({ disabled: true });
    expect(await mfaStatus(user)).toEqual(DISABLED);
  });

  // The query filters by userId only and relies on the tenant scope of ctx.db.
  test("an enrollment in one tenant is invisible to the same user id in another", async () => {
    const { user } = await enrolledUser();
    expect(await mfaStatus(user)).toEqual(ENABLED);
    expect(await mfaStatus({ ...user, tenantId: testTenantId(2) })).toEqual(DISABLED);
  });
});

// A stolen session must not survive a change to the account, the one that made the change does.
describe("other sessions of the user", () => {
  async function expectOtherRevoked(caller: SessionUser, other: SessionUser) {
    expect(await stage.sessionState(caller)).toBe("live");
    expect(await stage.sessionState(other)).toBe("revoked");
  }

  test("enable-confirm revokes them and keeps the caller's", async () => {
    const user = newUser();
    const [caller, other] = [await stage.signIn(user), await stage.signIn(user)];
    await enrollTotp(caller);
    await expectOtherRevoked(caller, other);
  });

  test.each([
    ["disable", AuthMfaHandlers.disable],
    ["regenerate-recovery", AuthMfaHandlers.regenerateRecovery],
  ])("%s revokes them and keeps the caller's", async (_name, handler) => {
    const { user, secret } = await enrolledUser();
    const [caller, other] = [await stage.signIn(user), await stage.signIn(user)];
    await stack.http.writeOk(handler, { code: currentTotpCode(secret) }, caller);
    await expectOtherRevoked(caller, other);
  });

  test("a failed disable revokes none", async () => {
    const { user } = await enrolledUser();
    const [caller, other] = [await stage.signIn(user), await stage.signIn(user)];
    expect(await disable(caller, "000000")).toBe("422 invalid_totp_code");
    expect(await stage.sessionState(caller)).toBe("live");
    expect(await stage.sessionState(other)).toBe("live");
  });
});

describe("user data hooks", () => {
  const hookContext = ({ id: userId, tenantId }: SessionUser) => ({
    db: createTenantDb({ db: stack.db, tenantId, mode: "tenant" }),
    registry: stack.registry,
    tenantId,
    userId,
  });

  test("the export confirms the enrollment without secret or recovery codes", async () => {
    const { user } = await enrolledUser();
    const exported = await userMfaExportHook(hookContext(user));
    expect(exported?.rows).toEqual([expect.objectContaining({ enrolled: true })]);
    expect(JSON.stringify(exported?.rows)).not.toMatch(/totpSecret|recoveryCodes/);
  });

  test("the export is null for a user who never enrolled", async () => {
    expect(await userMfaExportHook(hookContext(newUser()))).toBeNull();
  });

  test("the delete removes the row", async () => {
    const { user } = await enrolledUser();
    expect(await userMfaExportHook(hookContext(user))).not.toBeNull();
    await userMfaDeleteHook(hookContext(user), "delete");
    expect(await userMfaExportHook(hookContext(user))).toBeNull();
  });
});

// The second encryption layer accepts only strings: recoveryCodes was once an object, and
// enable-confirm failed wherever subject keys were on while every other test stayed green.
describe("with a key per subject", () => {
  subjectKeysForEachTest();

  test("enable-confirm stores secret and recovery codes readable", async () => {
    const user = newUser();
    const start = await startTotp(user);
    expect(await confirmTotp(start, user)).toMatchObject({ enabled: true });
    expect(await disable(user, start.recoveryCodes[0] ?? "")).toEqual({ disabled: true });
  });

  test("regenerate-recovery encrypts the new codes again", async () => {
    const { user, secret } = await enrolledUser();
    const [fresh = ""] = await regenerate(user, secret);
    expect(await disable(user, fresh)).toEqual({ disabled: true });
  });
});
