// "Beispiele" screens: list, detail and form for goldens (ai-golden). The form cannot edit the
// jsonb fields (the framework renders them read-only), so add-golden takes JSON as text and
// parses it here. Creation itself is feature.ts's goldenCreator, injected so this file does not
// import it back.

import {
  type AccessRule,
  createSelectField,
  createTextField,
  defineEntityDetailHandler,
  defineEntityListHandler,
  defineWriteHandler,
  type FeatureRegistrar,
  type HandlerContext,
  type SessionUser,
  type WriteHandlerDef,
} from "@cosmicdrift/kumiko-framework/engine";
import { UnprocessableError } from "@cosmicdrift/kumiko-framework/errors";
import type {
  ActionFormScreenDefinition,
  EntityListScreenDefinition,
  ProjectionDetailScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import * as z from "zod";
import { aiGoldenEntity, GOLDEN_DESCRIPTION_MAX_CHARS, GOLDEN_ENTITY_NAME } from "./entity.ts";
import { AiPipelineReasons } from "./reasons.ts";
import { stepOptionsQuery } from "./step-display.ts";
import type { AiStepSpec } from "./types.ts";

export const GoldenHandlers = {
  add: "ai-pipeline:write:add-golden",
  create: "ai-pipeline:write:create-golden",
  delete: "ai-pipeline:write:delete-golden",
} as const;
export const GoldenQueries = { list: "ai-pipeline:query:goldens" } as const;
const GOLDEN_FORM_SCREEN_ID = "golden-form";
const GOLDEN_DETAIL_SCREEN_ID = "golden-detail";
const GOLDENS_SCREEN_ID = "goldens";
const GOLDEN_STEP_OPTIONS_QUERY_NAME = "golden-step-options";

export type NewGolden = {
  readonly stepKey: string;
  readonly input: unknown;
  readonly expectedOutput: unknown;
  readonly description?: string;
};

export type GoldenCreator = (
  ctx: HandlerContext,
  user: SessionUser,
  golden: NewGolden,
) => ReturnType<WriteHandlerDef["handler"]>;

const addGoldenSchema = z.object({
  stepKey: z.string().min(1),
  description: z.string().max(GOLDEN_DESCRIPTION_MAX_CHARS).optional(),
  inputJson: z.string(),
  expectedOutputJson: z.string(),
});

function parseJsonField(field: "inputJson" | "expectedOutputJson", raw: string): unknown {
  const invalid = () =>
    new UnprocessableError(AiPipelineReasons.goldenJsonInvalid, {
      message: `${field} is not valid JSON`,
      details: { field },
    });
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw invalid();
  }
  // The ai_goldens columns are NOT NULL, so a JSON null cannot be stored.
  if (parsed === null) throw invalid();
  return parsed;
}

function addGoldenHandler(createGolden: GoldenCreator, access: AccessRule) {
  return defineWriteHandler({
    name: "add-golden",
    description:
      "Adds a golden example for one declared AI step from the Beispiele form: the step, an optional note, the input as JSON text and the expected output as JSON text. Invalid JSON, empty text and the JSON value null are rejected with reason ai_pipeline.golden_json_invalid and the field name in the details (inputJson or expectedOutputJson). Same creation as create-golden, which takes the values as JSON directly. Returns the new record's id.",
    schema: addGoldenSchema,
    access,
    handler: async (event, ctx) => {
      const payload = event.payload;
      return createGolden(ctx, event.user, {
        stepKey: payload.stepKey,
        input: parseJsonField("inputJson", payload.inputJson),
        expectedOutput: parseJsonField("expectedOutputJson", payload.expectedOutputJson),
        ...(payload.description?.trim() && { description: payload.description }),
      });
    },
  });
}

const jsonText = (required = false) =>
  createTextField({ personal: false, reason: "is_business_data", multiline: true, required });

