import { defineWriteHandler } from "@cosmicdrift/kumiko-framework/engine";
import * as z from "zod";
import type { AuthPasskeyFeatureOptions } from "../config.ts";
import { passkeyConfirmCodeStore } from "../confirm-code.ts";
import { passkeyEmailNotVerified, passkeyReauthRequired } from "../errors.ts";
import { sendPasskeyConfirmCode } from "../passkey-added-mail.ts";
import { confirmsByMailCode, loadReauthRow, recipientAddress } from "../reauth.ts";
import { passkeyRedisMissing } from "./redis-required.ts";

export function createRegisterCodeRequestHandler(config: AuthPasskeyFeatureOptions) {
  return defineWriteHandler({
    name: "register-code-request",
    systemScope: true,
    schema: z.object({}),
    rateLimit: { per: "user+handler", limit: 3, windowSeconds: 900 },
    escapeHatch: {
      grants: ["systemIdentity", "unsafeRaw"],
      reason:
        "Reads the caller's own passwordHash and address (privileged-only fields) via " +
        "ctx.dispatch.queryAs(SYSTEM, user:findForAuth) to mail the confirmation code to the owner " +
        "only when no password or second factor exists, and reads the MFA enrollment of the caller " +
        "via the mfaVerifier callback.",
    },
    access: {
      openToAll: {
        reason:
          "each signed-in user asks for a code to the own confirmed address only, to confirm adding " +
          "a passkey to the own account",
        personalData: "tenant-members",
      },
    },
    description:
      "Mails a 6-digit code to the signed-in user's confirmed address so that an account without a password and without a second factor can confirm adding a passkey; refused for accounts that confirm with a password or second-factor code.",
    agent: { expose: false },
    handler: async (event, ctx) => {
      if (!ctx.services.redis) return passkeyRedisMissing("register-code-request");
      const me = await loadReauthRow(ctx, event.user);
      if (!me) return passkeyReauthRequired();
      if (!me.emailVerified) return passkeyEmailNotVerified();
      if (!(await confirmsByMailCode(config, ctx, event.user, me))) return passkeyReauthRequired();
      const email = await recipientAddress(me);
      if (email === null) return passkeyReauthRequired();

      const issued = await passkeyConfirmCodeStore.issue(ctx.services.redis, event.user.id);
      await sendPasskeyConfirmCode(ctx, { email, code: issued.code, userLocale: me.locale });
      return { isSuccess: true, data: { requestId: issued.requestId } };
    },
  });
}
