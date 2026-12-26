# @cosmicdrift/kumiko-ai-foundation

Connects your Kumiko app to AI models and records what each call costs.

MIT, part of [Kumiko](https://github.com/CosmicDriftGameStudio/kumiko-framework). [Wiring guide](https://github.com/CosmicDriftGameStudio/kumiko-framework/blob/main/docs/guides/ai-wiring.md).

Provider abstraction, AI connections and metering for the AI layer. Every other AI package depends on it. Mount it once per app, next to at least one provider plugin and `prompt-store`.

## Install

```bash
bun add @cosmicdrift/kumiko-ai-foundation
```

## Exports

- `.`: `createAiFoundationFeature(options)` (`aiCalls: { costs, handlerLabels }` hides cost figures and names app handlers in the AI calls list), `aiFoundationFeature` (default options), connection and data-policy helpers.
- `./ai-calls`: AI call helpers: `queryAiCalls` (paged call list with an aggregate capped at 10000 rows) and `sumAiCallUsage` (token sums over a whole window, cache tokens included, no row limit).
- `./web`: client-side exports, for example `AiFoundationI18nKeys`.
- `./testing`: `aiProviderMockFeature`, `getMockProvider`, `MOCK_MODEL` and loopback helpers for tests.

## Usage

```ts
import { createAiFoundationFeature } from "@cosmicdrift/kumiko-ai-foundation";
import { promptStoreFeature } from "@cosmicdrift/kumiko-prompt-store";

export const features = [
  createAiFoundationFeature({ tenantConfigurable: false }),
  promptStoreFeature,
];
```

Options such as `resolvePlatformTokenBudget`, `tenantConfigurable` and `enforceEuZdr` are optional.

## Notes

- The package ships `aiFoundationTenantDataFeature` for tenant data export and deletion. Apps that handle tenant data mount it too.
- The Anthropic platform connection can come from the app environment: `AI_PLATFORM_ANTHROPIC_API_KEY` and `AI_PLATFORM_ANTHROPIC_ENDPOINT`. A key stored by a SystemAdmin wins over the environment. The endpoint from the environment is not checked at boot; the provider call checks it for a public address.

## License

MIT, see [LICENSE](./LICENSE).
