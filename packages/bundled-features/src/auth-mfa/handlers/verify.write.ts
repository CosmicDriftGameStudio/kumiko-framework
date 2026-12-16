import { createEventStoreExecutor } from "@cosmicdrift/kumiko-framework/db";
import { defineWriteHandler, type SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import { InternalError, writeFailure } from "@cosmicdrift/kumiko-framework/errors";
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
  tooManyAttempts,
} from "../errors.ts";
import { verifyMfaChallengeToken } from "../mfa-challenge-token.ts";
import {
  clearMfaVerifyAttempts,
  getMfaVerifyLockoutState,
  recordFailedMfaVerifyAttempt,
} from "../mfa-verify-attempts.ts";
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
      if (
        await credentialsChangedSince(
          ctx.services.redis,
          verified.payload.userId,
          verified.issuedAtMs,
        )
      ) {
        return invalidChallengeToken();
      }
      const { userId, tenantId, signInMethod } = verified.payload;

      // Fail closed, matching enable-confirm-preauth.write.ts:
      // this route sits behind a challenge token from a successful login,
      // but its own secret is still just a short TOTP/recovery code —
      // silently skipping the brute-force cap and single-use burn when
      // ctx.services.redis is absent would let a stolen challenge token be guessed
      // against unboundedly, and let a recovery code be replayed via a
      // reissued challenge (mfa-verify-attempts.ts's counter is deliberately
      // NOT reset by reissuance, precisely to survive this).
      if (!ctx.services.redis) {
        return writeFailure(
          new InternalError({
            message:
              "verify (mfa) requires ctx.services.redis for the brute-force cap and single-use burn",
          }),
        );
      }

      // Per-account brute-force cap — survives challenge-token reissuance
      // on purpose (see mfa-verify-attempts.ts header). Checked BEFORE the
      // TOTP/recovery verify so a locked account can't be guessed against.
      const state = await getMfaVerifyLockoutState(ctx.services.redis, userId);
      if (state?.lockedUntil !== null && state?.lockedUntil !== undefined) {
        const now = Date.now();
        if (state.lockedUntil > now) {
          const retryAfterSeconds = Math.max(1, Math.ceil((state.lockedUntil - now) / 1000));
          return tooManyAttempts(retryAfterSeconds);
        }
      }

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
      const isEmailChallenge = verified.payload.method === "email";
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
        verify = await verifyMfaFactor(row, event.payload.code, {
          redis: ctx.services.redis,
          userId,
        });
      } else if (verified.payload.requestId !== undefined) {
        const mailed = await mfaEmailChallengeCodes.verify(
          ctx.services.redis,
          verified.payload.requestId,
          event.payload.code,
        );
        if (!mailed.ok && mailed.reason === "expired") return emailCodeExpired();
        if (mailed.ok && mailed.subject === userId) verify = { ok: true, method: "email" };
      }
      if (!verify.ok) {
        await recordFailedMfaVerifyAttempt(ctx.services.redis, userId, maxAttempts, lockoutMinutes);
        return isEmailChallenge ? invalidEmailCode() : invalidTotpCode();
      }

      // Burn the challenge token only after a successful code check — a
      // still-failing attempt (wrong code) must not consume it, so a
      // fat-fingered retry on the same token still works. The TOTP-counter
      // burn inside verifyMfaFactor already rejects an exact-duplicate
      // replay (same token + same code) with invalid_totp_code before this
      // is reached, so this burn only needs to guard a DIFFERENT code
      // (recovery, or a still-valid-but-not-yet-burned TOTP step) reused
      // against the same challenge token.
      const burnResult = await burnToken(
        ctx.services.redis,
        "mfa-challenge",
        userId,
        verified.expiresAtMs,
      );
      if (burnResult === "already-used") return invalidChallengeToken();

      // Recovery-code use consumes the code — persist the reduced hash-list
      // immediately so it can't be replayed. Without this a recovery code
      // would work forever instead of being single-use.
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

      await clearMfaVerifyAttempts(ctx.services.redis, userId);

      // Re-derive the full session the way login.write.ts would have, for
      // the SAME tenant the challenge token already committed to (no
      // "pick a tenant" step here — that already happened at login time).
      // Status + membership re-check as in login.write.ts. Deliberately NOT
      // re-checking strictEmailVerification: MfaVerifyOptions has no such flag.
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
