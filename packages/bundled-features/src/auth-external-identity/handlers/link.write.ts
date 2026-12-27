import { defineWriteHandler } from "@cosmicdrift/kumiko-framework/engine";
import { linkIdentity } from "../core.ts";
import { credentialSchema, verifyProviderCredential } from "../credential.ts";
import { invalidIdentityToken } from "../errors.ts";
import type { ResolvedExternalIdentityOptions } from "../options.ts";

export function createLinkHandler(options: ResolvedExternalIdentityOptions) {
  return defineWriteHandler({
    name: "link",
    systemScope: true,
    dispatchOnly: options.clientLinkHandlers === false,
    schema: credentialSchema,
    access: {
      openToAll: {
        reason: "each signed-in user attaches an identity only to their own account",
      },
    },
    rateLimit: { per: "user+handler", limit: 20, windowSeconds: 300 },
    agent: { expose: false, risk: "high" },
    description:
      "Adds an Apple or Google account as a further way to sign in to the caller's own account; needs a confirmed or app-trusted e-mail address and, unless the app turned that off, a fresh sign-in.",
    // May ask Apple, so no database connection is held meanwhile.
    beforeTransaction: async ({ payload }, ctx) => ({
      isSuccess: true,
      data: await verifyProviderCredential(options, payload, ctx.obs.log),
    }),
    handler: async (event, ctx) => {
      const identity = event.prepared;
      if (!identity) return invalidIdentityToken();
      return linkIdentity(ctx, options, { user: event.user, identity });
    },
  });
}
