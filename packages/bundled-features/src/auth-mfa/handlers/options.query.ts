import { defineQueryHandler } from "@cosmicdrift/kumiko-framework/engine";
import * as z from "zod";
import type { MfaFactor } from "../web/constants.ts";

// Lets the pre-auth setup screen render the same factor choice the server was
// configured with, so the app sets `factors` only on the feature.
export function createMfaOptionsQuery(factors: readonly MfaFactor[]) {
  return defineQueryHandler({
    name: "mfa-options",
    schema: z.object({}),
    outputSchema: z.object({ factors: z.array(z.enum(["totp", "email"])) }),
    access: { roles: ["anonymous"], anySignedIn: true },
    rateLimit: { per: "ip+handler", limit: 30, windowSeconds: 60 },
    description:
      "Lists the second factors (authenticator app, e-mail code) this app offers; readable before sign-in so the pre-auth setup screen can offer the right choice.",
    handler: async () => ({ factors: [...factors] }),
  });
}
