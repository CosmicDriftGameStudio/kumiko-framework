import {
  createSystemUser,
  defineWriteHandler,
  SYSTEM_USER_ID,
} from "@cosmicdrift/kumiko-framework/engine";
import { InternalError, writeFailure } from "@cosmicdrift/kumiko-framework/errors";
import * as z from "zod";
import {
  consumeLoginLink,
  decryptStoredUserEmail,
  type LoginLinkGrant,
  normalizeEmail,
  recipientDigestOf,
} from "../../shared/index.ts";
import type { AuthUserRow } from "../auth-user-row.ts";
import { invalidLoginLink } from "../errors.ts";
import {
  claimAccountForProvenMailbox,
  completeLoginAfterCredentials,
  gateEnforceAccountStatus,
  type LoginHandlerOptions,
} from "./login.write.ts";
import { findAuthUser } from "./token-request-handler.ts";

// The row holds ciphertext under an active KMS, so the digest is compared with the decrypted address.
export async function isBoundToCurrentAddress(
  found: AuthUserRow,
  grant: LoginLinkGrant,
): Promise<boolean> {
  if (!found.email) return false;
  const currentEmail = await decryptStoredUserEmail(found.email, "login-with-link");
  return (
    currentEmail !== null &&
    recipientDigestOf(normalizeEmail(currentEmail)) === grant.recipientDigest
  );
}

export type LoginWithLinkOptions = Pick<LoginHandlerOptions, "mfaStatusChecker">;

// The route is POST /api/auth/session-exchange (method "login-link"): it can only carry a finished
// session, not an MFA challenge. An account with a second factor due is therefore refused like a
// dead link and signs in through the normal login; that is also what lets boot allow this handler
// next to auth-mfa.
export function createLoginWithLinkHandler(opts: LoginWithLinkOptions = {}) {
  return defineWriteHandler({
    name: "login-with-link",
    schema: z.object({ token: z.string().min(1).max(512) }),
    access: { roles: ["anonymous"] },
    // The token has 256 bits, so guessing is hopeless; the IP bucket only bounds probing volume.
    rateLimit: { per: "ip+handler", limit: 20, windowSeconds: 60 },
    escapeHatch: {
      grants: ["systemIdentity", "unsafeRaw"],
      reason:
        "Unauthenticated login has no caller identity yet — it looks up the user row by id via " +
        "ctx.dispatch.queryAs(SYSTEM, ...) and resolves tenant membership before a session exists. " +
        "A link that arrived by mail proves the mailbox, so an unconfirmed account is claimed " +
        "through ctx.dispatch.writeAs(SYSTEM, user:update) and its credentials are revoked on the " +
        "unsafeRaw runner. It also reads the MFA enrollment of the tenant via the mfaStatusChecker " +
        "callback and refuses the link when a second factor is due.",
    },
    // Anonymous credential intake — must never enter an LLM transcript.
    agent: { expose: false, risk: "high" },
    description:
      "Signs a user in with a one-time link from issue-login-link or request-login-link: the token works once and until it expires, the account must be active, and every failure is one generic error.",
    handler: async (event, ctx) => {
      if (!ctx.services.redis) {
        return writeFailure(
          new InternalError({ message: "login-with-link requires ctx.services.redis" }),
        );
      }
      const grant = await consumeLoginLink(
        ctx.services.redis,
        event.payload.token,
        ctx.tz.now().epochMilliseconds,
      );
      if (grant === null) return invalidLoginLink();

      const found = await findAuthUser(ctx, createSystemUser(SYSTEM_USER_ID), { id: grant.userId });
      if (!found || found.isDeleted) return invalidLoginLink();
      if (!gateEnforceAccountStatus(found).ok) return invalidLoginLink();

      // A mailed link is bound to the address it went to; an address change since then kills it.
      if (grant.source === "mailed" && !(await isBoundToCurrentAddress(found, grant))) {
        return invalidLoginLink();
      }

      // The click proves the mailbox, so an unconfirmed account is claimed before the gates:
      // factors a pre-registrant set up must not lock the real owner out (same as login-with-code).
      let startedAtMs = grant.issuedAtMs;
      if (grant.source === "mailed" && found.emailVerified !== true) {
        const claimFailure = await claimAccountForProvenMailbox(ctx, found);
        if (claimFailure !== undefined) return invalidLoginLink();
        // The claim revokes credentials itself; only a revoke from someone else may refuse this login.
        startedAtMs = Date.now();
      }
      const login = await completeLoginAfterCredentials(ctx, opts, found, startedAtMs);
      return login.isSuccess && login.data.kind === "auth-session"
        ? { isSuccess: true as const, data: login.data }
        : invalidLoginLink();
    },
  });
}
