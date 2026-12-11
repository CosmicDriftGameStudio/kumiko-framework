import { defineQueryHandler } from "@cosmicdrift/kumiko-framework/engine";
import * as z from "zod";
import type { AuthPasskeyFeatureOptions } from "../config.ts";
import { confirmsByMailCode, loadReauthRow, reauthMfaVerifier } from "../reauth.ts";

// Which proofs the passkey panel has to ask for. Not a security gate: register-verify re-checks everything.
export function createRegisterConfirmationQuery(config: AuthPasskeyFeatureOptions) {
  return defineQueryHandler({
    name: "register-confirmation",
    systemScope: true,
    schema: z.object({}),
    outputSchema: z.object({ password: z.boolean(), mfa: z.boolean(), mailCode: z.boolean() }),
    escapeHatch: {
      grants: ["systemIdentity", "unsafeRaw"],
      reason:
        "Reads whether the caller has a password (privileged-only passwordHash) via " +
        "ctx.dispatch.queryAs(SYSTEM, user:findForAuth) and the caller's MFA enrollment via the " +
        "mfaVerifier callback; only three booleans leave the handler.",
    },
    access: {
      openToAll: {
        reason:
          "each signed-in user learns only which confirmations adding a passkey to the own account asks for",
      },
    },
    description:
      "Tells the calling user whether adding a passkey asks for their password, a second-factor code and/or a code mailed to their address.",
    agent: { expose: false },
    handler: async (query, ctx) => {
      const me = await loadReauthRow(ctx, query.user);
      if (!me) return { password: false, mfa: false, mailCode: false };
      const mfaVerifier = reauthMfaVerifier(config);
      const mfa = mfaVerifier
        ? await mfaVerifier(ctx, query.user.id, query.user.tenantId, undefined)
        : { enrolled: false, method: undefined };
      return {
        password: me.passwordHash !== null,
        mfa: mfa.enrolled && mfa.method !== "email",
        mailCode: await confirmsByMailCode(config, ctx, query.user, me),
      };
    },
  });
}
