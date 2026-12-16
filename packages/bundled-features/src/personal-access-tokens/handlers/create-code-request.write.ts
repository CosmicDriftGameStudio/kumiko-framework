import { defineWriteHandler } from "@cosmicdrift/kumiko-framework/engine";
import * as z from "zod";
import { type ReauthMfaVerifier, refuseTokenSession, unprocessable } from "../../shared/index.ts";
import { loadPatAccountRow, patCodeRecipient, secondFactorOf } from "../account.ts";
import { patCreateCodeStore } from "../create-code.ts";
import { sendPatCreateCode } from "../create-code-mail.ts";
import { PatErrors } from "../web/constants.ts";

function reauthFailed() {
  return unprocessable(PatErrors.reauthRequired, "errors.reauthRequired");
}

export function createPatCreateCodeRequestHandler(mfaVerifier: ReauthMfaVerifier | undefined) {
  return defineWriteHandler({
    name: "create-code-request",
    schema: z.object({}),
    rateLimit: { per: "user+handler", limit: 3, windowSeconds: 900 },
    escapeHatch: {
      grants: ["systemIdentity", "unsafeRaw"],
      reason:
        "Reads the caller's own address (privileged-only field) via ctx.dispatch.queryAs(SYSTEM, " +
        "user:findForAuth) to mail the confirmation code to the owner only, and reads the MFA " +
        "enrollment of the caller via the mfaVerifier callback.",
    },
    access: {
      openToAll: {
        reason:
          "each signed-in user asks for a code to the own confirmed address only, to confirm creating " +
          "an access token for the own account",
        personalData: "tenant-members",
      },
    },
    description:
      "Mails a 6-digit code to the signed-in user's confirmed address so that an account whose second factor is a code by e-mail can confirm creating an access token; refused for every other account.",
    agent: { expose: false },
    handler: async (event, ctx) => {
      refuseTokenSession(event.user);
      if (!ctx.notify || !ctx.services.redis) {
        return unprocessable(PatErrors.reauthCodeUnsupported, "pat.errors.reauthCodeUnsupported");
      }
      if ((await secondFactorOf(mfaVerifier, ctx, event.user)) !== "email") return reauthFailed();
      const me = await loadPatAccountRow(ctx, event.user);
      if (!me) return reauthFailed();
      // change-email needs only the password and leaves the new address unverified: mailing the code
      // there would hand the second factor to whoever holds the session and the password.
      if (!me.emailVerified) {
        return unprocessable(PatErrors.emailNotVerified, "pat.errors.emailNotVerified");
      }
      const email = await patCodeRecipient(me);
      if (email === null) return reauthFailed();

      const issued = await patCreateCodeStore.issue(ctx.services.redis, event.user.id);
      await sendPatCreateCode(ctx, { email, code: issued.code, userLocale: me.locale });
      return { isSuccess: true, data: { requestId: issued.requestId } };
    },
  });
}
