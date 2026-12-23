import { createEventStoreExecutor } from "@cosmicdrift/kumiko-framework/db";
import {
  buildSessionRoles,
  createSystemUser,
  defineWriteHandler,
  type SessionUser,
} from "@cosmicdrift/kumiko-framework/engine";
import { InternalError, writeFailure } from "@cosmicdrift/kumiko-framework/errors";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import { parseRoles } from "@cosmicdrift/kumiko-framework/utils";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import * as z from "zod";
import { revokeAllUserCredentials } from "../../auth-foundation/index.ts";
import { burnToken, credentialsChangedSince, mintAuthSession } from "../../shared/index.ts";
import { isPrincipalBlockedForNewAuth, UserQueries } from "../../user/index.ts";
import { base32Decode } from "../base32.ts";
import { MFA_CREDENTIAL_REVOKE_REASON } from "../credential-revoke-reason.ts";
import { findUserMfaEmailRow, findUserMfaRow } from "../db/queries.ts";
import {
  enrollmentFailure,
  invalidSetupToken,
  invalidTotpCode,
  mfaAlreadyEnabled,
  mfaOtherFactorActive,
  tooManyAttempts,
} from "../errors.ts";
import { verifyMfaEmailSetupToken } from "../mfa-email-setup-token.ts";
import { verifyMfaSetupToken } from "../mfa-setup-token.ts";
import {
  clearMfaVerifyAttempts,
  getMfaVerifyLockoutState,
  recordFailedMfaVerifyAttempt,
} from "../mfa-verify-attempts.ts";
import { encodeRecoveryCodes, userMfaEntity, userMfaTable } from "../schema/user-mfa.ts";
import { verifyTotp } from "../totp.ts";
import { MFA_VERIFY_LOCKOUT_MINUTES, MFA_VERIFY_MAX_ATTEMPTS } from "../web/constants.ts";
import { confirmEmailEnrollmentPreauth } from "./enable-email-preauth.write.ts";

export type EnableConfirmPreauthOptions = {
  // Must match the secret enable-start-preauth.write.ts signs setupTokens
  // with — same secret + format as the session-authed enable-confirm.
  readonly setupTokenSecret: string;
  readonly maxAttempts?: number;
  readonly lockoutMinutes?: number;
};

const executor = createEventStoreExecutor(userMfaTable, userMfaEntity, {
  entityName: "user-mfa",
});

