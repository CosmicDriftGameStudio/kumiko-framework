import { defineWriteHandler } from "@cosmicdrift/kumiko-framework/engine";
import { InternalError, writeFailure } from "@cosmicdrift/kumiko-framework/errors";
import { isPlainObject } from "@cosmicdrift/kumiko-types/type-guards";
import * as z from "zod";
import { UserQueries } from "../../user/index.ts";
import { findActiveMfaFactor } from "../db/queries.ts";
import { sendMfaEmailCode } from "../email-code-mail.ts";
import { maskEmailAddress, mfaEmailEnrollCodes } from "../email-factor.ts";
import { mfaAlreadyEnabled, mfaOtherFactorActive, noEmailAddress } from "../errors.ts";

function accountEmailOf(me: unknown): string | null {
  if (!isPlainObject(me)) return null;
  const email = me["email"];
  return typeof email === "string" && email.includes("@") ? email : null;
}

export function createEnableEmailStartHandler(opts: { readonly issuer: string }) {
  return defineWriteHandler({
    name: "enable-email-start",
    schema: z.object({}),
    rateLimit: { per: "user+handler", limit: 5, windowSeconds: 300 },
    access: {
      openToAll: {
        reason:
          "each signed-in user may begin e-mail factor enrollment for their own account only; " +
          "the code goes to the caller's own account address and nothing is stored until confirm",
      },
    },
    description:
      "Begins e-mail code two-factor enrollment for the signed-in user by mailing a 6-digit code to the account address and returning the requestId plus the masked address; refuses while another factor is on.",
    agent: { expose: false },
    handler: async (event, ctx) => {
      if (!ctx.services.redis) {
        return writeFailure(
          new InternalError({ message: "enable-email-start requires ctx.services.redis" }),
        );
      }
      const active = await findActiveMfaFactor(ctx.db, event.user);
      if (active === "totp") return mfaOtherFactorActive();
      if (active === "email") return mfaAlreadyEnabled();

      const email = accountEmailOf(await ctx.dispatch.queryAs(event.user, UserQueries.me, {}));
      if (email === null) return noEmailAddress();

      const issued = await mfaEmailEnrollCodes.issue(ctx.services.redis, event.user.id);
      await sendMfaEmailCode(ctx, {
        email,
        code: issued.code,
        appName: opts.issuer,
        userLocale: event.user.locale,
        purpose: "setup",
      });
      return {
        isSuccess: true,
        data: { requestId: issued.requestId, maskedEmail: maskEmailAddress(email) },
      };
    },
  });
}
