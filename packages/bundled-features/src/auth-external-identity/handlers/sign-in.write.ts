import { defineWriteHandler } from "@cosmicdrift/kumiko-framework/engine";
import * as z from "zod";
import { signInWithIdentity } from "../core.ts";
import { credentialSchema, verifyProviderCredential } from "../credential.ts";
import { invalidIdentityToken } from "../errors.ts";
import type { ResolvedExternalIdentityOptions } from "../options.ts";

export function createSignInHandler(options: ResolvedExternalIdentityOptions) {
  return defineWriteHandler({
    name: "sign-in",
    systemScope: true,
    // The core checks the start data against the app's schema.
    schema: credentialSchema.extend({ startData: z.unknown().optional() }),
    access: { roles: ["anonymous"], personalData: "public-intake" },
    rateLimit: { per: "ip+handler", limit: 20, windowSeconds: 60 },
    // Only the session-exchange route calls it; over /api/write a requestId would park the answer in the idempotency store.
    dispatchOnly: true,
    agent: { expose: false },
    description:
      "Exchanges a verified Apple or Google identity token for a session and creates the account on first use; list it under auth.sessionExchangeHandlers.",
    // May ask Apple, so no database connection is held meanwhile.
    beforeTransaction: async ({ payload }, ctx) => ({
      isSuccess: true,
      data: await verifyProviderCredential(options, payload, ctx.obs.log),
    }),
    handler: async (event, ctx) => {
      const identity = event.prepared;
      if (!identity) return invalidIdentityToken();
      return signInWithIdentity(ctx, options, { identity, startData: event.payload.startData });
    },
  });
}
