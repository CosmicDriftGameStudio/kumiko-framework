import type {
  HandlerContext,
  TemplateListVariableDef,
  TemplateScalarVariableDef,
  TemplateStepsVariableDef,
  TemplateVariableDef,
  TemplateVariables,
} from "@cosmicdrift/kumiko-framework/engine";
import { createI18n } from "@cosmicdrift/kumiko-framework/i18n";
import { escapeHtml } from "@cosmicdrift/kumiko-renderer/headless";

const SAMPLE_LINK = "https://example.com";
const SAMPLE_DATE = "2026-01-15";
const SAMPLE_LIST_ROWS = 3;

// A variable label, and the example of a text variable, is an i18n key or plain text; an unknown
// key reads as itself.
type LabelText = (label: string) => string;

function exampleFor(
  def: TemplateScalarVariableDef | TemplateStepsVariableDef,
  example: unknown,
  labelText: LabelText,
): unknown {
  const isText = def.type === "text" || def.type === "richText";
  return isText && typeof example === "string" ? labelText(example) : example;
}

function sampleScalar(
  name: string,
  def: TemplateScalarVariableDef | TemplateStepsVariableDef,
  labelText: LabelText,
): unknown {
  if (def.example !== undefined) return exampleFor(def, def.example, labelText);
  const label = def.label === undefined ? name : labelText(def.label);
  switch (def.type) {
    case "text":
    case "steps":
      return `[${label}]`;
    case "richText":
      return `<p>[${escapeHtml(label)}]</p>`;
    case "link":
      return SAMPLE_LINK;
    case "money":
      return 0;
    case "date":
      return SAMPLE_DATE;
    case "percent":
      return 0;
  }
}

function sampleRow(
  item: TemplateListVariableDef["item"],
  labelText: LabelText,
  given: Readonly<Record<string, unknown>> = {},
): Record<string, unknown> {
  const row: Record<string, unknown> = {};
  for (const [name, def] of Object.entries(item)) {
    row[name] = Object.hasOwn(given, name)
      ? exampleFor(def, given[name], labelText)
      : sampleScalar(name, def, labelText);
  }
  return { ...given, ...row };
}

function sampleList(def: TemplateListVariableDef, labelText: LabelText): Record<string, unknown>[] {
  const declared = (def.example ?? []).slice(0, SAMPLE_LIST_ROWS);
  // Declared rows are the whole sample: padding them shows rows the data does not have.
  if (declared.length > 0) return declared.map((given) => sampleRow(def.item, labelText, given));
  return Array.from({ length: SAMPLE_LIST_ROWS }, () => sampleRow(def.item, labelText));
}

function sampleValueFor(name: string, def: TemplateVariableDef, labelText: LabelText): unknown {
  // An images variable has no sample: file ids are record data, never preview content.
  if (def.type === "images") return [];
  return def.type === "list" ? sampleList(def, labelText) : sampleScalar(name, def, labelText);
}

// Declared examples win; the fallbacks are deterministic so a preview never differs between calls.
export function sampleValuesFor(
  variables: TemplateVariables,
  labelText: LabelText = (label) => label,
): Record<string, unknown> {
  const values: Record<string, unknown> = {};
  for (const [name, def] of Object.entries(variables)) {
    values[name] = sampleValueFor(name, def, labelText);
  }
  return values;
}

export function labelTextFor(ctx: HandlerContext, locale: string): LabelText {
  const i18n = createI18n(ctx.registry, { defaultLocale: "en" });
  return (label) => i18n.t(label, locale);
}
