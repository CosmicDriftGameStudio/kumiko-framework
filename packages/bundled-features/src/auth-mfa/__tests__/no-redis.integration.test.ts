// verify / enable-confirm / enable-confirm-preauth used to silently
// skip their brute-force cap and single-use burn when ctx.services.redis was
// unavailable, instead of failing closed. Real HTTP through setupTestStack
// with redis explicitly unwired (same pattern as
// auth-email-password/__tests__/account-lockout-no-redis.integration.test.ts),
// asserting each handler now returns an internal_error instead of silently
// degrading and continuing to the TOTP check.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import {
  configureEntityFieldEncryption,
  createEventStoreExecutor,
} from "@cosmicdrift/kumiko-framework/db";
import {
  createAnonymousUser,
  type SessionUser,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { createTestEnvelopeCipher } from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
} from "@cosmicdrift/kumiko-testing/stack";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { createConfigFeature } from "../../config/index.ts";
import { createConfigResolver } from "../../config/resolver.ts";
import { createTenantFeature } from "../../tenant/index.ts";
import { createUserFeature } from "../../user/feature.ts";
import { base32Encode } from "../base32.ts";
import { createAuthMfaFeature } from "../feature.ts";
import { signMfaChallengeToken } from "../mfa-challenge-token.ts";
import { signMfaSetupToken } from "../mfa-setup-token.ts";
import { encodeRecoveryCodes, userMfaEntity, userMfaTable } from "../schema/user-mfa.ts";
import { userMfaEmailEntity } from "../schema/user-mfa-email.ts";
import { generateTotpSecret } from "../totp.ts";
import { AuthMfaHandlers } from "../web/constants.ts";

let stack: TestStack;

const CHALLENGE_TOKEN_SECRET = "no-redis-test-challenge-token-secret-not-real-0001";
const SETUP_TOKEN_SECRET = "no-redis-test-setup-token-secret-not-real-0002";
const TENANT_ID: TenantId = testTenantId(421);

// Mirrors framework's auth-routes.ts anonymous dispatch — verify/enable-confirm-preauth
// are guest-callable (access: { roles: ["anonymous"] }), the real identity comes
// entirely from the signed token, not from this dispatch-level user.
// Dispatched on the token's tenant: anonymous writes on the system tenant are refused with tenant_required before the handler runs.
const ANONYMOUS_USER: SessionUser = createAnonymousUser(TENANT_ID);

beforeAll(async () => {
  const encryption = createTestEnvelopeCipher(randomBytes(32).toString("base64"));
  configureEntityFieldEncryption(encryption);
  const resolver = createConfigResolver({ cipher: encryption });

  stack = await setupTestStack({
    features: [
      createConfigFeature(),
      createUserFeature(),
      createTenantFeature(),
      createAuthMfaFeature({
        setupTokenSecret: SETUP_TOKEN_SECRET,
        issuer: "Kumiko Test",
        challengeTokenSecret: CHALLENGE_TOKEN_SECRET,
      }),
    ],
    // extraContext runs after the default `redis: testRedis.redis` spread —
    // setting redis:undefined here overrides it on the handler-facing
    // AppContext (see account-lockout-no-redis.integration.test.ts).
    extraContext: () => ({
      configResolver: resolver,
      configEncryption: encryption,
      redis: undefined,
    }),
  });

  await unsafeCreateEntityTable(stack.db, userMfaEntity);
  await unsafeCreateEntityTable(stack.db, userMfaEmailEntity);
});

afterAll(async () => {
  await stack.cleanup();
});

// disable/regenerate-recovery are session-authed and only reachable once
// MFA is already enabled — but enable-confirm itself now requires
// ctx.services.redis, so it can't run against this no-redis stack to seed
// the row. Insert the row directly via the same executor.create the
// handler uses, bypassing the HTTP layer entirely (irrelevant to what
// this test is pinning: the handler's own ctx.services.redis gate).
const userMfaExecutor = createEventStoreExecutor(userMfaTable, userMfaEntity, {
  entityName: "user-mfa",
});

