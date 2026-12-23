import type { FeatureDefinition } from "@cosmicdrift/kumiko-framework/engine";
import { createAuthFoundationFeature } from "../auth-foundation/index.ts";
import { createComplianceProfilesFeature } from "../compliance-profiles/index.ts";
import { createConfigFeature } from "../config/index.ts";
import { createDataRetentionFeature } from "../data-retention/index.ts";
import { createSessionsFeature } from "../sessions/index.ts";
import { createTenantFeature } from "../tenant/index.ts";
import { createTenantLifecycleFeature } from "../tenant-lifecycle/index.ts";
import { createUserFeature } from "../user/index.ts";
import { createUserDataRightsFeature } from "../user-data-rights/index.ts";

// Fixed lists on purpose: a feature that gains a requirement still fails the boot of every suite that does not mount it.

export function identityFeatures(): FeatureDefinition[] {
  return [createConfigFeature(), createUserFeature(), createTenantFeature()];
}

export function tenantLifecycleFeatures(): FeatureDefinition[] {
  return [
    createConfigFeature(),
    createTenantFeature(),
    createComplianceProfilesFeature(),
    createTenantLifecycleFeature(),
  ];
}

export function userDataRightsFeatures(): FeatureDefinition[] {
  return [
    createAuthFoundationFeature(),
    createSessionsFeature(),
    createDataRetentionFeature(),
    createComplianceProfilesFeature(),
    createUserDataRightsFeature(),
  ];
}
