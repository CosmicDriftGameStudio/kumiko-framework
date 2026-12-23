import { createEventStoreExecutor } from "@cosmicdrift/kumiko-framework/db";
import { defineWriteHandler, type SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import * as z from "zod";
import { burnToken, credentialsChangedSince, mintAuthSession } from "../../shared/index.ts";
import { findUserMfaEmailRow, findUserMfaRow } from "../db/queries.ts";
import { mfaEmailChallengeCodes } from "../email-factor.ts";
import {
  emailCodeExpired,
  invalidChallengeToken,
  invalidEmailCode,
  invalidTotpCode,
} from "../errors.ts";
import { lockoutFailure, redisMissing } from "../handler-steps.ts";
import { verifyMfaChallengeToken } from "../mfa-challenge-token.ts";
import { clearMfaVerifyAttempts, recordFailedMfaVerifyAttempt } from "../mfa-verify-attempts.ts";
import { resolveSessionSeed } from "../resolve-session-seed.ts";
import { encodeRecoveryCodes, userMfaEntity, userMfaTable } from "../schema/user-mfa.ts";
import { userMfaEmailEntity, userMfaEmailTable } from "../schema/user-mfa-email.ts";
import { type MfaFactorVerifyResult, verifyMfaFactor } from "../verify-factor.ts";
import { MFA_VERIFY_LOCKOUT_MINUTES, MFA_VERIFY_MAX_ATTEMPTS } from "../web/constants.ts";

export type MfaVerifyOptions = {
  // Must match the secret the login handler signs mfa-challenge tokens
  // with — distinct from setupTokenSecret (different token purpose).
  readonly challengeTokenSecret: string;
  readonly maxAttempts?: number;
  readonly lockoutMinutes?: number;
};

const executor = createEventStoreExecutor(userMfaTable, userMfaEntity, {
  entityName: "user-mfa",
});

const emailExecutor = createEventStoreExecutor(userMfaEmailTable, userMfaEmailEntity, {
  entityName: "user-mfa-email",
});

// Completes the two-step login. Runs pre-session (dispatched by the
// framework's /auth/mfa/verify route with the anonymous identity, same as
// login.write.ts) — everything it needs (which user, which tenant) comes
// from the challenge token, not from an authenticated caller.
export function createMfaVerifyHandler(opts: MfaVerifyOptions) {
  const maxAttempts = opts.maxAttempts ?? MFA_VERIFY_MAX_ATTEMPTS;
  const lockoutMinutes = opts.lockoutMinutes ?? MFA_VERIFY_LOCKOUT_MINUTES;

  return defineWriteHandler({
    name: "verify",
    schema: z.object({ challengeToken: z.string().min(1), code: z.string().min(6).max(9) }),
    access: { roles: ["anonymous"], personalData: "public-intake" },
    rateLimit: { per: "ip+handler", limit: 20, windowSeconds: 60 },
    escapeHatch: {
      grants: ["systemIdentity", "unsafeRaw"],
      reason:
        "Pre-auth MFA step has no session yet — re-derives it via ctx.dispatch.queryAs(SYSTEM, " +
        "user:findForAuth) and ctx.auth.resolveActiveMembership for the user the challenge token names. " +
        "Also reads the MFA enrollment of the tenant named in the signed login/setup token, not the " +
        "guest dispatch tenant.",
    },
    // Payload carries the TOTP/recovery code and the challenge token.
    agent: { expose: false },
    description:
      "Finishes a two-step sign-in by checking a TOTP or recovery code against the challenge token that login handed back, under a per-account attempt cap, and derives the resulting session.",
    handler: async (event, ctx) => {
      const verified = verifyMfaChallengeToken(
        event.payload.challengeToken,
        opts.challengeTokenSecret,
      );
      if (!verified.ok) return invalidChallengeToken();
      const { redis } = ctx.services;
      const { payload, issuedAtMs } = verified;
      if (await credentialsChangedSince(redis, payload.userId, issuedAtMs)) {
        return invalidChallengeToken();
      }
      const { userId, tenantId, signInMethod } = payload;

      // A login stands before this route, but its own secret is still a short code: without the cap
      // and the burn a stolen challenge token could be guessed at, or a recovery code replayed.
      if (!redis) {
        return redisMissing(
          "verify (mfa) requires ctx.services.redis for the brute-force cap and single-use burn",
        );
      }

      const locked = await lockoutFailure(redis, userId);
      if (locked) return locked;

      // "system" mode: this handler runs with a guest identity whose own
      // tenantId is meaningless here — the challenge token is the source
      // of truth for which tenant's row to read.
      const scopedDb = createTenantDb({
        db: ctx.db.unsafeRawAllTenants(),
        tenantId,
        mode: "system",
        reason: "MFA challenge has no session, the tenant comes from the verified challenge token",
      });
      const scopedUser: SessionUser = { id: userId, tenantId, roles: ["User"] };
      const isEmailChallenge = payload.method === "email";
      const row = isEmailChallenge ? null : await findUserMfaRow(scopedDb, scopedUser);
      const emailRow = isEmailChallenge ? await findUserMfaEmailRow(scopedDb, scopedUser) : null;
      // MFA got disabled between login and verify (race, or a stale
      // challenge token from before a disable) — same generic error as a
      // bad code, no detail leak about account state.
      if (!row && !emailRow) return invalidChallengeToken();

      let verify: MfaFactorVerifyResult | { readonly ok: true; readonly method: "email" } = {
        ok: false,
      };
      if (row) {
        verify = await verifyMfaFactor(row, event.payload.code, { redis, userId });
      } else if (payload.requestId !== undefined) {
        const mailed = await mfaEmailChallengeCodes.verify(
          redis,
          payload.requestId,
          event.payload.code,
        );
        if (!mailed.ok && mailed.reason === "expired") return emailCodeExpired();
        if (mailed.ok && mailed.subject === userId) verify = { ok: true, method: "email" };
      }
      if (!verify.ok) {
        await recordFailedMfaVerifyAttempt(redis, userId, maxAttempts, lockoutMinutes);
        return isEmailChallenge ? invalidEmailCode() : invalidTotpCode();
      }

      // Only after a correct code, so a mistyped one can be retried on the same token.
      const burnResult = await burnToken(redis, "mfa-challenge", userId, verified.expiresAtMs);
      if (burnResult === "already-used") return invalidChallengeToken();

      // A recovery code is single-use: store the list without it.
      if (verify.method === "recovery" && row) {
        const updateResult = await executor.update(
          {
            id: row.id,
            version: row.version,
            changes: { recoveryCodes: encodeRecoveryCodes(verify.remainingHashes) },
          },
          scopedUser,
          scopedDb,
        );
        if (!updateResult.isSuccess) return updateResult;
      }

      if (verify.method === "email" && emailRow) {
        const touched = await emailExecutor.update(
          {
            id: emailRow.id,
            version: emailRow.version,
            changes: { lastUsedAt: Temporal.Now.instant() },
          },
          scopedUser,
          scopedDb,
        );
        if (!touched.isSuccess) return touched;
      }

      await clearMfaVerifyAttempts(redis, userId);

      // Account status and membership may have changed since the password step. Deliberately not
      // re-checked: strictEmailVerification, MfaVerifyOptions has no such flag.
      const seed = await resolveSessionSeed(ctx, userId, tenantId);
      if (seed === null) return invalidChallengeToken();
      const session = await mintAuthSession(ctx, seed);

      return {
        isSuccess: true,
        data: {
          kind: "mfa-verify-success",
          session,
          ...(signInMethod !== undefined && { signInMethod }),
        },
      };
    },
  });
}