// Pre-auth twin of enable-confirm.write.ts: identity comes from the
// verified setupToken (minted by enable-start-preauth.write.ts), not from
// event.user — there is no session yet. Combines enable-confirm's
// enrollment-completion logic with verify.write.ts's session-derivation
// (membership lookup, status re-check, buildSessionRoles) since this IS
// the completion of the blocked login, not just an enrollment step — a
// successful call here logs the user in.
export function createEnableConfirmPreauthHandler(opts: EnableConfirmPreauthOptions) {
  const maxAttempts = opts.maxAttempts ?? MFA_VERIFY_MAX_ATTEMPTS;
  const lockoutMinutes = opts.lockoutMinutes ?? MFA_VERIFY_LOCKOUT_MINUTES;

  return defineWriteHandler({
    name: "enable-confirm-preauth",
    schema: z.object({
      setupToken: z.string().min(1),
      code: z.string().length(6),
    }),
    access: { roles: ["anonymous"], personalData: "public-intake" },
    rateLimit: { per: "ip+handler", limit: 20, windowSeconds: 60 },
    escapeHatch: {
      grants: ["systemIdentity", "unsafeRaw"],
      reason:
        "Pre-auth MFA enrollment step has no session yet — re-checks status via ctx.dispatch.queryAs(SYSTEM, " +
        "user:findForAuth) and membership via ctx.auth.resolveActiveMembership for the setup token's user. " +
        "Also reads the MFA enrollment of the tenant named in the signed login/setup token, not the " +
        "guest dispatch tenant. On success " +
        MFA_CREDENTIAL_REVOKE_REASON,
    },
    description:
      "Completes the enrollment that unblocks a sign-in forced into two-factor setup: verifies the code against the pre-auth setup token, stores the factor and derives the session the blocked login never got.",
    // Payload carries the pre-auth setup token and the TOTP code; the call mints a session.
    agent: { expose: false },
    handler: async (event, ctx) => {
      // The e-mail factor's setup token shares this route (see mfa-email-setup-token.ts).
      const emailSetup = verifyMfaEmailSetupToken(event.payload.setupToken, opts.setupTokenSecret);
      if (emailSetup.ok) {
        if (
          await credentialsChangedSince(
            ctx.services.redis,
            emailSetup.payload.userId,
            emailSetup.issuedAtMs,
            emailSetup.payload.claimId,
          )
        ) {
          return invalidSetupToken();
        }
        return confirmEmailEnrollmentPreauth(ctx, emailSetup.payload, event.payload.code);
      }

      const verify = verifyMfaSetupToken(event.payload.setupToken, opts.setupTokenSecret);
      if (!verify.ok) return invalidSetupToken();
      // A setupToken minted for the session-authed enable-start never
      // carries tenantId (see mfa-setup-token.ts) — reject it here rather
      // than falling back to a guest tenant, that token was never meant to
      // reach this pre-auth endpoint.
      const { userId, tenantId, signInMethod } = verify.payload;
      if (tenantId === undefined) return invalidSetupToken();
      if (
        await credentialsChangedSince(
          ctx.services.redis,
          userId,
          verify.issuedAtMs,
          verify.payload.claimId,
        )
      ) {
        return invalidSetupToken();
      }

      // Fail closed: unlike verify.write.ts/enable-confirm.write.ts, this
      // endpoint has NO gate before it (access: { roles: ["anonymous"] }, no JWT,
      // no prior challenge-token from a successful login) — its only secret
      // is a 6-digit TOTP code. Silently skipping the brute-force cap and
      // single-use burn when ctx.services.redis is absent would let the setup token
      // be guessed against unboundedly until its TTL expires. The route's
      // IP rate limiter is not a substitute: it's IP-scoped and resets on
      // every success.
      if (!ctx.services.redis) {
        return writeFailure(
          new InternalError({
            message:
              "enable-confirm-preauth requires ctx.services.redis for the brute-force cap and single-use burn",
          }),
        );
      }

      // Same guessing surface as /auth/mfa/verify (a short TOTP code) and
      // the same per-userId cap — deliberately shared counter, see
      // mfa-verify-attempts.ts.
      const state = await getMfaVerifyLockoutState(ctx.services.redis, userId);
      if (state?.lockedUntil !== null && state?.lockedUntil !== undefined) {
        const now = Date.now();
        if (state.lockedUntil > now) {
          const retryAfterSeconds = Math.max(1, Math.ceil((state.lockedUntil - now) / 1000));
          return tooManyAttempts(retryAfterSeconds);
        }
      }

      const secret = base32Decode(verify.payload.totpSecretBase32);
      if (verifyTotp(secret, event.payload.code) === false) {
        await recordFailedMfaVerifyAttempt(ctx.services.redis, userId, maxAttempts, lockoutMinutes);
        return invalidTotpCode();
      }

      // Burn the setup token on the first successful confirm — same
      // single-use guarantee as enable-confirm.write.ts.
      const burnResult = await burnToken(
        ctx.services.redis,
        "mfa-setup",
        userId,
        verify.expiresAtMs,
      );
      if (burnResult === "already-used") return invalidSetupToken();

      // "system" mode: no session exists yet, tenantId comes from the
      // verified token, mirroring enable-start-preauth.write.ts.
      const scopedDb = createTenantDb({
        db: ctx.db.unsafeRawAllTenants(),
        tenantId,
        mode: "system",
        reason: "pre-auth MFA setup has no session, the tenant comes from the verified setup token",
      });
      const scopedUser: SessionUser = { id: userId, tenantId, roles: ["User"] };
      const existing = await findUserMfaRow(scopedDb, scopedUser);
      if (existing) return mfaAlreadyEnabled();
      if (await findUserMfaEmailRow(scopedDb, scopedUser)) {
        return mfaOtherFactorActive();
      }

      // Status + membership must be verified BEFORE the entity-write below —
      // an admin can restrict/delete the account or revoke its tenant
      // membership in the window between preauth-enable-start and
      // preauth-confirm (up to MFA_SETUP_TOKEN_TTL_MINUTES). Checking after
      // the write left two irreversible side effects behind an
      // already-signed, non-forgeable setupToken that then just returns
      // invalidSetupToken(): the MFA row persisted and (formerly) all other
      // sessions revoked — with mfaAlreadyEnabled() blocking any
      // re-enrollment until an operator manually disables MFA. NOT fixed by
      // this ordering: burnToken() above still runs before this check, so a
      // mid-flight restricted/deleted user still burns their setup token
      // — moving the burn later would need care around the
      // existing userId-unique-constraint backstop between the
      // `existing` check above and executor.create() below.
      const systemUser = createSystemUser(tenantId, ["SystemAdmin"]);
      const userRow = (await ctx.dispatch.queryAs(systemUser, UserQueries.findForAuth, {
        id: userId,
      })) as {
        roles?: string | null;
        status?: string;
        timezone?: string | null;
        locale?: string | null;
      } | null; // @cast-boundary engine-payload

      if (!userRow || isPrincipalBlockedForNewAuth(userRow.status)) return invalidSetupToken();

      const globalRoles = parseRoles(userRow.roles ?? null);

      const active = await ctx.auth.resolveActiveMembership(userId, tenantId);
      if (active.kind === "rejected") return invalidSetupToken();

      const result = await executor.create(
        {
          userId,
          totpSecret: verify.payload.totpSecretBase32,
          recoveryCodes: encodeRecoveryCodes(verify.payload.recoveryCodeHashes),
          enabledAt: Temporal.Now.instant(),
          lastUsedAt: null,
        },
        scopedUser,
        scopedDb,
      );
      if (!result.isSuccess) return enrollmentFailure(result);

      // ctx.services.redis is guaranteed by the fail-closed check above.
      await clearMfaVerifyAttempts(ctx.services.redis, userId);

      // Re-derive the full session the way verify.write.ts does — the
      // setupToken only proves "password + new TOTP secret", not roles;
      // roles come from the membership lookup above, same as every other
      // login-completing handler.
      // buildSessionRoles calls stripForbiddenMembershipRoles to strip reserved
      // roles from the membership portion (globalRoles keeps SystemAdmin) —
      // read-time backstop against a rebuild-resurrected role, same as
      // verify.write.ts.
      const mergedRoles = buildSessionRoles(globalRoles, active.membership.roles);

      const session = await mintAuthSession(ctx, {
        userId,
        tenantId,
        roles: mergedRoles,
        timezone: userRow.timezone,
        locale: userRow.locale,
      });

      // Last step before returning success: every gate above (status,
      // membership, entity-write) has passed, so this is the point of no
      // return anyway — revoking here instead of right after the write
      // means a rejected confirm never touches the user's other sessions.
      // No currentSid to exclude — this is the first session for this
      // login, not a follow-up on an already-running one.
      await revokeAllUserCredentials(ctx.registry, ctx.db.unsafeRawAllTenants(), userId, {
        redis: ctx.services.redis,
        afterCommit: ctx.lifecycle.afterCommit,
      });

      return {
        isSuccess: true,
        data: {
          kind: "mfa-preauth-confirm-success",
          session,
          ...(signInMethod !== undefined && { signInMethod }),
        },
      };
    },
  });
}
