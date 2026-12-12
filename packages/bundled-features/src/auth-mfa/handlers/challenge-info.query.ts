import { defineQueryHandler } from "@cosmicdrift/kumiko-framework/engine";
import * as z from "zod";
import { verifyMfaChallengeToken } from "../mfa-challenge-token.ts";

export type EmailChallengeOptions = { readonly challengeTokenSecret: string };

// Tells the client which prompt to show for a challenge token (login returns
// only the opaque token). An unusable token answers method null.
export function createChallengeInfoQuery(opts: EmailChallengeOptions) {
  return defineQueryHandler({
    name: "challenge-info",
    schema: z.object({ challengeToken: z.string().min(1) }),
    outputSchema: z.object({
      method: z.enum(["totp", "email"]).nullable(),
      maskedEmail: z.string().optional(),
    }),
    access: { roles: ["anonymous"], anySignedIn: true },
    tenantlessAnonymous: true,
    rateLimit: { per: "ip+handler", limit: 30, windowSeconds: 60 },
    description:
      "Reports which second-factor prompt a sign-in challenge token needs (authenticator code or code mailed to the account) and, for mailed codes, the masked address; readable before sign-in.",
    handler: async (query) => {
      const verified = verifyMfaChallengeToken(
        query.payload.challengeToken,
        opts.challengeTokenSecret,
      );
      if (!verified.ok) return { method: null };
      const { method, maskedEmail } = verified.payload;
      if (method === "email" && maskedEmail !== undefined) {
        return { method: "email" as const, maskedEmail };
      }
      return { method: "totp" as const };
    },
  });
}
