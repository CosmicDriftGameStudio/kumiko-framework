// The guide "Sell subscriptions" pastes billing.ts and plans-feature.ts into a scaffolded app. Same feature list
// and the same boot options as its run-config.ts, so a missing feature fails here and not at the reader's.

import { describe, expect, test } from "bun:test";
import { aiAgentUserDataFeature, createAiAgentFeature } from "@cosmicdrift/kumiko-ai-agent";
import { aiFoundationFeature } from "@cosmicdrift/kumiko-ai-foundation";
import { aiProviderAnthropicFeature } from "@cosmicdrift/kumiko-ai-provider-anthropic";
import { aiProviderOpenAICompatFeature } from "@cosmicdrift/kumiko-ai-provider-openai-compat";
import { createAuthFoundationFeature } from "@cosmicdrift/kumiko-bundled-features/auth-foundation";
import { createCapCounterFeature } from "@cosmicdrift/kumiko-bundled-features/cap-counter";
import { createComplianceProfilesFeature } from "@cosmicdrift/kumiko-bundled-features/compliance-profiles";
import { createDataRetentionFeature } from "@cosmicdrift/kumiko-bundled-features/data-retention";
import { createDeliveryFeature } from "@cosmicdrift/kumiko-bundled-features/delivery";
import { createSecretsFeature } from "@cosmicdrift/kumiko-bundled-features/secrets";
import { createSessionsFeature } from "@cosmicdrift/kumiko-bundled-features/sessions";
import { createUserDataRightsFeature } from "@cosmicdrift/kumiko-bundled-features/user-data-rights";
import { createUserDataRightsDefaultsFeature } from "@cosmicdrift/kumiko-bundled-features/user-data-rights-defaults";
import { createUserProfileFeature } from "@cosmicdrift/kumiko-bundled-features/user-profile";
import { composeSecurityStack } from "@cosmicdrift/kumiko-dev-server/compose-security-stack";
import { type FeatureDefinition, validateBoot } from "@cosmicdrift/kumiko-framework/engine";
import { createFilesFeature } from "@cosmicdrift/kumiko-framework/files";
import { promptStoreFeature, promptStoreUserDataFeature } from "@cosmicdrift/kumiko-prompt-store";
import { composeFeatures } from "@cosmicdrift/kumiko-server-runtime/compose-features";
import { billingFeatures } from "../billing";
import { plansFeature } from "../plans-feature";

const scaffoldedFeatures = [
  createAiAgentFeature(),
  aiFoundationFeature,
  promptStoreFeature,
  createCapCounterFeature(),
  createDeliveryFeature(),
  createSecretsFeature(),
  createUserProfileFeature(),
  createUserDataRightsFeature({ mailDefaults: { appName: "my-app" } }),
  createDataRetentionFeature(),
  createComplianceProfilesFeature(),
  createSessionsFeature(),
  ...composeSecurityStack({ includeSessions: false }),
  createAuthFoundationFeature(),
  createUserDataRightsDefaultsFeature(),
  createFilesFeature(),
  aiProviderAnthropicFeature,
  aiProviderOpenAICompatFeature,
  promptStoreUserDataFeature,
  aiAgentUserDataFeature,
];

function bootScaffoldedAppWith(added: readonly FeatureDefinition[]): void {
  validateBoot(composeFeatures([...scaffoldedFeatures, ...added], { includeBundled: true }), {
    requireFieldValueTranslations: true,
  });
}

describe("billing in a scaffolded app", () => {
  test("the two files of the guide boot", () => {
    expect(() => bootScaffoldedAppWith([...billingFeatures, plansFeature])).not.toThrow();
  });

  test("without tenant-lifecycle the boot names the missing extension", () => {
    const withoutLifecycle = billingFeatures.filter(({ name }) => name !== "tenant-lifecycle");
    expect(() => bootScaffoldedAppWith([...withoutLifecycle, plansFeature])).toThrow("tenantData");
  });
});
