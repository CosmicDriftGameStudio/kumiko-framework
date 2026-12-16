import { defineWriteHandler } from "@cosmicdrift/kumiko-framework/engine";
import { UnprocessableError, writeFailure } from "@cosmicdrift/kumiko-framework/errors";
import * as z from "zod";
import { consumePendingEmailChange } from "../../shared/index.ts";
import { invalidVerificationToken } from "../errors.ts";
import { verifyVerificationToken } from "../verification-token.ts";
import { AuthErrors } from "../web/constants.ts";
import { applyConfirmedEmailChange, runConfirmTokenFlow } from "./confirm-token-flow.ts";

export type VerifyEmailOptions = {
  readonly hmacSecret: string;
};

const VerifyEmailSchema = z.object({
  token: z.string().min(1),
});

export type VerifyEmailData =
  | { readonly kind: "verified" }
  | { readonly kind: "already-verified" }
  | { readonly kind: "email-changed" };

// Sets user.emailVerified = true on a valid token. Idempotent via the
// `alreadyDone` short-circuit — when the row already reads verified
// (reached through another flow), we skip the write but keep the burn
// so replays still see invalid_verification_token on the burn check.
// Sessions are NOT revoked on verification — no security reason to
// nuke active logins when a user finally confirms their address.
export function createVerifyEmailHandler(opts: VerifyEmailOptions) {
  return defineWriteHandler<"verify-email", typeof VerifyEmailSchema, VerifyEmailData>({
    name: "verify-email",
    schema: VerifyEmailSchema,
    // public-intake: an address-change link writes the confirmed address without a session.
    access: { roles: ["anonymous"], personalData: "public-intake" },
    rateLimit: { per: "ip+handler", limit: 20, windowSeconds: 60 },
    escapeHatch: {
      grants: ["systemIdentity"],
      reason:
        "Anonymous token holder has no session — the handler loads and updates the " +
        "target user via ctx.dispatch.writeAs(SYSTEM, user:update) to set emailVerified; a link " +
        "from request-email-change also sets the confirmed new address.",
    },
    agent: { expose: false },
    handler: async (event, ctx) => {
      if (!opts.hmacSecret) {
        return writeFailure(
          new UnprocessableError(AuthErrors.verificationNotConfigured, {
            i18nKey: "auth.errors.verificationNotConfigured",
          }),
        );
      }

      // Both links lead to the same page and route, so the token itself tells them apart.
      const emailChange = ctx.services.redis
        ? await consumePendingEmailChange(
            ctx.services.redis,
            event.payload.token,
            ctx.tz.now().epochMilliseconds,
          )
        : null;
      if (emailChange !== null) {
        return applyConfirmedEmailChange<VerifyEmailData>(ctx, emailChange, {
          invalidToken: invalidVerificationToken,
          successData: { kind: "email-changed" },
        });
      }

      const verify = verifyVerificationToken(event.payload.token, opts.hmacSecret);
      if (!verify.ok) return invalidVerificationToken();

      return runConfirmTokenFlow<VerifyEmailData>(ctx, verify.userId, verify.expiresAtMs, {
        purpose: "verify",
        redisRequiredMessage:
          "email-verification requires ctx.services.redis to enforce token single-use",
        invalidToken: invalidVerificationToken,
        buildChanges: async () => ({ emailVerified: true }),
        successData: { kind: "verified" },
        alreadyDone: {
          check: (me) => me.emailVerified === true,
          data: { kind: "already-verified" },
        },
      });
    },
  });
}
