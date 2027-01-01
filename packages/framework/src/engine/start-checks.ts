import type { FeatureDefinition } from "@cosmicdrift/kumiko-types/feature";

// Separate from validateBoot, which also runs in CI and schema tooling without any credentials.
// Called by whatever serves traffic or works jobs, before it starts doing either.
export function runStartChecks(features: Iterable<FeatureDefinition>): void {
  const mounted = [...features];
  for (const feature of mounted) {
    for (const check of feature.startChecks ?? []) check({ features: mounted });
  }
}
