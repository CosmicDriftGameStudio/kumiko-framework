import { describe, expect, test } from "bun:test";
import { configureEntityFieldEncryption } from "@cosmicdrift/kumiko-framework/db";
import { createTestUser, TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import {
  createTestEnvelopeCipher,
  expectErrorIncludes,
  setupTestStackForSuite,
} from "@cosmicdrift/kumiko-testing/helpers";
import { identityFeatures } from "../../__tests__/feature-bundles.ts";
import { createConfigResolver } from "../../config/resolver.ts";
import { UserHandlers } from "../../user/web/constants.ts";
import { base32Decode } from "../base32.ts";
import { createAuthMfaFeature } from "../feature.ts";
import { currentTotpCode } from "../totp.ts";
import { AuthMfaHandlers, AuthMfaQueries } from "../web/constants.ts";

const SETUP_TOKEN_SECRET = "test-setup-token-secret-do-not-use-in-prod";

const stack = setupTestStackForSuite(() => {
  // totpSecret is `encrypted: true` — needs a cipher configured before any
  // enable-confirm write, same as any other encrypted-entity-field test.
  const encryption = createTestEnvelopeCipher();
  configureEntityFieldEncryption(encryption);
  const resolver = createConfigResolver({ cipher: encryption });

  return {
    features: [
      ...identityFeatures(),
      createAuthMfaFeature({
        setupTokenSecret: SETUP_TOKEN_SECRET,
        issuer: "Kumiko Test",
        challengeTokenSecret: "test-mfa-challenge-secret-at-least-32-bytes!!",
      }),
    ],
    extraContext: { configResolver: resolver, configEncryption: encryption },
  };
});

type Started = {
  setupToken: string;
  otpauthUri: string;
  totpSecret: string;
  recoveryCodes: string[];
};
type User = ReturnType<typeof createTestUser>;

const newUser = (id: string) => createTestUser({ id, roles: ["User"] });

const enableStart = (user: User, accountLabel: string) =>
  stack.http.writeOk<Started>(AuthMfaHandlers.enableStart, { accountLabel }, user);

const secretOf = (otpauthUri: string) =>
  new URLSearchParams(otpauthUri.split("?")[1]).get("secret") ?? "";

const codeFor = (start: Started) => currentTotpCode(base32Decode(secretOf(start.otpauthUri)));

// Computes a new code on every call.
const confirmPayload = (start: Started) => ({
  setupToken: start.setupToken,
  code: codeFor(start),
});

const confirmOk = (start: Started, user: User) =>
  stack.http.writeOk<{ enabled: boolean }>(
    AuthMfaHandlers.enableConfirm,
    confirmPayload(start),
    user,
  );

const confirmErr = (start: Started, user: User) =>
  stack.http.writeErr(AuthMfaHandlers.enableConfirm, confirmPayload(start), user);

const status = (user: User) =>
  stack.http.queryOk<Record<string, unknown>>(AuthMfaQueries.status, {}, user);

describe("enable-start + enable-confirm round trip", () => {
  test("start returns a setup token + otpauth URI + totp secret + 8 recovery codes", async () => {
    const res = await enableStart(newUser("enable-start-1"), "jane@example.com");

    expect(res.setupToken.split(".").length).toBe(2);
    expect(res.otpauthUri).toStartWith("otpauth://totp/");
    expect(res.otpauthUri).toContain("jane%40example.com");
    expect(res.recoveryCodes).toHaveLength(8);
    // Format XXXX-XXXX
    for (const code of res.recoveryCodes) {
      expect(code).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    }
    // The manual-entry secret is the same one embedded in the otpauth URI —
    // it's a convenience duplicate for the reveal screen, not new exposure.
    expect(res.totpSecret).toBe(secretOf(res.otpauthUri));
  });

  test("accountLabel is optional — omitted, the caller's own email is derived server-side", async () => {
    const created = await stack.http.writeOk<{ id: string }>(
      UserHandlers.create,
      {
        email: "derived-label@example.com",
        displayName: "Derived Label",
        passwordHash: "seeded-hash",
      },
      TestUsers.systemAdmin,
    );

    const res = await stack.http.writeOk<Started>(
      AuthMfaHandlers.enableStart,
      {},
      newUser(created.id),
    );
    expect(res.otpauthUri).toContain(encodeURIComponent("derived-label@example.com"));
  });

  test("confirm with the right code enables MFA", async () => {
    const user = newUser("enable-confirm-1");
    const start = await enableStart(user, "confirm@example.com");

    expect((await confirmOk(start, user)).enabled).toBe(true);

    // Second enable-start now rejects — MFA already enabled for this user.
    const err = await stack.http.writeErr(
      AuthMfaHandlers.enableStart,
      { accountLabel: "confirm@example.com" },
      user,
    );
    expectErrorIncludes(err, "mfa_already_enabled");
  });

  test("confirm with a wrong code is rejected and does not create a row", async () => {
    const user = newUser("enable-confirm-wrong-1");
    const start = await enableStart(user, "wrong@example.com");

    const err = await stack.http.writeErr(
      AuthMfaHandlers.enableConfirm,
      { setupToken: start.setupToken, code: "000000" },
      user,
    );
    expectErrorIncludes(err, "invalid_totp_code");

    // MFA is still not enabled — a fresh enable-start succeeds.
    const secondStart = await enableStart(user, "wrong@example.com");
    expect(secondStart.setupToken).toBeTruthy();
  });

  test("confirm rejects a setup token signed for a different user", async () => {
    const userA = newUser("enable-confirm-cross-a");
    const userB = newUser("enable-confirm-cross-b");
    const start = await enableStart(userA, "cross@example.com");

    expectErrorIncludes(await confirmErr(start, userB), "invalid_setup_token");
  });

  test("status query reflects enrollment before and after enable-confirm, and never carries the secret or codes", async () => {
    const user = newUser("status-query-1");

    const before = await status(user);
    expect(before["enabled"]).toBe(false);
    expect(before["method"]).toBeNull();

    await confirmOk(await enableStart(user, "status@example.com"), user);

    const after = await status(user);
    expect(after["enabled"]).toBe(true);
    // The only read surface for user-mfa (AuthMfaQueries has no other entry) —
    // once enrolled it must never re-serve the plaintext recovery codes or the
    // TOTP secret shown once at enable-start.
    expect(after["method"]).toBe("totp");
    expect(after["totpSecret"]).toBeUndefined();
    expect(after["recoveryCodes"]).toBeUndefined();
  });
});

describe("aborting between enable-start and enable-confirm leaves a clean state", () => {
  test("MFA stays off and no user-mfa row exists until a confirm succeeds; a fresh start reissues codes", async () => {
    const user = newUser("abort-mid-flow-1");
    const first = await enableStart(user, "abort@example.com");

    // enable-start alone never persists anything — status still reads "off".
    expect((await status(user))["enabled"]).toBe(false);

    // The user can restart the flow and gets an independent token + codes —
    // no leftover state from the abandoned attempt blocks or reuses anything.
    const second = await enableStart(user, "abort@example.com");
    expect(second.setupToken).not.toBe(first.setupToken);
    expect(second.recoveryCodes).not.toEqual(first.recoveryCodes);
  });
});

describe("enable-confirm burns the setup token on first success", () => {
  test("replaying the same setup token after a disable does not silently re-enable MFA", async () => {
    const user = newUser("setup-token-replay-1");
    const start = await enableStart(user, "replay@example.com");
    const code = codeFor(start);

    await stack.http.writeOk(
      AuthMfaHandlers.enableConfirm,
      { setupToken: start.setupToken, code },
      user,
    );
    await stack.http.writeOk(AuthMfaHandlers.disable, { code }, user);

    // Same setupToken + a still-computable code for the disabled secret —
    // without burning the token on first confirm this would re-create the
    // row with the secret the user just discarded.
    expectErrorIncludes(await confirmErr(start, user), "invalid_setup_token");
    expect((await status(user))["enabled"]).toBe(false);
  });

  test("a second confirm of the same setup token (already enabled) is rejected, not a raw db error", async () => {
    const user = newUser("setup-token-double-confirm-1");
    const start = await enableStart(user, "double@example.com");

    await confirmOk(start, user);
    expectErrorIncludes(await confirmErr(start, user), "invalid_setup_token");
  });

  test("a fresh setup token confirmed while already enabled is rejected as mfa_already_enabled", async () => {
    const user = newUser("already-enabled-fresh-token-1");
    const firstStart = await enableStart(user, "already-enabled@example.com");
    // Requested before the first confirm — enable-start itself rejects with
    // mfa_already_enabled once a row exists, so a fresh token can only be
    // minted while the user is still unenrolled. Its expiresAtMs differs
    // from firstStart's, so burnToken() (keyed on purpose+userId+expiresAtMs)
    // treats it as fresh rather than a replay when confirmed below — the
    // only way this confirm reaches findUserMfaRow's existing-row check
    // (the sole path to mfaAlreadyEnabled()) instead of invalid_setup_token.
    const secondStart = await enableStart(user, "already-enabled@example.com");
    await confirmOk(firstStart, user);

    expectErrorIncludes(await confirmErr(secondStart, user), "mfa_already_enabled");
  });

  // Not part of the mfa_already_enabled coverage above — this documents a
  // separate gap: when both enable-confirms are truly
  // concurrent, findUserMfaRow's existing-row check can't see the other
  // request's uncommitted row, so the DB's userId+tenantId unique index
  // rejects the loser with a raw `unique_violation` instead of the
  // friendly mfaAlreadyEnabled() error. No duplicate row is ever created
  // (the invariant this test asserts), but the error surfaced to the
  // client leaks a DB-internal code. The gap is not fixed here.
  test("two concurrent enable-confirms for the same user never create two rows, 20x", async () => {
    for (let i = 0; i < 20; i++) {
      const user = newUser(`concurrent-enable-${i}`);
      const startOne = () => enableStart(user, `concurrent-${i}@example.com`);
      const [startA, startB] = await Promise.all([startOne(), startOne()]);
      const confirm = (start: Started) =>
        stack.http.write(AuthMfaHandlers.enableConfirm, confirmPayload(start), user);
      const [resA, resB] = await Promise.all([confirm(startA), confirm(startB)]);
      const bodies = (await Promise.all([resA.json(), resB.json()])) as Array<{
        isSuccess?: boolean;
        error?: { code?: string };
      }>;

      expect(bodies.filter((b) => b.isSuccess === true).length).toBe(1);
      expect(bodies.filter((b) => b.isSuccess !== true).length).toBe(1);
    }
  });
});
