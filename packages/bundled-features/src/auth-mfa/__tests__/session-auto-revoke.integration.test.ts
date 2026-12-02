import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";

import { createAuthFoundationFeature } from "@cosmicdrift/kumiko-bundled-features/auth-foundation";
import { asRawClient, configureEntityFieldEncryption } from "@cosmicdrift/kumiko-framework/db";
import { createTestUser, testUserId } from "@cosmicdrift/kumiko-framework/seeding";
import { createTestEnvelopeCipher, expectErrorIncludes } from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import { createConfigFeature } from "../../config/index.ts";
import { createConfigResolver } from "../../config/resolver.ts";
import { configValuesTable } from "../../config/table.ts";
import { createSessionsFeature } from "../../sessions/feature.ts";
import { userSessionEntity, userSessionTable } from "../../sessions/schema/user-session.ts";
import { createSessionCallbacks } from "../../sessions/session-callbacks.ts";
import { createTenantFeature } from "../../tenant/index.ts";
import { createUserFeature } from "../../user/feature.ts";
import { userEntity } from "../../user/schema/user.ts";
import { base32Decode } from "../base32.ts";
import { createAuthMfaFeature } from "../feature.ts";
import { userMfaEntity } from "../schema/user-mfa.ts";
import { userMfaEmailEntity } from "../schema/user-mfa-email.ts";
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

let stack: TestStack;
let sessionCallbacks: ReturnType<typeof createSessionCallbacks>;

const SETUP_TOKEN_SECRET = "test-mfa-setup-secret-at-least-32-bytes-long!!";

beforeAll(async () => {
  const encryption = createTestEnvelopeCipher();
  configureEntityFieldEncryption(encryption);
  const resolver = createConfigResolver({ cipher: encryption });
  const mfaFeature = createAuthMfaFeature({
    setupTokenSecret: SETUP_TOKEN_SECRET,
    issuer: "Kumiko Test",
    challengeTokenSecret: "test-mfa-challenge-secret-at-least-32-bytes!!",
  });
  stack = await setupTestStack({
    features: [
      createConfigFeature(),
      createUserFeature(),
      createTenantFeature(),
      createAuthFoundationFeature(),
      createSessionsFeature(),
      mfaFeature,
    ],
    extraContext: { configResolver: resolver, configEncryption: encryption },
  });

  sessionCallbacks = createSessionCallbacks({ db: stack.db });

  await unsafeCreateEntityTable(stack.db, userEntity);
  await unsafeCreateEntityTable(stack.db, userMfaEntity);
  await unsafeCreateEntityTable(stack.db, userMfaEmailEntity);
  await unsafeCreateEntityTable(stack.db, userSessionEntity);
  await unsafePushTables(stack.db, { configValuesTable });
});

afterAll(async () => {
  await stack.cleanup();
});

beforeEach(async () => {
  await asRawClient(stack.db).unsafe(`DELETE FROM "${userSessionTable.tableName}"`);
});

