# @cosmicdrift/kumiko-ai-tasks

Reads documents and sorts incoming messages with one model call each.

MIT, part of [Kumiko](https://github.com/CosmicDriftGameStudio/kumiko-framework). [Wiring guide](https://github.com/CosmicDriftGameStudio/kumiko-framework/blob/main/docs/guides/ai-wiring.md).

Single-call AI tasks as query handlers. `extract` reads a document (text, PDF or both) and returns the data in it, shaped by a JSON Schema the caller supplies. `triage` classifies an inbound message into a category with proposed actions. Both require `ai-foundation` and `prompt-store`; a tenant edits the system prompts (`ai-extract:system`, `ai-triage:system`) there. `createAiTriageFeature({ defaultSystemPrompt })` replaces the built-in triage prompt for every tenant without a revision of its own.

## Install

```bash
bun add @cosmicdrift/kumiko-ai-tasks
```

## Exports

- `./extract`: `aiExtractFeature`, `AI_EXTRACT`.
- `./triage`: `aiTriageFeature`, `createAiTriageFeature`, `AI_TRIAGE`, `Sentiment`, `Urgency`.

There is no root export.

## Usage

```ts
import { aiExtractFeature } from "@cosmicdrift/kumiko-ai-tasks/extract";
import { aiTriageFeature } from "@cosmicdrift/kumiko-ai-tasks/triage";

export const features = [aiTriageFeature, aiExtractFeature];
```

## Notes

- The `document` (PDF) input of `extract` needs a model that accepts PDFs: an Anthropic provider, or an openai-compat model whose profile or listing accepts `application/pdf`. Otherwise only the `text` input works.

## License

MIT, see [LICENSE](./LICENSE).
