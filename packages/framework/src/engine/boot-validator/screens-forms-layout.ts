import { compareByCodepoint } from "../../utils/compare.ts";
import { isKebabSegment } from "../qualified-name.ts";
import {
  conditionFields,
  type FieldsOrGroupsSection,
  isExtensionEditSection,
  isFieldsEditSection,
  isWriteFormEditSection,
  normalizeEditField,
  sectionFieldSpecs,
} from "../screen-helpers.ts";
import type { FeatureDefinition } from "../types/index.ts";
import type {
  EditExtensionSection,
  EditFieldsSection,
  EditLayout,
  EditSectionSpec,
} from "../types/screen.ts";
import { bootRuleError } from "./boot-rule.ts";
import { assertConditionShape } from "./condition-shape.ts";
import { rejectFieldActions } from "./screens-field-actions.ts";
import { validatePrefill } from "./screens-forms-entity-fields.ts";
import { validateFieldFormRefs, validateFillActionTarget } from "./screens-forms-field-extras.ts";
import { FORM_LAYOUT_RULES } from "./screens-forms-layout-rules.ts";
import type { ScreenValidationContext } from "./screens-kind-shared.ts";
import type { ScreenSite } from "./screens-nav-targets.ts";

// Shared by projectionDetail and entityEdit: a tab strip needs something to
// label each tab with and a stable id per tab — the id anchors the ?tab=
// param on projectionDetail and the jump-to-erroring-tab logic on entityEdit.
export function validateTabSections(
  site: ScreenSite,
  allSections: readonly { readonly id?: string; readonly title?: string }[],
): void {
  const { screenKind: screenType } = site;
  const { where } = site;
  // projectionDetail: adjacent sections sharing an id are the blocks of one tab.
  const continuesPreviousTab = (id: string | undefined, index: number): boolean =>
    screenType === "projectionDetail" && id !== undefined && id === allSections[index - 1]?.id;
  const sections = allSections.filter((section, index) => !continuesPreviousTab(section.id, index));
  if (sections.length < 2) {
    throw bootRuleError(FORM_LAYOUT_RULES.tabsTooFewSections, {
      message:
        `${where} has mode: "tabs" but only ` +
        `${sections.length} section(s) — tabs need at least 2 sections.`,
    });
  }
  const tabIds = new Set<string>();
  sections.forEach((section, index) => {
    tabIds.add(validateTab(where, section, index, tabIds));
  });
}

function validateTab(
  where: string,
  section: { readonly id?: string; readonly title?: string },
  index: number,
  takenIds: ReadonlySet<string>,
): string {
  if (section.title === undefined || section.title.trim().length === 0) {
    throw bootRuleError(FORM_LAYOUT_RULES.tabTitleMissing, {
      message:
        `${where} has mode: "tabs" but ` +
        `sections[${index}] has no title — every tab needs a title.`,
    });
  }
  if (section.id === undefined || section.id.trim().length === 0) {
    throw bootRuleError(FORM_LAYOUT_RULES.tabIdMissing, {
      message:
        `${where} has mode: "tabs" but ` +
        `sections[${index}] ("${section.title}") has no id — every tab needs a stable id.`,
    });
  }
  if (!isKebabSegment(section.id)) {
    throw bootRuleError(FORM_LAYOUT_RULES.tabIdNotKebab, {
      message:
        `${where} sections[${index}] ` +
        `("${section.title}") has id "${section.id}" — must be kebab-case.`,
    });
  }
  if (takenIds.has(section.id)) {
    throw bootRuleError(FORM_LAYOUT_RULES.tabIdDuplicate, {
      message:
        `${where} has duplicate tab id ` +
        `"${section.id}" (sections[${index}]). Give each tab section a unique id.`,
    });
  }
  return section.id;
}

type WizardScreenType = "entityEdit" | "actionForm" | "configEdit" | "secretMint";

