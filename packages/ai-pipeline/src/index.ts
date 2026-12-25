// ai-pipeline barrel — public surface for consumers: app authors declare steps
// via `defineAiStep`, mount `createAiPipelineFeature(steps)` and read the
// effective policy with `resolveStepPolicy`.

export {
  aiGoldenEntity,
  aiStepPolicyRevisionEntity,
  aiTrialRunEntity,
  type PolicyRevisionStatus,
  TRIAL_RUN_VARIANTS,
  TRIAL_RUN_VERDICTS,
  type TrialRunVariant,
  type TrialRunVerdict,
} from "./entity.ts";
export {
  type AiPipelineReadCtx,
  createAiPipelineFeature,
  type GoldenRow,
  type GoldensQueryResult,
  goldenTableFromRegistry,
  type PolicyRevisionListEntry,
  resolveStepPolicy,
  type StepPolicyListEntry,
  stepPolicyRevisionAggregateId,
  stepPolicyRevisionTableFromRegistry,
} from "./feature.ts";
export { GoldenHandlers, GoldenQueries } from "./golden-screens.ts";
export { mergeStepPolicy, resolveStepParams, type StepPolicyRow } from "./handler.ts";
export { AiPipelineReasons } from "./reasons.ts";
export {
  describeParamsSchema,
  describeStepParams,
  type ParamsFieldDescriptor,
  type StepPolicyDescriptor,
} from "./schema-introspect.ts";
export {
  AI_PIPELINE_TENANT_DATA_FEATURE_NAME,
  aiPipelineTenantDataFeature,
} from "./tenant-data-feature.ts";
export {
  type AiStepSpec,
  type DryRunFn,
  type DryRunOutcome,
  defineAiStep,
  type PromptKeyScope,
  type PromptKeySource,
  resolvePromptKey,
  type StepPolicy,
} from "./types.ts";
