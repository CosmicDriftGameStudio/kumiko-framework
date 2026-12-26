# @cosmicdrift/kumiko-prompt-store

Keeps the prompts of your Kumiko app versioned and editable without a deploy.

MIT, part of [Kumiko](https://github.com/CosmicDriftGameStudio/kumiko-framework). [Wiring guide](https://github.com/CosmicDriftGameStudio/kumiko-framework/blob/main/docs/guides/ai-wiring.md).

Event-sourced, versioned prompt templates with rollback and an active-version resolver. AI packages register their default prompts here, and operators edit them per tenant without a deploy. It depends on `ai-foundation`.

## Install

```bash
bun add @cosmicdrift/kumiko-prompt-store
```

Mount `promptStoreUserDataFeature` next to `promptStoreFeature`. It covers export and erasure of personal data, and an app with `user-data-rights` does not boot without it.

## Exports

- `.`: `promptStoreFeature`, `promptStoreUserDataFeature`, `registerPromptTemplate`, `resolveActivePrompt`, `resolveActivePromptWithRevision`, `appendPromptRevision`, `PromptStoreHandlers`.
- `./web`: React admin screens for prompt editing.

## Usage

```ts
import { promptStoreFeature, promptStoreUserDataFeature } from "@cosmicdrift/kumiko-prompt-store";

export const features = [promptStoreFeature, promptStoreUserDataFeature];
```

Handlers resolve the active text with `resolveActivePromptWithRevision`.

## License

MIT, see [LICENSE](./LICENSE).