const formScreen = (access: AccessRule): ActionFormScreenDefinition => ({
  id: GOLDEN_FORM_SCREEN_ID,
  type: "actionForm",
  handler: GoldenHandlers.add,
  description: "ai-pipeline:golden.page.description",
  fields: {
    stepKey: createSelectField({
      options: [],
      required: true,
      display: "radio",
      optionsQuery: `ai-pipeline:query:${GOLDEN_STEP_OPTIONS_QUERY_NAME}`,
    }),
    description: createTextField({
      maxLength: GOLDEN_DESCRIPTION_MAX_CHARS,
      personal: false,
      reason: "is_business_data",
    }),
    inputJson: jsonText(true),
    expectedOutputJson: jsonText(true),
  },
  layout: {
    sections: [
      {
        title: "ai-pipeline:trial.section.step",
        description: "ai-pipeline:golden.section.step.description",
        fields: ["stepKey"],
      },
      {
        title: "ai-pipeline:golden.section.note",
        description: "ai-pipeline:golden.section.note.description",
        fields: ["description"],
      },
      {
        title: "ai-pipeline:trial.section.input",
        description: "ai-pipeline:golden.section.input.description",
        fields: ["inputJson"],
      },
      {
        title: "ai-pipeline:golden.section.expected",
        description: "ai-pipeline:golden.section.expected.description",
        fields: ["expectedOutputJson"],
      },
    ],
  },
  submitLabel: "ai-pipeline:golden.submit",
  redirect: { screen: GOLDEN_DETAIL_SCREEN_ID, idFrom: "id" },
  cancelTarget: GOLDENS_SCREEN_ID,
  access,
});

const entityFieldLabel = (name: string) => `ai-pipeline:entity:${GOLDEN_ENTITY_NAME}:field:${name}`;

const deleteAction = {
  kind: "writeHandler",
  id: "delete",
  icon: "trash",
  label: "ai-pipeline:golden.action.delete",
  handler: GoldenHandlers.delete,
  confirm: "ai-pipeline:golden.action.delete.confirm",
  style: "danger",
} as const;

const detailScreen = (access: AccessRule): ProjectionDetailScreenDefinition => ({
  id: GOLDEN_DETAIL_SCREEN_ID,
  type: "projectionDetail",
  query: `ai-pipeline:query:${GOLDEN_ENTITY_NAME}:detail`,
  listScreenId: GOLDENS_SCREEN_ID,
  header: {
    title: "stepKey",
    subtitle: ["description"],
  },
  fieldLabels: Object.fromEntries(
    ["input", "expectedOutput"].map((name) => [name, entityFieldLabel(name)]),
  ),
  layout: {
    sections: [
      {
        title: "ai-pipeline:trial.section.input",
        fields: [{ field: "input", renderer: { format: "json" } }],
      },
      {
        title: "ai-pipeline:golden.section.expected",
        fields: [{ field: "expectedOutput", renderer: { format: "json" } }],
      },
    ],
  },
  actions: [{ ...deleteAction, redirect: GOLDENS_SCREEN_ID }],
  access,
});

const goldensScreen = (access: AccessRule): EntityListScreenDefinition => ({
  id: GOLDENS_SCREEN_ID,
  type: "entityList",
  entity: GOLDEN_ENTITY_NAME,
  columns: ["stepKey", "description"],
  defaultSort: { field: "stepKey", dir: "asc" },
  createScreen: GOLDEN_FORM_SCREEN_ID,
  rowActions: [
    {
      kind: "navigate",
      id: "view",
      label: "ai-pipeline:golden.action.open",
      screen: GOLDEN_DETAIL_SCREEN_ID,
      entityId: "id",
      rowClick: true,
    },
    deleteAction,
  ],
  access,
});

export function registerGoldenScreens(
  r: FeatureRegistrar<string>,
  createGolden: GoldenCreator,
  access: AccessRule,
  steps: readonly AiStepSpec[],
): void {
  r.queryHandler(
    stepOptionsQuery(
      {
        name: GOLDEN_STEP_OPTIONS_QUERY_NAME,
        description:
          "Lists the declared AI steps as select options for the Beispiele form, under the Beispiele access rule: the translated step name as label and 'Used in: where it is used' as description.",
      },
      steps,
      access,
    ),
  );
  r.queryHandler(
    defineEntityListHandler(GOLDEN_ENTITY_NAME, aiGoldenEntity, {
      access,
      description:
        "Lists the tenant's golden examples (AI step, note, creation date) for the Beispiele screen.",
    }),
  );
  r.queryHandler(
    defineEntityDetailHandler(GOLDEN_ENTITY_NAME, aiGoldenEntity, {
      access,
      description: "Returns one golden example: AI step, note, input and expected output.",
    }),
  );
  r.writeHandler(addGoldenHandler(createGolden, access));
  r.screen(formScreen(access));
  r.screen(detailScreen(access));
  r.screen(goldensScreen(access));
  r.nav({
    id: GOLDENS_SCREEN_ID,
    label: "ai-pipeline:nav.goldens",
    icon: "clipboard-list",
    screen: `ai-pipeline:screen:${GOLDENS_SCREEN_ID}`,
    order: 50,
  });
}
