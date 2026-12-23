import { qualifyEntityName } from "../qualified-name.ts";
import { isFieldsEditSection, normalizeEditField, sectionFieldSpecs } from "../screen-helpers.ts";
import type { FeatureDefinition } from "../types/index.ts";
import type { ScreenDefinition } from "../types/screen.ts";
import { bootRuleError } from "./boot-rule.ts";
import { screenPlace } from "./place.ts";
import { rowFieldExtractorKeys, validateDrawerPrefillKeys } from "./screens.ts";
import { SCREEN_RULES } from "./screens-rules.ts";
import { collectUrlPrefillSourcesByScreenQn } from "./url-prefill-fields.ts";
import type { NavigateParamsSource } from "./url-prefill-navigate-actions.ts";

type SubmitPrefilledScreen = {
  readonly featureName: string;
  readonly screenId: string;
  readonly screen: Extract<ScreenDefinition, { type: "actionForm" | "secretMint" }>;
};

// submitPrefilled lets an unchanged form submit, so a required field the layout
// hides must be seeded by a navigate param — nothing else can ever fill it. The
// param keys of every source (incl. metric/subtitle navigates and the implicit
// relatedList parent id) must also be fields the renderer would actually prefill.
export function validateSubmitPrefilledHiddenFields(features: readonly FeatureDefinition[]): void {
  const sourcesByScreenQn = collectUrlPrefillSourcesByScreenQn(features);
  for (const feature of features) {
    for (const [screenId, screen] of Object.entries(feature.screens)) {
      if (screen.type !== "actionForm" && screen.type !== "secretMint") continue;
      if (screen.submitPrefilled !== true) continue;
      const sources = sourcesByScreenQn.get(qualifyEntityName(feature.name, "screen", screenId));
      validateSubmitPrefilledScreen({ featureName: feature.name, screenId, screen }, sources ?? []);
    }
  }
}

function validateSubmitPrefilledScreen(
  target: SubmitPrefilledScreen,
  sources: readonly NavigateParamsSource[],
): void {
  const { featureName, screenId, screen } = target;
  for (const source of sources) {
    if (source.viaDrawer) continue;
    validateDrawerPrefillKeys(
      source.sourceLabel,
      "navigate-target",
      screenId,
      screen,
      source.params,
    );
  }
  // A `load` form is seeded from the loaded record, not from navigate params.
  if (screen.type === "actionForm" && screen.load !== undefined) return;
  const seeded = new Set(sources.flatMap((source) => rowFieldExtractorKeys(source.params)));
  const specs = screen.layout.sections
    .filter(isFieldsEditSection)
    .flatMap((section) => sectionFieldSpecs(section).map(normalizeEditField));
  for (const spec of specs) {
    if (spec.visible !== false || seeded.has(spec.field)) continue;
    const fieldDef = screen.fields[spec.field];
    if (fieldDef === undefined || !("required" in fieldDef) || fieldDef.required !== true) {
      continue;
    }
    throw bootRuleError(SCREEN_RULES.submitPrefilledHiddenRequired, {
      message:
        `${screenPlace(featureName, screenId)} (${screen.type}) sets submitPrefilled but ` +
        `hides required field "${spec.field}" (visible: false) and no navigate action passes it in ` +
        `params — the field could never get a value and the form could never submit. Add ` +
        `"${spec.field}" to the params of a navigate action targeting this screen, make the field ` +
        `visible, or drop required.`,
    });
  }
}
