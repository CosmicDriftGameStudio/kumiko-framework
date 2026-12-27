import { defineWriteHandler } from "@cosmicdrift/kumiko-framework/engine";
import * as z from "zod";
import { createGuestAccount, guestSecretSchema } from "../core.ts";
import type { ResolvedExternalIdentityOptions } from "../options.ts";

export function createGuestHandler(options: ResolvedExternalIdentityOptions) {
  return defineWriteHandler({
    name: "create-guest",
    systemScope: true,
    schema: z.object({ secret: guestSecretSchema, startData: z.unknown().optional() }),
    access: { roles: ["anonymous"], personalData: "public-intake" },
    // Mobile carriers put thousands of phones behind one address, so a tight per-IP limit locks real players out.
    rateLimit: { per: "ip+handler", limit: 300, windowSeconds: 3600 },
    agent: { expose: false },
    description:
      "Creates a guest account for a secret the app generated and returns its login address; the app keeps both and signs in with them.",
    handler: async (event, ctx) => {
      const account = await createGuestAccount(ctx, options, event.payload);
      if (!account.isSuccess) return account;
      const { email } = account.data;
      return { isSuccess: true, data: { email } };
    },
  });
}
