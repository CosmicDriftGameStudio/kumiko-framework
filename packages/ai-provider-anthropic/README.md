# @cosmicdrift/kumiko-ai-provider-anthropic

Makes Claude models available to your Kumiko app.

MIT, part of [Kumiko](https://github.com/CosmicDriftGameStudio/kumiko-framework). [Wiring guide](https://github.com/CosmicDriftGameStudio/kumiko-framework/blob/main/docs/guides/ai-wiring.md).

Anthropic provider plugin for `ai-foundation`. It owns the `@anthropic-ai/sdk` dependency; keys and model choices live in `ai-foundation`. Mount it to make Claude models selectable.

## Install

```bash
bun add @cosmicdrift/kumiko-ai-provider-anthropic
```

## Exports

- `aiProviderAnthropicFeature`: ready-made feature.
- `createAiProviderAnthropicFeature()`: factory, takes no arguments.
- `createAnthropicProvider(config)`: the `LLMProvider`, usable without the feature.
- `buildParams`, `mapResponse`, `mapStopReason`, `resolveModelCapabilities`: request and response mapping.

## Usage

```ts
import { aiFoundationFeature } from "@cosmicdrift/kumiko-ai-foundation";
import { aiProviderAnthropicFeature } from "@cosmicdrift/kumiko-ai-provider-anthropic";

export const features = [aiFoundationFeature, aiProviderAnthropicFeature];
```

## License

MIT, see [LICENSE](./LICENSE).
