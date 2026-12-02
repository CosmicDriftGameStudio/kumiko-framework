import { defineWriteHandler } from "@cosmicdrift/kumiko-framework/engine";
import { InternalError, writeFailure } from "@cosmicdrift/kumiko-framework/errors";
import { isPlainObject } from "@cosmicdrift/kumiko-types/type-guards";
import * as z from "zod";
import { UserQueries } from "../../user/index.ts";
import { findUserMfaEmailRow } from "../db/queries.ts";
import { sendMfaEmailCode } from "../email-code-mail.ts";
import { maskEmailAddress, mfaEmailDisableCodes } from "../email-factor.ts";
import { mfaNotEnabled, noEmailAddress } from "../errors.ts";

// Password alone must not turn the factor off, so disabling needs a fresh
// mailed code, the same proof the factor itself asks for.
export function createDisableEmailStartHandler(opts: { readonly issuer: string }) {
  return defineWriteHandler({
    name: "disable-email-start",
    schema: z.object({}),
    rateLimit: { per: "user+handler", limit: 5, windowSeconds: 300 },
    access: {
      openToAll: {
        reason:
          "each signed-in user may start turning off their own e-mail factor; the code goes to the caller's own account address",
      },
    },
    description:
      "Starts turning off the caller's e-mail code two-factor factor by mailing a fresh code to the account address and returning the requestId plus the masked address.",
    agent: { expose: false },
    handler: async (event, ctx) => {
      if (!ctx.services.redis) {
        return writeFailure(
          new InternalError({ message: "disable-email-start requires ctx.services.redis" }),
        );
      }
      if (!(await findUserMfaEmailRow(ctx.db, event.user))) return mfaNotEnabled();

      const me: unknown = await ctx.dispatch.queryAs(event.user, UserQueries.me, {});
      const email = isPlainObject(me) ? me["email"] : undefined;
      if (typeof email !== "string" || !email.includes("@")) return noEmailAddress();

      const issued = await mfaEmailDisableCodes.issue(ctx.services.redis, event.user.id);
      await sendMfaEmailCode(ctx, {
        email,
        code: issued.code,
        appName: opts.issuer,
        userLocale: event.user.locale,
        purpose: "disable",
      });
      return {
        isSuccess: true,
        data: { requestId: issued.requestId, maskedEmail: maskEmailAddress(email) },
      };
    },
  });
}
