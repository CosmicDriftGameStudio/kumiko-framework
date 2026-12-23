import { defineWriteHandler } from "@cosmicdrift/kumiko-framework/engine";
import * as z from "zod";
import { findActiveMfaFactor } from "../db/queries.ts";
import { mfaAlreadyEnabled, mfaOtherFactorActive } from "../errors.ts";
import { mailCodeToOwnAddress, redisMissing } from "../handler-steps.ts";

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
      const { redis } = ctx.services;
      if (!redis) return redisMissing("enable-email-start requires ctx.services.redis");

      const active = await findActiveMfaFactor(ctx.db, event.user);
      if (active === "totp") return mfaOtherFactorActive();
      if (active === "email") return mfaAlreadyEnabled();

      return mailCodeToOwnAddress(ctx, redis, event.user, "setup", opts.issuer);
    },
  });
}