// Wizard layouts (mode: "wizard") need >= 2 titled sections — a single or
// untitled step would leave the progress indicator blank, so both fail at
// boot rather than as a broken step UI.
export function validateWizardLayout(
  ctx: ScreenValidationContext,
  site: ScreenSite<WizardScreenType>,
  layout: EditLayout,
  inlineFieldNames?: ReadonlySet<string>,
): void {
  const { screenKind: screenType } = site;
  const { where } = site;
  // entityEdit renders tabs like wizard steps: every section stays mounted,
  // submit validates across all of them, and a field error jumps to the tab
  // holding it. The other three have no such jump — actionForm and
  // secretMint are one-shot forms, configEdit fires a write per field — so a
  // required field on a hidden tab would still block their submit silently.
  if (layout.mode === "tabs") {
    if (screenType !== "entityEdit") {
      throw bootRuleError(FORM_LAYOUT_RULES.tabsUnsupportedScreenType, {
        message:
          `${where} sets mode: "tabs" — tabs are only ` +
          `supported on projectionDetail and entityEdit. Use mode: "wizard" or "single" instead.`,
      });
    }
    validateTabSections(site, layout.sections);
  }
  if (layout.draft === true) validateDraft(where, layout, ctx.featureMap);
  validateWizardOptions(where, layout, inlineFieldNames);
  // skip: mode omitted/"single" — no wizard constraints apply.
  if (layout.mode !== "wizard") return;
  validateWizardSteps(where, layout);
}

// "form-draft" is hardcoded because the framework layer must not depend on
// @cosmicdrift/kumiko-bundled-features — same precedence as the
// "user-data-rights" check in gdpr-storage.ts.
function validateDraft(
  where: string,
  layout: EditLayout,
  featureMap: ReadonlyMap<string, FeatureDefinition>,
): void {
  if (layout.mode !== "wizard") {
    throw bootRuleError(FORM_LAYOUT_RULES.draftWithoutWizard, {
      message:
        `${where} sets draft: true but ` +
        `mode is not "wizard" — draft persistence only applies to wizard layouts. Remove ` +
        `draft: true or set mode: "wizard".`,
    });
  }
  if (!featureMap.has("form-draft")) {
    throw bootRuleError(FORM_LAYOUT_RULES.draftFeatureMissing, {
      message:
        `${where} sets draft: true but the ` +
        `bundled feature "form-draft" is not mounted — every resume would silently lose its ` +
        `values. Add createFormDraftFeature() from @cosmicdrift/kumiko-bundled-features to the app's ` +
        `feature list.`,
    });
  }
}

function validateWizardSteps(where: string, layout: EditLayout): void {
  if (layout.sections.length < 2) {
    throw bootRuleError(FORM_LAYOUT_RULES.wizardTooFewSections, {
      message:
        `${where} has mode: "wizard" but only ` +
        `${layout.sections.length} section(s) — a wizard needs at least 2 sections (one per step).`,
    });
  }
  layout.sections.forEach((section, index) => {
    if (section.title === undefined || section.title.trim().length === 0) {
      throw bootRuleError(FORM_LAYOUT_RULES.wizardStepTitleMissing, {
        message:
          `${where} has mode: "wizard" but ` +
          `sections[${index}] has no title — every wizard step needs a title.`,
      });
    }
  });
}

function sectionFieldNamesOf(section: EditFieldsSection): readonly string[] {
  return sectionFieldSpecs(section).map((spec) => normalizeEditField(spec).field);
}

// An actionForm's own `fields` count too: extension steps (a wizard with no fields section) keep their values there.
function wizardFieldNames(
  layout: EditLayout,
  inlineFieldNames: ReadonlySet<string> | undefined,
): ReadonlySet<string> {
  return new Set([
    ...(inlineFieldNames ?? []),
    ...layout.sections.filter(isFieldsEditSection).flatMap(sectionFieldNamesOf),
  ]);
}

function hasSummaryField(section: EditSectionSpec): boolean {
  const canSummarize = isFieldsEditSection(section) || section.kind === "extension";
  return canSummarize && section.summaryField !== undefined;
}

