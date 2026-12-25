// Server-side display text of AI steps: `label` and `usedIn` are i18n keys, resolved with the
// request locale so saved trial runs follow the viewer's language instead of the runner's.

import {
  type AccessRule,
  defineQueryHandler,
  type HandlerContext,
  type QueryHandlerDef,
} from "@cosmicdrift/kumiko-framework/engine";
import { createI18n } from "@cosmicdrift/kumiko-framework/i18n";
import { isPlainObject } from "@cosmicdrift/kumiko-types/type-guards";
import * as z from "zod";
import type { AiStepSpec } from "./types.ts";

const USED_IN_KEY = "ai-pipeline:trial.usedIn";

type DisplayContext = Pick<HandlerContext, "registry" | "locale">;

export type StepTranslator = {
  readonly t: (key: string, params?: Readonly<Record<string, unknown>>) => string;
  readonly stepName: (stepKey: string) => string;
  readonly usedInText: (step: AiStepSpec) => string | undefined;
};

export function stepTranslator(steps: readonly AiStepSpec[], ctx: DisplayContext): StepTranslator {
  const i18n = createI18n(ctx.registry, { defaultLocale: "en" });
  const byKey = new Map(steps.map((step) => [step.stepKey, step]));
  const t: StepTranslator["t"] = (key, params) => i18n.t(key, ctx.locale, params);
  // i18n returns the key itself when no translation exists.
  const translatedOrUndefined = (key: string | undefined): string | undefined => {
    if (key === undefined) return undefined;
    const translated = t(key);
    return translated === key ? undefined : translated;
  };
  return {
    t,
    stepName: (stepKey) => translatedOrUndefined(byKey.get(stepKey)?.label) ?? stepKey,
    usedInText: (step) => translatedOrUndefined(step.usedIn),
  };
}

function withStepLabel(value: unknown, translator: StepTranslator): unknown {
  if (!isPlainObject(value)) return value;
  if (Array.isArray(value["rows"])) {
    return { ...value, rows: value["rows"].map((row) => withStepLabel(row, translator)) };
  }
  const stepKey = value["stepKey"];
  if (typeof stepKey !== "string") return value;
  return { ...value, stepLabel: translator.stepName(stepKey) };
}

// stepLabel is not stored; the list and detail answers get it per row from the current step list.
export function withStepLabelPolicy(
  handler: QueryHandlerDef,
  steps: readonly AiStepSpec[],
): QueryHandlerDef {
  return {
    ...handler,
    handler: async (query, ctx) =>
      withStepLabel(await handler.handler(query, ctx), stepTranslator(steps, ctx)),
  };
}

// One query per form, so each form's options follow that form's access rule.
export function stepOptionsQuery(
  definition: { readonly name: string; readonly description: string },
  steps: readonly AiStepSpec[],
  access: AccessRule,
) {
  return defineQueryHandler({
    name: definition.name,
    description: definition.description,
    schema: z.object({}),
    access,
    agent: { expose: false },
    handler: async (_query, ctx) => {
      const { t, stepName, usedInText } = stepTranslator(steps, ctx);
      return {
        rows: steps.map((step) => {
          const usedIn = usedInText(step);
          return {
            value: step.stepKey,
            label: stepName(step.stepKey),
            ...(usedIn !== undefined && { description: t(USED_IN_KEY, { usedIn }) }),
          };
        }),
      };
    },
  });
}