describe("session auto-revoke on MFA state changes", () => {
  test("enable-confirm revokes every OTHER session but keeps the caller's", async () => {
    const userId = testUserId(901);
    const currentSid = await sessionCallbacks.sessionCreator(createTestUser({ id: userId }), {
      ip: "127.0.0.1",
      userAgent: "test",
    });
    const otherSid = await sessionCallbacks.sessionCreator(createTestUser({ id: userId }), {
      ip: "127.0.0.1",
      userAgent: "test",
    });

    const user = createTestUser({ id: userId, sid: currentSid });
    const start = await stack.http.writeOk<{ setupToken: string; otpauthUri: string }>(
      AuthMfaHandlers.enableStart,
      { accountLabel: `${userId}@example.com` },
      user,
    );
    const secretParam = new URLSearchParams(start.otpauthUri.split("?")[1]).get("secret") ?? "";
    const secret = base32Decode(secretParam);
    await stack.http.writeOk(
      AuthMfaHandlers.enableConfirm,
      { setupToken: start.setupToken, code: currentTotpCode(secret) },
      user,
    );

    expect(await checkerStatus(sessionCallbacks, currentSid, userId)).toBe("live");
    expect(await checkerStatus(sessionCallbacks, otherSid, userId)).toBe("revoked");
  });

  test("disable revokes every OTHER session but keeps the caller's", async () => {
    const userId = testUserId(902);
    const setupUser = createTestUser({ id: userId });
    const start = await stack.http.writeOk<{ setupToken: string; otpauthUri: string }>(
      AuthMfaHandlers.enableStart,
      { accountLabel: `${userId}@example.com` },
      setupUser,
    );
    const secretParam = new URLSearchParams(start.otpauthUri.split("?")[1]).get("secret") ?? "";
    const secret = base32Decode(secretParam);
    await stack.http.writeOk(
      AuthMfaHandlers.enableConfirm,
      { setupToken: start.setupToken, code: currentTotpCode(secret) },
      setupUser,
    );

    const currentSid = await sessionCallbacks.sessionCreator(setupUser, {
      ip: "127.0.0.1",
      userAgent: "test",
    });
    const otherSid = await sessionCallbacks.sessionCreator(setupUser, {
      ip: "127.0.0.1",
      userAgent: "test",
    });

    const caller = createTestUser({ id: userId, sid: currentSid });
    await stack.http.writeOk<{ disabled: boolean }>(
      AuthMfaHandlers.disable,
      { code: currentTotpCode(secret) },
      caller,
    );

    expect(await checkerStatus(sessionCallbacks, currentSid, userId)).toBe("live");
    expect(await checkerStatus(sessionCallbacks, otherSid, userId)).toBe("revoked");
  });

  test("regenerate-recovery revokes every OTHER session but keeps the caller's", async () => {
    const userId = testUserId(903);
    const setupUser = createTestUser({ id: userId });
    const start = await stack.http.writeOk<{ setupToken: string; otpauthUri: string }>(
      AuthMfaHandlers.enableStart,
      { accountLabel: `${userId}@example.com` },
      setupUser,
    );
    const secretParam = new URLSearchParams(start.otpauthUri.split("?")[1]).get("secret") ?? "";
    const secret = base32Decode(secretParam);
    await stack.http.writeOk(
      AuthMfaHandlers.enableConfirm,
      { setupToken: start.setupToken, code: currentTotpCode(secret) },
      setupUser,
    );

    const currentSid = await sessionCallbacks.sessionCreator(setupUser, {
      ip: "127.0.0.1",
      userAgent: "test",
    });
    const otherSid = await sessionCallbacks.sessionCreator(setupUser, {
      ip: "127.0.0.1",
      userAgent: "test",
    });

    const caller = createTestUser({ id: userId, sid: currentSid });
    await stack.http.writeOk<{ recoveryCodes: string[] }>(
      AuthMfaHandlers.regenerateRecovery,
      { code: currentTotpCode(secret) },
      caller,
    );

    expect(await checkerStatus(sessionCallbacks, currentSid, userId)).toBe("live");
    expect(await checkerStatus(sessionCallbacks, otherSid, userId)).toBe("revoked");
  });

  test("a failed disable attempt does NOT revoke any session", async () => {
    const userId = testUserId(904);
    const setupUser = createTestUser({ id: userId });
    const start = await stack.http.writeOk<{ setupToken: string; otpauthUri: string }>(
      AuthMfaHandlers.enableStart,
      { accountLabel: `${userId}@example.com` },
      setupUser,
    );
    const secretParam = new URLSearchParams(start.otpauthUri.split("?")[1]).get("secret") ?? "";
    const secret = base32Decode(secretParam);
    await stack.http.writeOk(
      AuthMfaHandlers.enableConfirm,
      { setupToken: start.setupToken, code: currentTotpCode(secret) },
      setupUser,
    );

    const currentSid = await sessionCallbacks.sessionCreator(setupUser, {
      ip: "127.0.0.1",
      userAgent: "test",
    });
    const otherSid = await sessionCallbacks.sessionCreator(setupUser, {
      ip: "127.0.0.1",
      userAgent: "test",
    });

    const caller = createTestUser({ id: userId, sid: currentSid });
    const err = await stack.http.writeErr(AuthMfaHandlers.disable, { code: "000000" }, caller);
    expectErrorIncludes(err, "invalid_totp_code");

    expect(await checkerStatus(sessionCallbacks, currentSid, userId)).toBe("live");
    expect(await checkerStatus(sessionCallbacks, otherSid, userId)).toBe("live");
  });
});
