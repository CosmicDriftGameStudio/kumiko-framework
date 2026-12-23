import { defineWriteHandler } from "@cosmicdrift/kumiko-framework/engine";
import * as z from "zod";
import { findUserMfaEmailRow } from "../db/queries.ts";
import { mfaNotEnabled } from "../errors.ts";
import { mailCodeToOwnAddress, redisMissing } from "../handler-steps.ts";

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
      const { redis } = ctx.services;
      if (!redis) return redisMissing("disable-email-start requires ctx.services.redis");
      if (!(await findUserMfaEmailRow(ctx.db, event.user))) return mfaNotEnabled();

      return mailCodeToOwnAddress(ctx, redis, event.user, "disable", opts.issuer);
    },
  });
}