function usesWizardOption(layout: EditLayout): boolean {
  const wizard = layout.wizard;
  const wizardOptions = [
    wizard?.saveAndCloseOnCreate,
    wizard?.submitDisabledWhen,
    wizard?.aside?.finishDescription,
  ];
  return (
    wizardOptions.some((option) => option !== undefined) || layout.sections.some(hasSummaryField)
  );
}

function validateWizardOptions(
  where: string,
  layout: EditLayout,
  inlineFieldNames: ReadonlySet<string> | undefined,
): void {
  if (layout.mode !== "wizard") {
    if (usesWizardOption(layout)) {
      throw bootRuleError(FORM_LAYOUT_RULES.wizardOptionWithoutWizard, {
        message: `${where} sets a wizard-only layout option but mode is not "wizard". Remove it or set mode: "wizard".`,
      });
    }
    // skip: the remaining checks only apply to wizards
    return;
  }
  const allFieldNames = wizardFieldNames(layout, inlineFieldNames);
  for (const section of layout.sections) {
    validateSummaryField(where, section, allFieldNames);
  }
  validateSubmitDisabledWhen(where, layout, allFieldNames);
}

function validateSummaryField(
  where: string,
  section: EditSectionSpec,
  allFieldNames: ReadonlySet<string>,
): void {
  if (
    section.kind === "extension" &&
    section.summaryField !== undefined &&
    !allFieldNames.has(section.summaryField)
  ) {
    throw bootRuleError(FORM_LAYOUT_RULES.wizardSummaryFieldUnknown, {
      message: `${where} extension section "${section.title}" sets summaryField "${section.summaryField}", which is not a field of the screen. Use a field name declared in the screen's fields or a fields section.`,
    });
  }
  // skip: only a fields section lists its own fields
  if (!isFieldsEditSection(section)) return;
  const ownNames = sectionFieldNamesOf(section);
  if (section.summaryField !== undefined && !ownNames.includes(section.summaryField)) {
    throw bootRuleError(FORM_LAYOUT_RULES.wizardSummaryFieldUnknown, {
      message: `${where} section "${section.title ?? ""}" sets summaryField "${section.summaryField}", which is not a field of that section. Use a field name declared in the section.`,
    });
  }
}

function validateSubmitDisabledWhen(
  where: string,
  layout: EditLayout,
  allFieldNames: ReadonlySet<string>,
): void {
  const condition = layout.wizard?.submitDisabledWhen;
  // skip: no condition object, nothing reads field names
  if (typeof condition !== "object") return;
  assertConditionShape(`${where} layout.wizard.submitDisabledWhen`, condition);
  for (const name of conditionFields(condition)) {
    if (allFieldNames.has(name)) continue;
    throw bootRuleError(FORM_LAYOUT_RULES.wizardSubmitConditionFieldUnknown, {
      message: `${where} layout.wizard.submitDisabledWhen names field "${name}", which no section declares. Use a field name declared in one of the sections.`,
    });
  }
}

// `fields`/`groups` are mutually exclusive on a fields-kind section; shared by
// every EditLayout-walking screen type instead of four hand-rolled copies.
export function validateFieldsXorGroups(
  errorPrefix: string,
  section: FieldsOrGroupsSection & { readonly title?: string },
): void {
  if (section.fields !== undefined && section.groups !== undefined) {
    throw bootRuleError(FORM_LAYOUT_RULES.sectionFieldsAndGroups, {
      message:
        `${errorPrefix} section "${section.title}" declares both fields and groups — remove ` +
        `\`fields: []\` when using groups.`,
    });
  }
  if ((section.fields?.length ?? 0) === 0 && (section.groups?.length ?? 0) === 0) {
    throw bootRuleError(FORM_LAYOUT_RULES.sectionEmpty, {
      message:
        `${errorPrefix} has a section "${section.title}" with zero fields — drop the section or add ` +
        `fields (or groups) to it.`,
    });
  }
}

export type InlineFormFields = {
  readonly fieldNames: ReadonlySet<string>;
  readonly fieldDefs: Readonly<Record<string, { readonly type: string }>>;
};

