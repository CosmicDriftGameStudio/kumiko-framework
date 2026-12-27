import { createAuthFoundationFeature } from "@cosmicdrift/kumiko-bundled-features/auth-foundation";
import { createComplianceProfilesFeature } from "@cosmicdrift/kumiko-bundled-features/compliance-profiles";
import {
  createConfigAccessorFactory,
  createConfigFeature,
  createConfigResolver,
} from "@cosmicdrift/kumiko-bundled-features/config";
import {
  createDataRetentionFeature,
  tenantRetentionOverrideEntity,
} from "@cosmicdrift/kumiko-bundled-features/data-retention";
import { createFileFoundationFeature } from "@cosmicdrift/kumiko-bundled-features/file-foundation";
import {
  createSessionsFeature,
  userSessionEntity,
} from "@cosmicdrift/kumiko-bundled-features/sessions";
import {
  createTenantFeature,
  tenantEntity,
  tenantMembershipEntity,
} from "@cosmicdrift/kumiko-bundled-features/tenant";
import { createUserFeature, userEntity } from "@cosmicdrift/kumiko-bundled-features/user";
import { createUserDataRightsFeature } from "@cosmicdrift/kumiko-bundled-features/user-data-rights";
import { createUserDataRightsDefaultsFeature } from "@cosmicdrift/kumiko-bundled-features/user-data-rights-defaults";
import { setupAppTestStack } from "@cosmicdrift/kumiko-dev-server/testing";
import type { Registry } from "@cosmicdrift/kumiko-framework/engine";
import {
  createFilesFeature,
  createInMemoryFileProvider,
} from "@cosmicdrift/kumiko-framework/files";
import { type TestStack, unsafeCreateEntityTable } from "@cosmicdrift/kumiko-testing/stack";
import { adRewardClaimEntity } from "../entity.ts";
import { createAdReward } from "../feature.ts";
import { adRewardUserDataFeature } from "../user-data-feature.ts";

const ads = createAdReward({
  placements: {
    single: {
      limit: { max: 5, per: "day" },
      cooldownSeconds: 0,
      adUnitIds: { ios: null, android: "ca-app-pub-3940256099942544/5224354917" },
    },
  },
  rewards: { single: async () => undefined },
});

// createConfigFeature() alone does not provide the resolver the config handlers read from the context.
function configExtraContext({ registry }: { readonly registry: Registry }) {
  const resolver = createConfigResolver();
  return {
    configResolver: resolver,
    configAccessorFactory: createConfigAccessorFactory(registry, resolver),
  };
}

export async function setupDataRightsStack(): Promise<TestStack> {
  const stack = await setupAppTestStack(
    [
      createConfigFeature(),
      createTenantFeature(),
      createUserFeature(),
      createAuthFoundationFeature(),
      createSessionsFeature(),
      createFilesFeature(),
      createFileFoundationFeature(),
      createDataRetentionFeature(),
      createComplianceProfilesFeature(),
      createUserDataRightsFeature({ mailDefaults: { appName: "Ad reward test" } }),
      createUserDataRightsDefaultsFeature(),
      ads.feature,
      adRewardUserDataFeature,
    ],
    {
      includeBundled: false,
      files: { storageProvider: createInMemoryFileProvider() },
      extraContext: configExtraContext,
    },
  );
  await unsafeCreateEntityTable(stack.db, tenantEntity);
  await unsafeCreateEntityTable(stack.db, tenantMembershipEntity);
  await unsafeCreateEntityTable(stack.db, userEntity);
  await unsafeCreateEntityTable(stack.db, userSessionEntity);
  await unsafeCreateEntityTable(stack.db, tenantRetentionOverrideEntity);
  await unsafeCreateEntityTable(stack.db, adRewardClaimEntity);
  return stack;
}
