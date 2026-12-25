# @cosmicdrift/kumiko-prompt-store

Event-sourced, versioned prompt templates with rollback and an active-version resolver. AI packages register their default prompts here, and operators edit them per tenant without a deploy. It depends on `ai-foundation`.

## Install

```bash
bun add @cosmicdrift/kumiko-prompt-store
```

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
