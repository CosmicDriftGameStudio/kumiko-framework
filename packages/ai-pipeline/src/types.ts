// Policy-as-Data types for the AI-Pipeline.
//
// **Why not the framework's `StepDef`/`defineStep`:** that registry keys the
// step *vocabulary* by `kind` ("compute", "aggregate.create") — one entry per
// step type, process-global, no tenant dimension. What the tenant edits is a
// single step *instance* inside one pipeline, identified by `stepKey`. The two
// are orthogonal.

import type { ModelSettings, TokenUsage } from "@cosmicdrift/kumiko-ai-foundation";
import type { HandlerContext } from "@cosmicdrift/kumiko-framework/engine";
import type * as z from "zod";

/** The live-editable slice of one AI-pipeline step. */
export type StepPolicy = {
  readonly enabled: boolean;
  readonly params: Record<string, unknown>;
};

export type DryRunOutcome = {
  readonly output: unknown;
  readonly usage?: TokenUsage;
  /** Model that actually answered, from `ChatResponse.respondedModel` —
   *  preferred over the pinned prompt model, mirroring
   *  ai-foundation's cost-resolution: a routed or aliased swap is priced
   *  at what ran. */
  readonly respondedModel?: string;
};

/**
 * Executes one step's request/response logic for the AI trial run / dry-run:
 * real `HandlerContext` (so `resolveProviderForModelSettings`
 * works unchanged), no domain persist. Step-specific (each step builds
 * its own request) — declared per step instance
 * because that wiring only exists at the pipeline-composition call site, the
 * same reason `AiStepSpec` itself is author-declared rather than centrally
 * registered.
 */
export type DryRunFn = (
  ctx: HandlerContext,
  tenantId: string,
  input: unknown,
  policy: StepPolicy,
  modelSettings: ModelSettings,
  promptOverride: string | undefined,
) => Promise<DryRunOutcome>;

/**
 * What can vary a prompt key at run time. `locale` is the request locale of the calling context
 * (`ctx.locale`); the framework has no market concept, so `market` stays absent unless a
 * caller that knows it passes it.
 */
export type PromptKeyScope = { readonly market?: string; readonly locale?: string };

/** A fixed prompt-store key, or one derived per market/locale. */
export type PromptKeySource = string | ((scope: PromptKeyScope) => string);

/** Resolves a spec's prompt key; admin lists with no scope pass `{}`. */
export function resolvePromptKey(source: PromptKeySource, scope: PromptKeyScope = {}): string {
  return typeof source === "function" ? source(scope) : source;
}

/** Author-side declaration of one step instance: identity, param contract, defaults. */
export type AiStepSpec = {
  readonly stepKey: string;
  readonly paramsSchema: z.ZodType<Record<string, unknown>>;
  readonly defaults: StepPolicy;
  /** prompt-store key whose model settings dry-run merges ad-hoc settings over. */
  readonly promptKey?: PromptKeySource;
  /**
   * The step's output is exact enough (a category, a flag) to compare with a golden's expected
   * output. Free text never matches byte for byte, so without this the trial run shows both side
   * by side and gives no verdict.
   */
  readonly exactOutput?: boolean;
  /** i18n key of the operator-facing step name, translated per request locale; `stepKey` shows when it is missing or untranslated. */
  readonly label?: string;
  /** i18n key of the "Area › Screen" text shown in the trial-run step picker, translated per request locale. */
  readonly usedIn?: string;
  /** Code default for provider/model/effort/maxTokens while the prompt revision sets none. */
  readonly promptFallbackSettings?: ModelSettings;
  /** Absent = the step declares no dry-run runner; dry-run then 422s. */
  readonly dryRun?: DryRunFn;
  /** Lets the AI trial run run this step on a record of the app instead of a stored golden; the app builds the step input on the server. */
  readonly trialInput?: {
    /** The records offered in the trial form, as select options. */
    readonly listRecords: (
      ctx: HandlerContext,
    ) => Promise<readonly { readonly value: string; readonly label: string }[]>;
    /** The step input in the shape `dryRun` takes, built from one record; undefined when the record does not exist. */
    readonly resolveInput: (
      ctx: HandlerContext,
      recordId: string,
    ) => Promise<{ readonly input: unknown; readonly label: string } | undefined>;
  };
};

export function defineAiStep(spec: AiStepSpec): AiStepSpec {
  return spec;
}
