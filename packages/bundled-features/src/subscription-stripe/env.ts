import * as z from "zod";

/**
 * Env-vars contract for the `subscription-stripe` feature — now a **bridge
 * contract**: both fields are optional. v2 reads credentials from secrets
 * at runtime; `STRIPE_WEBHOOK_SECRET` / `STRIPE_API_KEY` are only consumed
 * as factory-fallback during the env→secrets transition. The regex still
 * validates the shape when a value IS present, so a typo'd bridge key fails
 * at boot rather than at the first webhook.
 */
export const subscriptionStripeEnvSchema = z.object({
  STRIPE_WEBHOOK_SECRET: z
    .string()
    .regex(/^whsec_/, "STRIPE_WEBHOOK_SECRET must start with 'whsec_'")
    .describe("Stripe webhook-signing secret (`whsec_...`). Bridge-fallback — prefer the secret.")
    .meta({ kumiko: { pulumi: { secret: true } } })
    .optional(),
  STRIPE_API_KEY: z
    .string()
    .regex(
      /^(sk|rk)_(test|live)_/,
      "STRIPE_API_KEY must start with 'sk_test_'/'sk_live_' or a restricted 'rk_test_'/'rk_live_' key",
    )
    .describe(
      "Stripe API key (`sk_live_...` / `sk_test_...`). Bridge-fallback — prefer the secret.",
    )
    .meta({ kumiko: { pulumi: { secret: true } } })
    .optional(),
});
