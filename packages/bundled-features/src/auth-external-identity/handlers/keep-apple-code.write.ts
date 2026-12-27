import { defineWriteHandler } from "@cosmicdrift/kumiko-framework/engine";
import * as z from "zod";
import { type AppleClient, logAppleSignInIrrevocable } from "../apple-client.ts";
import { identityDb, keepAppleGrant, lockAndFindIdentity } from "../identities.ts";
import type { ResolvedExternalIdentityOptions } from "../options.ts";
import { withFeatureRights } from "./server-step.write.ts";

const keepForOwner = withFeatureRights(
  async (ctx, userId: string, grant: NonNullable<Awaited<ReturnType<AppleClient["exchange"]>>>) => {
    const db = identityDb(ctx);
    const identity = await lockAndFindIdentity(db, "apple", grant.subject);
    if (identity?.userId !== userId) return { isSuccess: true, data: { kept: false } };
    await keepAppleGrant(db, identity.id, grant);
    return { isSuccess: true, data: { kept: true } };
  },
);

/**
 * For an app that sends Apple's authorization code after the sign-in. Register it in any feature of
 * yours; `name` is what your app calls. The token is kept only if Apple names a subject
 * that is one of the caller's own Apple sign-ins.
 */
export function createKeepAppleCodeHandler(
  options: ResolvedExternalIdentityOptions,
  { name }: { readonly name: string },
) {
  return defineWriteHandler({
    name,
    schema: z.strictObject({ authorizationCode: z.string().min(1).max(2000) }),
    access: {
      openToAll: {
        reason: "each signed-in user keeps a token only for an Apple sign-in of their own account",
      },
    },
    rateLimit: { per: "user+handler", limit: 10, windowSeconds: 300 },
    agent: { expose: false, risk: "high" },
    description:
      "Keeps the token that revokes the caller's own Sign in with Apple, from an authorization code sent after signing in.",
    // Asks Apple, so no database connection is held meanwhile.
    beforeTransaction: async ({ payload }) => {
      const apple = options.appleRevocation;
      let grant: Awaited<ReturnType<AppleClient["exchange"]>>;
      // The code does not say which app it is for.
      for (const clientId of apple ? options.providers.apple.audiences : []) {
        grant ??= await apple?.client.exchange(payload.authorizationCode, clientId);
      }
      if (apple && !grant) logAppleSignInIrrevocable();
      return { isSuccess: true, data: { grant } };
    },
    handler: async (event, ctx) => {
      const grant = event.prepared?.grant;
      if (!grant) return { isSuccess: true, data: { kept: false } };
      return keepForOwner(ctx, event.user.id, grant);
    },
  });
}
