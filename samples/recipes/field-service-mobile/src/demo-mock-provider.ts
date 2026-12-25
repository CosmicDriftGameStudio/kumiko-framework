// The demo runs without a model key: this answers as the "mock" provider with fixed texts.
import {
  createMockProvider,
  createMockTranscribeProvider,
  singleModelPlugin,
  singleModelTranscribePlugin,
} from "@cosmicdrift/kumiko-ai-foundation";
import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";

const MODEL = "mock";

const llmProvider = createMockProvider({
  defaultResponse: {
    text: "This is a mock response from ai-provider-mock — no real LLM call was made. Mount ai-provider-anthropic or ai-provider-openai-compat for real LLM calls.",
    toolCalls: [],
    usage: { inputTokens: 0, outputTokens: 0 },
    stopReason: "end_turn",
  },
});
const transcribeProvider = createMockTranscribeProvider({
  defaultResponse: { text: "Mock dictation: this text came from the mock provider." },
});

export const demoMockProviderFeature = defineFeature("ai-provider-mock", (r) => {
  r.requires({ features: ["ai-foundation"] });
  r.applyExtension({
    name: "llmProvider",
    entity: MODEL,
    ...singleModelPlugin(llmProvider, { model: MODEL }),
  });
  r.applyExtension({
    name: "transcribeProvider",
    entity: MODEL,
    ...singleModelTranscribePlugin(transcribeProvider, { model: MODEL }),
  });
});
