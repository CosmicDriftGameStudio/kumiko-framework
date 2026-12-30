import { aiAgentUserDataFeature, createAiAgentFeature } from "@cosmicdrift/kumiko-ai-agent";
import { aiFoundationFeature } from "@cosmicdrift/kumiko-ai-foundation";
import { aiProviderAnthropicFeature } from "@cosmicdrift/kumiko-ai-provider-anthropic";
import { aiProviderOpenAICompatFeature } from "@cosmicdrift/kumiko-ai-provider-openai-compat";
import { createCapCounterFeature } from "@cosmicdrift/kumiko-bundled-features/cap-counter";
import { promptStoreFeature, promptStoreUserDataFeature } from "@cosmicdrift/kumiko-prompt-store";

export const AI_FEATURES = [
  createCapCounterFeature(), // counts tokens against the monthly limit
  aiFoundationFeature,
  promptStoreFeature,
  promptStoreUserDataFeature, // export and erasure of personal data
  aiProviderAnthropicFeature,
  aiProviderOpenAICompatFeature,
  createAiAgentFeature(),
  aiAgentUserDataFeature, // same for the assistant's conversations
];
