import { defineWriteHandler } from "@cosmicdrift/kumiko-framework/engine";
import { InternalError, writeFailure } from "@cosmicdrift/kumiko-framework/errors";
import * as z from "zod";
import { consumePendingEmailChange } from "../../shared/index.ts";
import { invalidVerificationToken } from "../errors.ts";
import type { EmailChangeOptions } from "../feature-options.ts";
import { EMAIL_CHANGE_TOKEN_PREFIX } from "../web/constants.ts";
import { applyConfirmedEmailChange } from "./confirm-token-flow.ts";

export function createConfirmEmailChangeHandler(opts: EmailChangeOptions) {
  return defineWriteHandler({
    name: "confirm-email-change",
    schema: z.object({ token: z.string().startsWith(EMAIL_CHANGE_TOKEN_PREFIX) }),
    // A click alone proves the mailbox, not the account: somebody could point their own account at a
    // stranger's address, have the stranger confirm it and keep the password to it.
    access: {
      openToAll: {
        reason:
          "every signed-in user confirms only their own pending change: it is looked up by event.user.id",
      },
    },
    rateLimit: { per: "user+handler", limit: 20, windowSeconds: 60 },
    escapeHatch: {
      grants: ["systemIdentity"],
      reason:
        "Loads and updates the caller's own row via SYSTEM (user:find-for-auth, user:update), which no session may call, to set the address whose mailed link the caller opened.",
    },
    agent: { expose: false },
    description:
      "Moves the signed-in caller's account to the new email address whose mailed link they opened, marks it confirmed and tells the old address; refuses a link requested by another account.",
    handler: async (event, ctx) => {
      const { redis } = ctx.services;
      if (!redis) {
        return writeFailure(
          new InternalError({ message: "confirm-email-change requires ctx.services.redis" }),
        );
      }
      const change = await consumePendingEmailChange(
        redis,
        event.user.id,
        event.payload.token.slice(EMAIL_CHANGE_TOKEN_PREFIX.length),
        ctx.tz.now().epochMilliseconds,
      );
      return change === null
        ? invalidVerificationToken()
        : applyConfirmedEmailChange(ctx, change, opts);
    },
  });
}
