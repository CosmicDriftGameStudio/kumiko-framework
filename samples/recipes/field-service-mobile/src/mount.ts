import {
  createAiAgentAttachmentsFeature,
  createAiAgentFeature,
} from "@cosmicdrift/kumiko-ai-agent";
import { aiFoundationFeature } from "@cosmicdrift/kumiko-ai-foundation";
import { aiProviderOpenAICompatFeature } from "@cosmicdrift/kumiko-ai-provider-openai-compat";
import { createCapCounterFeature } from "@cosmicdrift/kumiko-bundled-features/cap-counter";
import { createConfigFeature } from "@cosmicdrift/kumiko-bundled-features/config";
import { createFileFoundationFeature } from "@cosmicdrift/kumiko-bundled-features/file-foundation";
import { createFileProviderInMemoryFeature } from "@cosmicdrift/kumiko-bundled-features/file-provider-inmemory";
import { createReadinessFeature } from "@cosmicdrift/kumiko-bundled-features/readiness";
import { createSecretsFeature } from "@cosmicdrift/kumiko-bundled-features/secrets";
import { createTenantFeature } from "@cosmicdrift/kumiko-bundled-features/tenant";
import type { FeatureDefinition } from "@cosmicdrift/kumiko-framework/engine";
import { createFilesFeature } from "@cosmicdrift/kumiko-framework/files";
import { promptStoreFeature } from "@cosmicdrift/kumiko-prompt-store";
import { demoMockProviderFeature } from "./demo-mock-provider.ts";
import { fieldServiceFeature } from "./feature.ts";
import { FIELD_SERVICE_SLASH_COMMANDS } from "./slash-commands.ts";

// Tests and e2e pass the scriptable mock from `kumiko-ai-foundation/testing`.
export function fieldServiceServerFeatures(
  mockProviderFeature: FeatureDefinition = demoMockProviderFeature,
): readonly FeatureDefinition[] {
  return [
    createConfigFeature(),
    createTenantFeature(),
    createSecretsFeature(),
    createReadinessFeature({ nav: { workspaces: ["field-service:workspace:main"] } }),
    createCapCounterFeature(),
    aiFoundationFeature,
    promptStoreFeature,
    mockProviderFeature,
    // Serves voice transcription once a tenant picks it; the text provider stays the mock.
    aiProviderOpenAICompatFeature,
    createAiAgentFeature({ slashCommands: FIELD_SERVICE_SLASH_COMMANDS }),
    createFileFoundationFeature(),
    createFileProviderInMemoryFeature(),
    createFilesFeature(),
    createAiAgentAttachmentsFeature(),
    fieldServiceFeature,
  ];
}
