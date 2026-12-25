// Server feature list for the ai-triage sample: config/tenant/secrets host
// the ai-triage feature, ai-triage needs ai-foundation (LLM
// provider host) plus prompt-store, and the mock `llmProvider` extension
// stands in for a real provider plugin (ai-provider-anthropic in production)
// — same assembly `feature.integration.test.ts` boots, minus the test-only
// db setup.

import {
  aiFoundationFeature,
  createMockProvider,
  singleModelPlugin,
} from "@cosmicdrift/kumiko-ai-foundation";
import { aiTriageFeature } from "@cosmicdrift/kumiko-ai-tasks/triage";
import { createConfigFeature } from "@cosmicdrift/kumiko-bundled-features/config";
import { createSecretsFeature } from "@cosmicdrift/kumiko-bundled-features/secrets";
import { createTenantFeature } from "@cosmicdrift/kumiko-bundled-features/tenant";
import { defineFeature, type FeatureDefinition } from "@cosmicdrift/kumiko-framework/engine";
import { promptStoreFeature } from "@cosmicdrift/kumiko-prompt-store";
import { ticketTriageFeature } from "./feature.ts";

const mockProviderFeature = defineFeature("test-llm-mock", (r) => {
  r.requires({ features: ["ai-foundation"] });
  const mockProvider = createMockProvider();
  r.applyExtension({ name: "llmProvider", entity: "mock", ...singleModelPlugin(mockProvider) });
});

export function ticketTriageServerFeatures(): readonly FeatureDefinition[] {
  return [
    createConfigFeature(),
    createTenantFeature(),
    createSecretsFeature(),
    aiFoundationFeature,
    promptStoreFeature,
    aiTriageFeature,
    ticketTriageFeature,
    mockProviderFeature,
  ];
}