async function seedEnabledMfa(user: SessionUser): Promise<void> {
  const tdb = createTenantDb({
    db: stack.db,
    tenantId: user.tenantId,
    mode: "system",
    reason: "test seeds MFA enrollment rows for a named tenant",
  });
  const result = await userMfaExecutor.create(
    {
      userId: user.id,
      totpSecret: base32Encode(generateTotpSecret()),
      recoveryCodes: encodeRecoveryCodes([]),
      enabledAt: Temporal.Now.instant(),
      lastUsedAt: null,
    },
    user,
    tdb,
  );
  if (!result.isSuccess) throw new Error(`seedEnabledMfa failed: ${result.error.code}`);
}

describe("auth-mfa handlers — ctx.redis unset", () => {
  test("verify: fails closed with internal_error instead of skipping the brute-force cap/burn", async () => {
    const user = createTestUser({ tenantId: TENANT_ID });
    const { token } = signMfaChallengeToken(
      { userId: user.id, tenantId: TENANT_ID },
      5,
      CHALLENGE_TOKEN_SECRET,
    );

    const err = await stack.http.writeErr(
      AuthMfaHandlers.verify,
      { challengeToken: token, code: "123456" },
      ANONYMOUS_USER,
    );
    expect(err.httpStatus).toBeGreaterThanOrEqual(500);
    expect(err.code).toBe("internal_error");
    expect(err.message).toContain("requires ctx.services.redis");
  });

  test("enable-confirm-preauth: fails closed with internal_error instead of skipping the brute-force cap/burn", async () => {
    const user = createTestUser({ tenantId: TENANT_ID });
    const { token } = signMfaSetupToken(
      {
        userId: user.id,
        tenantId: TENANT_ID,
        totpSecretBase32: base32Encode(generateTotpSecret()),
        recoveryCodeHashes: [],
      },
      5,
      SETUP_TOKEN_SECRET,
    );

    const err = await stack.http.writeErr(
      AuthMfaHandlers.enableConfirmPreauth,
      { setupToken: token, code: "123456" },
      ANONYMOUS_USER,
    );
    expect(err.httpStatus).toBeGreaterThanOrEqual(500);
    expect(err.code).toBe("internal_error");
    expect(err.message).toContain("requires ctx.services.redis");
  });

  test("enable-confirm: fails closed with internal_error instead of skipping the single-use burn", async () => {
    const user = createTestUser({ tenantId: TENANT_ID });
    const { token } = signMfaSetupToken(
      {
        userId: user.id,
        totpSecretBase32: base32Encode(generateTotpSecret()),
        recoveryCodeHashes: [],
      },
      5,
      SETUP_TOKEN_SECRET,
    );

    const err = await stack.http.writeErr(
      AuthMfaHandlers.enableConfirm,
      { setupToken: token, code: "123456" },
      user,
    );
    expect(err.httpStatus).toBeGreaterThanOrEqual(500);
    expect(err.code).toBe("internal_error");
    expect(err.message).toContain("requires ctx.services.redis");
  });

  // disable/regenerate-recovery used to keep the
  // old two-factor-authenticate-then-verify flow working even without
  // ctx.services.redis (verifyMfaFactor's replay-burn silently no-ops), so an
  // observed TOTP code could be replayed within the ±1-step window against
  // a session-authed route — unlike verify/enable-confirm-preauth, no
  // guest-token expiry limits the attack window.
  test("disable: fails closed with internal_error instead of skipping TOTP replay protection", async () => {
    const user = createTestUser({ id: 501, tenantId: TENANT_ID });
    await seedEnabledMfa(user);

    const err = await stack.http.writeErr(AuthMfaHandlers.disable, { code: "123456" }, user);
    expect(err.httpStatus).toBeGreaterThanOrEqual(500);
    expect(err.code).toBe("internal_error");
    expect(err.message).toContain("requires ctx.services.redis");
  });

  test("regenerate-recovery: fails closed with internal_error instead of skipping TOTP replay protection", async () => {
    const user = createTestUser({ id: 502, tenantId: TENANT_ID });
    await seedEnabledMfa(user);

    const err = await stack.http.writeErr(
      AuthMfaHandlers.regenerateRecovery,
      { code: "123456" },
      user,
    );
    expect(err.httpStatus).toBeGreaterThanOrEqual(500);
    expect(err.code).toBe("internal_error");
    expect(err.message).toContain("requires ctx.services.redis");
  });
});
