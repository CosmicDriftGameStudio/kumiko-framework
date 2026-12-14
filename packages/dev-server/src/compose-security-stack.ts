// @runtime runtime
// Own module so a default app can mount the security baseline without loading
// every other preset in compose-stacks.ts (mollie, billing, user-data-rights ...).
import { createAuditFeature } from "@cosmicdrift/kumiko-bundled-features/audit";
import { createCryptoShreddingFeature } from "@cosmicdrift/kumiko-bundled-features/crypto-shredding";
import { createRateLimitingFeature } from "@cosmicdrift/kumiko-bundled-features/rate-limiting";
import { createSessionsFeature } from "@cosmicdrift/kumiko-bundled-features/sessions";
import type { BootOptionName, FeatureDefinition } from "@cosmicdrift/kumiko-framework/engine";

export function withBootRequires<TFeature extends FeatureDefinition>(
  feature: TFeature,
  stack: string,
  options: readonly BootOptionName[],
  severity: "error" | "warn" = "error",
): TFeature {
  return {
    ...feature,
    bootRequires: { stack, options, ...(severity === "warn" && { severity }) },
  };
}

export type SecurityStackOptions = {
  /** Default true; pass false when another stack already mounts sessions with other options. */
  readonly includeSessions?: boolean;
};

/** sessions, crypto-shredding, rate-limiting, audit: the security baseline the
 *  production boot warning checks. Relies on runProdApp's default L1/L2 rate
 *  limits and an explicit KMS decision. */
export function composeSecurityStack(options: SecurityStackOptions = {}): FeatureDefinition[] {
  return [
    ...(options.includeSessions === false ? [] : [createSessionsFeature()]),
    withBootRequires(createCryptoShreddingFeature(), "composeSecurityStack", ["kmsMode"]),
    withBootRequires(createRateLimitingFeature(), "composeSecurityStack", ["rateLimit"]),
    createAuditFeature(),
  ];
}
