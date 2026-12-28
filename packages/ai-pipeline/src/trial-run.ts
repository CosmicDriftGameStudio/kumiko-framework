// "AI trial run": starts a dry-run from a standard actionForm, keeps the result as an
// ai-trial-run record, lists earlier runs and opens one as a projectionDetail. The run itself
// is feature.ts's executeDryRun, injected so this file does not import it back.

import {
  type AiCallsCosts,
  CONNECTION_OPTIONS_QUERY,
  MODEL_OPTIONS_QUERY,
  type ModelSettings,
  type TokenUsage,
} from "@cosmicdrift/kumiko-ai-foundation";
import {
  createEventStoreExecutor,
  entityTableFromRegistry,
  selectMany,
} from "@cosmicdrift/kumiko-framework/db";
import {
  type AccessRule,
  createSelectField,
  createTextField,
  defineEntityDetailHandler,
  defineEntityListHandler,
  defineQueryHandler,
  defineWriteHandler,
  type FeatureRegistrar,
  type HandlerContext,
  type QueryHandlerDef,
} from "@cosmicdrift/kumiko-framework/engine";
import { UnprocessableError } from "@cosmicdrift/kumiko-framework/errors";
import type {
  ActionFormScreenDefinition,
  ProjectionDetailScreenDefinition,
  ProjectionListScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { fieldOptionLabelKeyPrefix } from "@cosmicdrift/kumiko-renderer/headless";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { isPlainObject } from "@cosmicdrift/kumiko-types/type-guards";
import * as z from "zod";
import {
  aiGoldenEntity,
  aiTrialRunEntity,
  GOLDEN_DESCRIPTION_MAX_CHARS,
  GOLDEN_ENTITY_NAME,
  TRIAL_PROMPT_OVERRIDE_MAX_CHARS,
  TRIAL_RUN_VARIANTS,
  TRIAL_RUN_VERDICT_TONES,
  type TrialRunVerdict,
} from "./entity.ts";
import { AiPipelineReasons } from "./reasons.ts";
import { stepOptionsQuery, stepTranslator, withStepLabelPolicy } from "./step-display.ts";
import type { AiStepSpec } from "./types.ts";

export const TRIAL_RUN_ENTITY_NAME = "ai-trial-run";
export const TrialRunHandlers = { start: "ai-pipeline:write:start-dry-run" } as const;
const TRIAL_FORM_SCREEN_ID = "trial-form";
const TRIAL_RUN_DETAIL_SCREEN_ID = "trial-run-detail";
const TRIAL_RUNS_SCREEN_ID = "trial-runs";
const NO_PICK_LABEL = "ai-pipeline:trial.noPick";

export const TRIAL_RUN_SOURCES = ["golden", "record"] as const;

export type TrialRunSource =
  | { readonly kind: "golden"; readonly goldenId: string }
  | { readonly kind: "record"; readonly stepKey: string; readonly recordId: string };

export type ExecutedDryRun = {
  readonly example: { readonly stepKey: string; readonly input: unknown; readonly label: string };
  readonly output: unknown;
  readonly expectedOutput: unknown;
  /** null: nothing to compare (a record run has no expected output). */
  readonly matches: boolean | null;
  readonly usage: TokenUsage | null;
  readonly cost: { readonly totalCost: number } | null;
};

type TrialRunExecutor = (
  ctx: HandlerContext,
  payload: {
    readonly source: TrialRunSource;
    readonly modelSettings?: ModelSettings;
    readonly promptOverride?: string;
  },
  expectStepKey: string,
) => Promise<ExecutedDryRun>;

const TRIAL_OVERRIDE_ID_MAX_CHARS = 200;
export const START_DRY_RUN_RATE_LIMIT = {
  per: "user+handler",
  limit: 20,
  windowSeconds: 60,
} as const;

const startSchema = z.object({
  stepKey: z.string().min(1),
  goldenId: z.string().max(TRIAL_OVERRIDE_ID_MAX_CHARS).optional(),
  source: z.enum(TRIAL_RUN_SOURCES).default("golden"),
  recordId: z.string().max(TRIAL_OVERRIDE_ID_MAX_CHARS).optional(),
  variant: z.enum(TRIAL_RUN_VARIANTS).default("live"),
  promptOverride: z.string().max(TRIAL_PROMPT_OVERRIDE_MAX_CHARS).optional(),
  // "" is what a cleared select sends: no override.
  connectionId: z.string().max(TRIAL_OVERRIDE_ID_MAX_CHARS).optional(),
  model: z.string().max(TRIAL_OVERRIDE_ID_MAX_CHARS).optional(),
});
type StartPayload = z.infer<typeof startSchema>;

function filled(value: string | undefined): string | undefined {
  return value === undefined || value === "" ? undefined : value;
}

function trialSourceOf(payload: StartPayload): TrialRunSource {
  if (payload.source === "golden") {
    const goldenId = filled(payload.goldenId);
    if (goldenId === undefined) {
      throw new UnprocessableError(AiPipelineReasons.trialRunSourceMissing, {
        message: "choose a stored example",
        details: { field: "goldenId" },
      });
    }
    return { kind: "golden", goldenId };
  }
  const recordId = filled(payload.recordId);
  if (recordId === undefined) {
    throw new UnprocessableError(AiPipelineReasons.trialRunSourceMissing, {
      message: "choose a record",
      details: { field: "recordId" },
    });
  }
  return { kind: "record", stepKey: payload.stepKey, recordId };
}

function promptOverrideOf(payload: StartPayload): string | undefined {
  if (payload.variant !== "custom") return undefined;
  const customPrompt = filled(payload.promptOverride);
  if (customPrompt === undefined) {
    throw new UnprocessableError("ai_pipeline.trial_run_prompt_required", {
      message: "a custom variant needs a prompt text to try",
    });
  }
  return customPrompt;
}

function modelSettingsOverride(
  connectionId: string | undefined,
  model: string | undefined,
): { modelSettings?: { providerId?: string; model?: string } } {
  if (connectionId === undefined && model === undefined) return {};
  return {
    modelSettings: {
      ...(connectionId !== undefined && { providerId: connectionId }),
      ...(model !== undefined && { model }),
    },
  };
}

function verdictOf(step: AiStepSpec | undefined, executed: ExecutedDryRun): TrialRunVerdict {
  if (step?.exactOutput !== true || executed.matches === null) return "readonly";
  return executed.matches ? "match" : "differs";
}

function startHandler(
  steps: readonly AiStepSpec[],
  execute: TrialRunExecutor,
  costs: AiCallsCosts,
  access: AccessRule,
) {
  const byKey = new Map(steps.map((step) => [step.stepKey, step]));
  return defineWriteHandler({
    name: "start-dry-run",
    description:
      "Runs one AI step against a stored example (golden) like the dry-run query and keeps the result as a trial run: step, example, variant ('live' = the active prompt, 'custom' = a prompt text that is not saved), optional connection and model for this run only, the run's output, the expected output and a verdict (match or differs for a step that declares exactOutput, otherwise readonly: shown side by side, not judged). The example is a stored golden (source 'golden', goldenId) or, for a step that offers app records (trialInput), a record of the app (source 'record', recordId) whose input the app builds on the server; a record run has no expected output and its verdict is readonly. Returns the new record's id. A connection or model override needs the same permission as changing a prompt's model and must name one of the tenant's own connections; a platform connection is rejected with ai_pipeline.platform_connection_override, because the operator picks its model. Calls the real LLM provider, so every call spends provider budget. At most 20 runs per minute per user.",
    schema: startSchema,
    agent: { risk: "mid" },
    access,
    rateLimit: START_DRY_RUN_RATE_LIMIT,
    handler: async (event, ctx) => {
      const payload = event.payload;
      const connectionId = filled(payload.connectionId);
      const model = filled(payload.model);
      const source = trialSourceOf(payload);
      const promptOverride = promptOverrideOf(payload);
      const executed = await execute(
        ctx,
        {
          source,
          ...(promptOverride !== undefined && { promptOverride }),
          ...modelSettingsOverride(connectionId, model),
        },
        payload.stepKey,
      );
      const exec = createEventStoreExecutor(
        entityTableFromRegistry(ctx.registry, TRIAL_RUN_ENTITY_NAME, aiTrialRunEntity),
        aiTrialRunEntity,
        { entityName: TRIAL_RUN_ENTITY_NAME },
      );
      return exec.create(
        {
          id: crypto.randomUUID(),
          ranAt: Temporal.Now.instant(),
          stepKey: payload.stepKey,
          ...(source.kind === "golden"
            ? { goldenId: source.goldenId }
            : { recordId: source.recordId }),
          exampleLabel: executed.example.label.slice(0, GOLDEN_DESCRIPTION_MAX_CHARS),
          variant: payload.variant,
          ...(promptOverride !== undefined && { promptOverride }),
          ...(connectionId !== undefined && { connectionId }),
          ...(model !== undefined && { model }),
          input: executed.example.input,
          output: executed.output,
          ...(source.kind === "golden" && { expectedOutput: executed.expectedOutput }),
          verdict: verdictOf(byKey.get(payload.stepKey), executed),
          tokens:
            executed.usage === null ? 0 : executed.usage.inputTokens + executed.usage.outputTokens,
          ...(costs === "shown" && executed.cost !== null && { costUsd: executed.cost.totalCost }),
        },
        event.user,
        ctx.db,
      );
    },
  });
}

type GoldenOptionRow = {
  readonly id: string;
  readonly stepKey: string;
  readonly description: string | null;
};

function exampleOptionsQuery(steps: readonly AiStepSpec[], access: AccessRule) {
  return defineQueryHandler({
    name: "trial-example-options",
    description:
      "Lists the stored examples (goldens) of the chosen AI step (all steps without a stepKey) as select options for the KI-Probelauf form, labelled 'step name · example note'.",
    schema: z.object({ stepKey: z.string().optional() }),
    access,
    agent: { expose: false },
    handler: async (query, ctx) => {
      const { stepKey } = query.payload;
      const { stepName } = stepTranslator(steps, ctx);
      // Read directly: a nested dispatch of the goldens query would check `access` on top of
      // `dryRunAccess`, so a trial runner outside `access` would get no examples.
      const goldens = await selectMany<GoldenOptionRow>(
        ctx.db,
        entityTableFromRegistry(ctx.registry, GOLDEN_ENTITY_NAME, aiGoldenEntity),
        {
          tenantId: ctx.user.tenantId,
          ...(stepKey !== undefined && stepKey !== "" && { stepKey }),
        },
      );
      return {
        rows: goldens.map((golden) => ({
          value: golden.id,
          label: `${stepName(golden.stepKey)} · ${golden.description ?? golden.id}`,
        })),
      };
    },
  });
}

function recordOptionsQuery(steps: readonly AiStepSpec[], access: AccessRule) {
  const byKey = new Map(steps.map((step) => [step.stepKey, step]));
  return defineQueryHandler({
    name: "trial-record-options",
    description:
      "Lists the app records the chosen AI step offers as trial input (AiStepSpec.trialInput) as select options for the KI-Probelauf form; empty without a step or when the step offers none.",
    schema: z.object({ stepKey: z.string().optional() }),
    access,
    agent: { expose: false },
    handler: async (query, ctx) => {
      const step = byKey.get(query.payload.stepKey ?? "");
      if (step?.trialInput === undefined) return { rows: [] };
      return { rows: await step.trialInput.listRecords(ctx) };
    },
  });
}

const text = (multiline = false) =>
  createTextField({ personal: false, reason: "is_business_data", multiline });

const formScreen = (access: AccessRule): ActionFormScreenDefinition => ({
  id: TRIAL_FORM_SCREEN_ID,
  type: "actionForm",
  handler: TrialRunHandlers.start,
  description: "ai-pipeline:trial.page.description",
  fields: {
    stepKey: createSelectField({
      options: [],
      required: true,
      display: "radio",
      optionsQuery: "ai-pipeline:query:trial-step-options",
    }),
    source: createSelectField({ options: TRIAL_RUN_SOURCES, default: "golden", display: "radio" }),
    goldenId: createSelectField({
      options: [],
      optionsQuery: "ai-pipeline:query:trial-example-options",
      optionsQueryPayload: { stepKey: { field: "stepKey" } },
    }),
    recordId: createSelectField({
      options: [],
      optionsQuery: "ai-pipeline:query:trial-record-options",
      optionsQueryPayload: { stepKey: { field: "stepKey" } },
    }),
    variant: createSelectField({ options: TRIAL_RUN_VARIANTS, default: "live" }),
    promptOverride: text(true),
    connectionId: createSelectField({
      options: [],
      optionsQuery: CONNECTION_OPTIONS_QUERY,
      optionsQueryPayload: { capability: "text", emptyLabel: NO_PICK_LABEL },
    }),
    // An empty connection offers no model: the server refuses a model without a connection.
    model: createSelectField({
      options: [],
      optionsQuery: MODEL_OPTIONS_QUERY,
      optionsQueryPayload: {
        capability: "text",
        connectionId: { field: "connectionId" },
        emptyLabel: NO_PICK_LABEL,
      },
    }),
  },
  layout: {
    sections: [
      {
        title: "ai-pipeline:trial.section.step",
        description: "ai-pipeline:trial.section.step.description",
        fields: ["stepKey"],
      },
      {
        title: "ai-pipeline:trial.section.example",
        description: "ai-pipeline:trial.section.example.description",
        fields: [
          { field: "source" },
          { field: "goldenId", visible: { field: "source", eq: "golden" } },
          { field: "recordId", visible: { field: "source", eq: "record" } },
        ],
      },
      {
        title: "ai-pipeline:trial.section.variant",
        description: "ai-pipeline:trial.section.variant.description",
        columns: 2,
        fields: [
          { field: "variant", span: 2 },
          { field: "promptOverride", span: 2, visible: { field: "variant", eq: "custom" } },
        ],
      },
      {
        title: "ai-pipeline:trial.section.model",
        description: "ai-pipeline:trial.section.model.description",
        columns: 2,
        fields: ["connectionId", "model"],
      },
    ],
  },
  submitLabel: "ai-pipeline:trial.submit",
  redirect: { screen: TRIAL_RUN_DETAIL_SCREEN_ID, idFrom: "id" },
  cancelTarget: false,
  access,
});

const entityFieldLabel = (name: string) =>
  `ai-pipeline:entity:${TRIAL_RUN_ENTITY_NAME}:field:${name}`;

const entityFieldOptionKeyPrefix = (name: string) =>
  fieldOptionLabelKeyPrefix("ai-pipeline", TRIAL_RUN_ENTITY_NAME, name);

const createDetailScreen = (
  costs: AiCallsCosts,
  access: AccessRule,
): ProjectionDetailScreenDefinition => ({
  id: TRIAL_RUN_DETAIL_SCREEN_ID,
  type: "projectionDetail",
  query: `ai-pipeline:query:${TRIAL_RUN_ENTITY_NAME}:detail`,
  listScreenId: TRIAL_RUNS_SCREEN_ID,
  header: {
    title: "stepLabel",
    subtitle: "exampleLabel",
    status: "verdict",
    statusTones: { match: "ok", differs: "warn", readonly: "neutral" },
  },
  metrics: [
    { field: "tokens", label: entityFieldLabel("tokens") },
    ...(costs === "shown" ? [{ field: "costUsd", label: entityFieldLabel("costUsd") }] : []),
  ],
  fieldLabels: Object.fromEntries(
    ["input", "output", "expectedOutput", "tokens", ...(costs === "shown" ? ["costUsd"] : [])].map(
      (name) => [name, entityFieldLabel(name)],
    ),
  ),
  layout: {
    sections: [
      {
        title: "ai-pipeline:trial.section.input",
        fields: [{ field: "input", renderer: { format: "json" } }],
      },
      {
        title: "ai-pipeline:trial.section.compare",
        columns: 2,
        fields: [
          { field: "output", renderer: { format: "json" } },
          { field: "expectedOutput", renderer: { format: "json" } },
        ],
      },
    ],
  },
  actions: [
    {
      kind: "navigate",
      id: "again",
      icon: "refresh",
      label: "ai-pipeline:trial.action.again",
      screen: TRIAL_FORM_SCREEN_ID,
    },
  ],
  access,
});

// A projectionList, not an entityList: stepLabel is computed per row by the list query and is not an entity field.
// The list handler can only order by ranAt, so every other column opts out of sorting (a header click would 400).
const runsScreen = (access: AccessRule): ProjectionListScreenDefinition => ({
  id: TRIAL_RUNS_SCREEN_ID,
  type: "projectionList",
  query: `ai-pipeline:query:${TRIAL_RUN_ENTITY_NAME}:list`,
  columns: [
    { field: "ranAt", label: entityFieldLabel("ranAt"), renderer: { format: "timestamp" } },
    { field: "stepLabel", label: entityFieldLabel("stepLabel"), sortable: false },
    { field: "exampleLabel", label: entityFieldLabel("exampleLabel"), sortable: false },
    {
      field: "variant",
      label: entityFieldLabel("variant"),
      renderer: { format: "enumOption", keyPrefix: entityFieldOptionKeyPrefix("variant") },
      sortable: false,
    },
    {
      field: "tokens",
      label: entityFieldLabel("tokens"),
      valueType: "number",
      hideOnNarrow: true,
      sortable: false,
    },
    {
      field: "verdict",
      label: entityFieldLabel("verdict"),
      renderer: {
        format: "enumOption",
        keyPrefix: entityFieldOptionKeyPrefix("verdict"),
        tones: TRIAL_RUN_VERDICT_TONES,
      },
      hideOnNarrow: true,
      sortable: false,
    },
  ],
  defaultSort: { field: "ranAt", dir: "desc" },
  rowActions: [
    {
      kind: "navigate",
      id: "view",
      label: "ai-pipeline:trial.action.open",
      screen: TRIAL_RUN_DETAIL_SCREEN_ID,
      entityId: "id",
      rowClick: true,
    },
  ],
  access,
});

function withoutCostUsd(value: unknown): unknown {
  if (!isPlainObject(value)) return value;
  const { costUsd: _costUsd, ...rest } = value;
  return Array.isArray(rest["rows"]) ? { ...rest, rows: rest["rows"].map(withoutCostUsd) } : rest;
}

// The entity field stays in the schema, so the generated list and detail answers carry costUsd
// (null for runs saved without a cost) unless it is stripped here.
function withCostsPolicy(handler: QueryHandlerDef, costs: AiCallsCosts): QueryHandlerDef {
  if (costs === "shown") return handler;
  return {
    ...handler,
    handler: async (query, ctx) => withoutCostUsd(await handler.handler(query, ctx)),
  };
}

export function registerTrialRun(
  r: FeatureRegistrar<string>,
  steps: readonly AiStepSpec[],
  execute: TrialRunExecutor,
  costs: AiCallsCosts,
  access: AccessRule,
): void {
  r.entity(aiTrialRunEntity);
  r.queryHandler(
    withStepLabelPolicy(
      withCostsPolicy(
        defineEntityListHandler(TRIAL_RUN_ENTITY_NAME, aiTrialRunEntity, {
          access,
          description: "Lists the tenant's saved KI-Probelauf runs.",
        }),
        costs,
      ),
      steps,
    ),
  );
  r.queryHandler(
    withStepLabelPolicy(
      withCostsPolicy(
        defineEntityDetailHandler(TRIAL_RUN_ENTITY_NAME, aiTrialRunEntity, {
          access,
          description: `Returns one saved KI-Probelauf run: step, example, variant, model override, input, output, expected output, verdict, tokens${costs === "shown" ? " and cost" : ""}.`,
        }),
        costs,
      ),
      steps,
    ),
  );
  r.queryHandler(
    stepOptionsQuery(
      {
        name: "trial-step-options",
        description:
          "Lists the declared AI steps as select options for the KI-Probelauf form: the translated step name as label (the step key when none is declared or translated) and 'Used in: where it is used' as description (omitted when the usedIn key has no translation).",
      },
      steps,
      access,
    ),
  );
  r.queryHandler(exampleOptionsQuery(steps, access));
  r.queryHandler(recordOptionsQuery(steps, access));
  r.writeHandler(startHandler(steps, execute, costs, access));
  r.screen(formScreen(access));
  r.screen(createDetailScreen(costs, access));
  r.screen(runsScreen(access));
  r.nav({
    id: TRIAL_FORM_SCREEN_ID,
    label: "ai-pipeline:nav.trialForm",
    icon: "wand",
    screen: `ai-pipeline:screen:${TRIAL_FORM_SCREEN_ID}`,
    order: 51,
  });
  r.nav({
    id: TRIAL_RUNS_SCREEN_ID,
    label: "ai-pipeline:nav.trialRuns",
    icon: "clock",
    screen: `ai-pipeline:screen:${TRIAL_RUNS_SCREEN_ID}`,
    order: 52,
  });
}
