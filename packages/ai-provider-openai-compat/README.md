# @cosmicdrift/kumiko-ai-provider-openai-compat

Connects your Kumiko app to OpenAI, Ollama and other servers that speak the same API.

MIT, part of [Kumiko](https://github.com/CosmicDriftGameStudio/kumiko-framework). [Wiring guide](https://github.com/CosmicDriftGameStudio/kumiko-framework/blob/main/docs/guides/ai-wiring.md).

Provider plugin for `ai-foundation` that speaks the OpenAI Chat Completions API over plain `fetch`, without the OpenAI SDK. It covers OpenAI, Ollama, vLLM, llama.cpp and OpenRouter, and also provides transcription and speech providers.

## Install

```bash
bun add @cosmicdrift/kumiko-ai-provider-openai-compat
```

## Exports

- `aiProviderOpenAICompatFeature`: ready-made feature.
- `createAiProviderOpenAICompatFeature(options)`: factory, option `tenantConfigurable`.
- `createOpenAICompatProvider`, `createOpenAICompatTranscribeProvider`, `createOpenAICompatSpeechProvider`: providers usable without the feature.
- `listOpenAiStyleModels`: model catalog listing.
- `modelProfileEntity`: per-model capability profile.
- `aiProviderOpenAICompatTenantDataFeature`: erases a destroyed tenant's model profiles; mount it together with `tenant-lifecycle`.

## Usage

```ts
import { aiFoundationFeature } from "@cosmicdrift/kumiko-ai-foundation";
import { aiProviderOpenAICompatFeature } from "@cosmicdrift/kumiko-ai-provider-openai-compat";

export const features = [aiFoundationFeature, aiProviderOpenAICompatFeature];
```

## Notes

- The API key and endpoint belong to the AI connection in `ai-foundation`.

## License

MIT, see [LICENSE](./LICENSE).
