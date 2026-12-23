import { beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { createAuthFoundationFeature } from "@cosmicdrift/kumiko-bundled-features/auth-foundation";
import { asRawClient, configureEntityFieldEncryption } from "@cosmicdrift/kumiko-framework/db";
import type { SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser, testUserId } from "@cosmicdrift/kumiko-framework/seeding";
import {
  createTestEnvelopeCipher,
  expectErrorIncludes,
  setupTestStackForSuite,
} from "@cosmicdrift/kumiko-testing/helpers";
import { identityFeatures } from "../../__tests__/feature-bundles.ts";
import { createConfigResolver } from "../../config/resolver.ts";
import { createSessionsFeature } from "../../sessions/feature.ts";
import { userSessionTable } from "../../sessions/schema/user-session.ts";
import { createSessionCallbacks } from "../../sessions/session-callbacks.ts";
import { base32Decode } from "../base32.ts";
import { createAuthMfaFeature } from "../feature.ts";
import { currentTotpCode } from "../totp.ts";
import { AuthMfaHandlers } from "../web/constants.ts";

// Enable/disable/regenerate are security-relevant state changes on the
// account — every OTHER live session must be signed out (stolen-session
// defense), but the session that performed the change must survive.

// sessionChecker's "live" outcome can now carry re-derived roles as
// `{status: "live", roles: [...]}` instead of the bare string — these tests
// only care about liveness, not the exact role set, so unwrap the status.
async function checkerStatus(
  callbacks: ReturnType<typeof createSessionCallbacks>,
  sid: string,
  userId: string,
): Promise<string> {
  const result = await callbacks.sessionChecker(sid, userId);
  return typeof result === "string" ? result : result.status;
}

let sessionCallbacks: ReturnType<typeof createSessionCallbacks>;

const SETUP_TOKEN_SECRET = "test-mfa-setup-secret-at-least-32-bytes-long!!";

const stack = setupTestStackForSuite(() => {
  const encryption = createTestEnvelopeCipher();
  configureEntityFieldEncryption(encryption);
  const resolver = createConfigResolver({ cipher: encryption });
  const mfaFeature = createAuthMfaFeature({
    setupTokenSecret: SETUP_TOKEN_SECRET,
    issuer: "Kumiko Test",
    challengeTokenSecret: "test-mfa-challenge-secret-at-least-32-bytes!!",
  });

  return {
    features: [
      ...identityFeatures(),
      createAuthFoundationFeature(),
      createSessionsFeature(),
      mfaFeature,
    ],
    extraContext: { configResolver: resolver, configEncryption: encryption },
  };
});

beforeAll(() => {
  sessionCallbacks = createSessionCallbacks({ db: stack.db });
});

beforeEach(async () => {
  await asRawClient(stack.db).unsafe(`DELETE FROM "${userSessionTable.tableName}"`);
});

async function enableMfa(user: SessionUser): Promise<Buffer> {
  const start = await stack.http.writeOk<{ setupToken: string; otpauthUri: string }>(
    AuthMfaHandlers.enableStart,
    { accountLabel: `${user.id}@example.com` },
    user,
  );
  const secretParam = new URLSearchParams(start.otpauthUri.split("?")[1]).get("secret") ?? "";
  const secret = base32Decode(secretParam);
  await stack.http.writeOk(
    AuthMfaHandlers.enableConfirm,
    { setupToken: start.setupToken, code: currentTotpCode(secret) },
    user,
  );
  return secret;
}

// The caller's session plus one more live session of the same user.
async function twoSessions(userId: string) {
  const meta = { ip: "127.0.0.1", userAgent: "test" };
  const user = createTestUser({ id: userId });
  const currentSid = await sessionCallbacks.sessionCreator(user, meta);
  const otherSid = await sessionCallbacks.sessionCreator(user, meta);
  const caller = createTestUser({ id: userId, sid: currentSid });
  return { currentSid, otherSid, caller };
}

async function enrolledWithTwoSessions(userId: string) {
  const secret = await enableMfa(createTestUser({ id: userId }));
  return { secret, ...(await twoSessions(userId)) };
}

async function expectStatus(sid: string, userId: string, status: "live" | "revoked") {
  expect(await checkerStatus(sessionCallbacks, sid, userId)).toBe(status);
}

describe("session auto-revoke on MFA state changes", () => {
  test("enable-confirm revokes every OTHER session but keeps the caller's", async () => {
    const userId = testUserId(901);
    const { currentSid, otherSid, caller } = await twoSessions(userId);

    await enableMfa(caller);

    await expectStatus(currentSid, userId, "live");
    await expectStatus(otherSid, userId, "revoked");
  });

  test.each<[string, number, string]>([
    ["disable", 902, AuthMfaHandlers.disable],
    ["regenerate-recovery", 903, AuthMfaHandlers.regenerateRecovery],
  ])("%s revokes every OTHER session but keeps the caller's", async (_name, seed, handler) => {
    const userId = testUserId(seed);
    const { secret, currentSid, otherSid, caller } = await enrolledWithTwoSessions(userId);

    await stack.http.writeOk(handler, { code: currentTotpCode(secret) }, caller);

    await expectStatus(currentSid, userId, "live");
    await expectStatus(otherSid, userId, "revoked");
  });

  test("a failed disable attempt does NOT revoke any session", async () => {
    const userId = testUserId(904);
    const { currentSid, otherSid, caller } = await enrolledWithTwoSessions(userId);

    const err = await stack.http.writeErr(AuthMfaHandlers.disable, { code: "000000" }, caller);
    expectErrorIncludes(err, "invalid_totp_code");

    await expectStatus(currentSid, userId, "live");
    await expectStatus(otherSid, userId, "live");
  });
});
