import { defineQueryHandler } from "@cosmicdrift/kumiko-framework/engine";
import * as z from "zod";
import { AUTH_SELF_REGISTRATION_FEATURE } from "../self-registration-toggle.ts";
import { type SignupConsentOptions, signupConsentLabelKey } from "../signup-consent.ts";

// Anonymous-readable status for the (unauthenticated) signup page: lets it
// hide its own link/form when an operator has flipped self-registration
// off, instead of collecting an email that signup-request will silently
// no-op on. Lives in auth-email-password itself (never toggleable) rather
// than on the auth-self-registration companion feature — the dispatcher's
// per-feature gate would otherwise make this query unreachable exactly when
// the toggle is off (same split as managed-pages' branding query vs.
// css-gate.ts).
export function createSelfRegistrationStatusQuery(consent?: SignupConsentOptions) {
  return defineQueryHandler({
    name: "signup-registration-status",
    schema: z.object({}),
    access: { roles: ["anonymous"], anySignedIn: true },
    rateLimit: { per: "ip+handler", limit: 30, windowSeconds: 60 },
    description:
      "Reports whether self-registration is currently switched on (and which marketing-consent checkbox the form shows), readable without signing in, so a signup page can hide its own form instead of collecting an address that would be silently ignored.",
    handler: async (_query, ctx) => {
      // Same fail-open reasoning as signup-request.write.ts: only
      // report disabled when the toggle feature is actually composed.
      const gated = ctx.registry.getFeature(AUTH_SELF_REGISTRATION_FEATURE) !== undefined;
      return {
        enabled: gated ? await ctx.hasFeature(AUTH_SELF_REGISTRATION_FEATURE) : true,
        ...(consent !== undefined && {
          marketingConsent: { labelKey: signupConsentLabelKey(consent) },
        }),
      };
    },
  });
}
