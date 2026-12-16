import { defineQueryHandler } from "@cosmicdrift/kumiko-framework/engine";
import * as z from "zod";
import type { ReauthMfaVerifier } from "../../shared/index.ts";
import { secondFactorOf } from "../account.ts";
import { defaultLifetimeDays } from "../lifetime.ts";
import type { PatKind } from "../web/constants.ts";

// Start values and the proofs the create form has to ask for. Not a security gate: create re-checks everything.
export function createPatCreateFormQuery(
  mfaVerifier: ReauthMfaVerifier | undefined,
  kinds: readonly PatKind[],
) {
  return defineQueryHandler({
    name: "create-form",
    schema: z.object({}),
    outputSchema: z.object({
      expiresInDays: z.number(),
      asksMfaCode: z.boolean(),
      asksMailCode: z.boolean(),
    }),
    escapeHatch: {
      grants: ["systemIdentity", "unsafeRaw"],
      reason:
        "Reads the caller's own MFA enrollment via the mfaVerifier callback; only two booleans " +
        "and the default lifetime leave the handler.",
    },
    access: {
      openToAll: {
        reason:
          "each signed-in user learns only which confirmations creating a token for the own account asks for",
      },
    },
    description:
      "Tells the calling user the default token lifetime and whether creating a token asks for an authenticator-app code or a code mailed to their address.",
    agent: { expose: false },
    handler: async (query, ctx) => {
      const factor = await secondFactorOf(mfaVerifier, ctx, query.user);
      return {
        expiresInDays: await defaultLifetimeDays(kinds[0] ?? "api", ctx.config),
        asksMfaCode: factor === "app",
        asksMailCode: factor === "email",
      };
    },
  });
}