// `allowEmptySections` mirrors `validateFormFieldsMap`'s `allowEmpty` — the
// caller only ever passes true together with an actually-empty fields map
// (an input-less secretMint declares BOTH `fields: {}` and
// `layout.sections: []`; fields declared with no layout to show them stays
// an error).
export function validateFormLayoutSections(
  site: ScreenSite,
  layout: EditLayout,
  fields: InlineFormFields,
  allowEmptySections: boolean,
): void {
  if (layout.sections.length === 0) {
    // skip: an input-less secretMint declares fields: {} and sections: [] together — no sections to validate.
    if (allowEmptySections) return;
    throw bootRuleError(FORM_LAYOUT_RULES.sectionsEmpty, {
      message: `${site.where} has an empty sections list — declare at least one section.`,
    });
  }
  for (const section of layout.sections) {
    if (isExtensionEditSection(section)) {
      assertExtensionHasComponent(site.where, section);
      continue;
    }
    assertFieldsSection(site.where, section);
    validateFieldsXorGroups(site.where, section);
    for (const fieldSpec of sectionFieldSpecs(section)) {
      const field = normalizeEditField(fieldSpec);
      // rejectFieldActions takes the kind without the surrounding parentheses.
      rejectFieldActions(site, site.screenKind, field);
      if (!fields.fieldNames.has(field.field)) {
        throw bootRuleError(FORM_LAYOUT_RULES.layoutUnknownField, {
          message:
            `${site.where} layout references unknown field ` +
            `"${field.field}". Known fields: ${[...fields.fieldNames]
              .sort(compareByCodepoint)
              .join(", ")}`,
        });
      }
      const fieldWhere = `${site.where} field "${field.field}"`;
      validateFieldFormRefs(fieldWhere, field, fields.fieldNames);
      validateFillActionTarget(fieldWhere, field, fields.fieldDefs[field.field]);
      const fieldDef = fields.fieldDefs[field.field];
      if (site.screenKind === "actionForm" && fieldDef !== undefined) {
        validatePrefill(fieldWhere, fieldDef, field.prefill);
      }
    }
  }
}

export function assertExtensionHasComponent(where: string, section: EditExtensionSection): void {
  if (section.component?.react === undefined && section.component?.native === undefined) {
    throw bootRuleError(FORM_LAYOUT_RULES.extensionSectionNoComponent, {
      message:
        `${where} extension section ` +
        `"${section.title}" has no component — declare a react/native component marker.`,
    });
  }
}

// relatedList, stepList, chart and writeForm sections exist on projectionDetail only.
function assertFieldsSection(
  where: string,
  section: Exclude<EditSectionSpec, EditExtensionSection>,
): asserts section is EditFieldsSection {
  if (section.kind === "relatedList") {
    throw bootRuleError(FORM_LAYOUT_RULES.relatedListSectionUnsupported, {
      message:
        `${where} relatedList section ` +
        `"${section.title}" is not supported — relatedList is a projectionDetail-only ` +
        `primitive (fw#2166). Move the section to a projectionDetail screen or remove it.`,
    });
  }
  if (section.kind === "stepList") {
    throw bootRuleError(FORM_LAYOUT_RULES.stepListSectionUnsupported, {
      message:
        `${where} stepList section ` +
        `"${section.title ?? section.field}" is not supported — stepList is a projectionDetail-only primitive. Move the section to a projectionDetail screen or remove it.`,
    });
  }
  if (section.kind === "chart") {
    throw bootRuleError(FORM_LAYOUT_RULES.chartSectionUnsupported, {
      message:
        `${where} chart section ` +
        `"${section.title}" is not supported — chart is a projectionDetail-only primitive. Move the section to a projectionDetail screen or remove it.`,
    });
  }
  if (isWriteFormEditSection(section)) {
    throw bootRuleError(FORM_LAYOUT_RULES.writeFormSectionUnsupported, {
      message:
        `${where} writeForm section ` +
        `"${section.title}" is not supported — writeForm is a projectionDetail-only primitive. Move the section to a projectionDetail screen or remove it.`,
    });
  }
}
