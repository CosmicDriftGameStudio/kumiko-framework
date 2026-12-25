# @cosmicdrift/kumiko-ai-pipeline

Lets a tenant switch and tune the steps of an AI pipeline you define in code.

MIT, part of [Kumiko](https://github.com/CosmicDriftGameStudio/kumiko-framework). [Wiring guide](https://github.com/CosmicDriftGameStudio/kumiko-framework/blob/main/docs/guides/ai-wiring.md).

Tenant-editable per-step policy (enabled, params) for AI pipelines that are defined in code. It also stores golden examples and trial runs. It requires `ai-foundation`, `prompt-store` and `tenant`.

## Install

```bash
bun add @cosmicdrift/kumiko-ai-pipeline
```

## Exports

- `.`: `createAiPipelineFeature(stepSpecs, { costs, access, dryRunAccess })` (`costs: "hidden"` removes every cost figure from dry-run and trial runs; `access` replaces the default TenantAdmin/SystemAdmin rule on every handler, screen and nav entry outside the AI trial run; `dryRunAccess` replaces the AI trial run's own default, SystemAdmin only (dry-run, start-dry-run, trial-run queries, screens and nav)), `resolveStepPolicy`, `mergeStepPolicy`, policy entities.
- `./web`: React screen for policy editing.

## Usage

```ts
import { createAiPipelineFeature } from "@cosmicdrift/kumiko-ai-pipeline";

export const features = [createAiPipelineFeature(MY_AI_STEPS)];
```

`MY_AI_STEPS` is the app's list of step specs. Handlers read the effective policy with `resolveStepPolicy`.

## Notes

- Tenant data export and deletion come from `aiPipelineTenantDataFeature`. Mount it next to the pipeline feature.

## License

MIT, see [LICENSE](./LICENSE).
