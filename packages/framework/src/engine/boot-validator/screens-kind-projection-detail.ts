import { SELECT_OPTION_TONES } from "@cosmicdrift/kumiko-types/fields";
import { isFileField } from "../field-helpers.ts";
import { findEntity } from "../find-entity.ts";
import {
  isAboveTabsStepList,
  isExtensionEditSection,
  isFieldsEditSection,
  isFooterWriteForm,
  isWriteFormEditSection,
  normalizeEditField,
  sectionFieldSpecs,
} from "../screen-helpers.ts";
import type {
  EditExtensionSection,
  EditFieldsSection,
  EditRelatedListSection,
  EditSectionSpec,
  EditWriteFormFooterSection,
  EditWriteFormSection,
  MetricSpec,
  ProjectionDetailScreenDefinition,
  RecordHeaderSubtitlePart,
  RowAction,
  RowActionWriteHandler,
} from "../types/screen.ts";
import { bootRuleError } from "./boot-rule.ts";
import { validateRelativeTimeFormat } from "./relative-time-format.ts";
import {
  assertWriteHandlerRegistered,
  isSensitiveOrPasswordField,
  renderedEditFieldNames,
  resolveRowActionNavigateTarget,
  rowFieldExtractorKeys,
  validateActionHasIcon,
  validateDrawerTargetAction,
  validateNavigateActionTab,
  validatePrimaryActionTarget,
} from "./screens-actions.ts";
import { validateDetailChartSection } from "./screens-dashboard.ts";
import { rejectFieldActions } from "./screens-field-actions.ts";
import {
  rejectWriteOnlyFormField,
  validateFieldsXorGroups,
  validateFormSelectOptions,
  validateTabSections,
} from "./screens-forms.ts";
import { validateProjectionDetailGuidance } from "./screens-kind-projection-detail-guidance.ts";
import { PROJECTION_DETAIL_RULES } from "./screens-kind-projection-detail-rules.ts";
import {
  validateRelatedListSectionOptions,
  validateSectionStacking,
} from "./screens-kind-projection-detail-section-options.ts";
import {
  assertExtensionSectionHasComponent,
  editSectionLabel,
  listActionContext,
  navigateActionFromLink,
  rejectEmptySections,
  rejectMissingQuery,
  type ScreenValidationContext,
  validateRecordHeaderAction,
  validateRecordSectionActions,
} from "./screens-kind-shared.ts";
import {
  assertRefTargetRegistered,
  validateListActionTargets,
  validateRelatedListSection,
} from "./screens-lists.ts";
import { isSelectOptionTone } from "./select-option-tone.ts";

function validateProjectionDetailFlags(
  featureName: string,
  screenId: string,
  screen: ProjectionDetailScreenDefinition,
): void {
  if (screen.singleton === true && screen.idParam !== undefined) {
    throw bootRuleError(PROJECTION_DETAIL_RULES.singletonWithIdParam, {
      message:
        `[Feature ${featureName}] Screen "${screenId}" (projectionDetail) sets both singleton: true ` +
        `and idParam — singleton means the server picks the row from the caller's context, so there ` +
        `is no row id to send under idParam. Remove idParam.`,
    });
  }
  // singleton has no row id in the path, but the auto-generated "Edit"
  // action (defaultEditAction in kumiko-screen.tsx) navigates
  // to the detailFor entity's entityEdit screen using that path id —
  // under singleton it would silently open that screen in CREATE mode
  // instead of editing the singleton row. Reject rather than let that
  // win silently, same as the idParam check above.
  if (screen.singleton === true && screen.detailFor !== undefined) {
    throw bootRuleError(PROJECTION_DETAIL_RULES.singletonWithDetailFor, {
      message:
        `[Feature ${featureName}] Screen "${screenId}" (projectionDetail) sets both singleton: true ` +
        `and detailFor — the auto-generated "Edit" action navigates using the path's row id, which a ` +
        `singleton screen never has. Remove detailFor, or declare an explicit "edit" action instead.`,
    });
  }
  if (screen.recordTitleField !== undefined && screen.header !== undefined) {
    throw bootRuleError(PROJECTION_DETAIL_RULES.headerWithRecordTitleField, {
      message:
        `[Feature ${featureName}] Screen "${screenId}" (projectionDetail) sets both header and ` +
        `recordTitleField — header.title already names the record, so drop recordTitleField.`,
    });
  }
}

function validateProjectionDetailTabs(
  featureName: string,
  screenId: string,
  screen: ProjectionDetailScreenDefinition,
): void {
  if (screen.layout.mode !== "tabs") {
    const aboveTabs = screen.layout.sections.find(isAboveTabsStepList);
    if (aboveTabs !== undefined) {
      throw bootRuleError(PROJECTION_DETAIL_RULES.presentationOptionInvalid, {
        message:
          `[Feature ${featureName}] Screen "${screenId}" (projectionDetail) stepList ` +
          `"${aboveTabs.id ?? aboveTabs.field}" sets placement "above-tabs" without layout.mode "tabs" — ` +
          `there is no tab strip to sit above. Set layout.mode "tabs" or drop the placement.`,
      });
    }
  }
  if (screen.layout.mode === "tabs") {
    // An above-tabs step list sits outside the tab strip, so it needs no title, id or tab slot.
    validateTabSections(
      featureName,
      screenId,
      "projectionDetail",
      screen.layout.sections.filter((section) => !isAboveTabsStepList(section)),
    );
    for (const section of screen.layout.sections) {
      if (isFieldsEditSection(section) && "groups" in section && section.actions !== undefined) {
        throw bootRuleError(PROJECTION_DETAIL_RULES.tabsSectionGroupsAndActions, {
          message:
            `[Feature ${featureName}] Screen "${screenId}" (projectionDetail) section "${section.id}" ` +
            `declares both groups and actions in tabs mode — actions has no single group's Card to sit ` +
            `in, and an extra title-less Card around the group cards would nest a Card inside a Card. ` +
            `Move the actions onto one group's title, or drop groups for a flat fields grid.`,
        });
      }
    }
  }
}

function validateProjectionDetailInitialTab(
  featureName: string,
  screenId: string,
  screen: ProjectionDetailScreenDefinition,
): void {
  const where = `[Feature ${featureName}] Screen "${screenId}" (projectionDetail)`;
  if (screen.footerHint !== undefined && (screen.footerActions ?? []).length === 0) {
    throw bootRuleError(PROJECTION_DETAIL_RULES.initialTabInvalid, {
      message: `${where} sets footerHint without footerActions — the footer bar only exists with footer actions.`,
    });
  }
  // skip: the first tab opens first
  if (screen.initialTab === undefined) return;
  if (screen.layout.mode !== "tabs") {
    throw bootRuleError(PROJECTION_DETAIL_RULES.initialTabInvalid, {
      message: `${where} sets initialTab without layout.mode "tabs".`,
    });
  }
  for (const rule of screen.initialTab) {
    if (!screen.layout.sections.some((section) => section.id === rule.tab)) {
      throw bootRuleError(PROJECTION_DETAIL_RULES.initialTabInvalid, {
        message: `${where} initialTab names tab "${rule.tab}", which is not a section id on this screen.`,
      });
    }
    const target = screen.layout.sections.find((section) => section.id === rule.tab);
    if (target !== undefined && isAboveTabsStepList(target)) {
      throw bootRuleError(PROJECTION_DETAIL_RULES.initialTabInvalid, {
        message: `${where} initialTab names "${rule.tab}", a stepList with placement "above-tabs" that is no tab. Name a tab section id or drop the placement.`,
      });
    }
  }
}

type FooterDrawerAction = Extract<RowAction, { readonly kind: "drawer" }>;

// A drawer action sends its `params` (as prefill), a writeHandler action its `payload`.
function payloadKeysOf(
  action:
    | Exclude<RowAction, { readonly kind: "navigate" | "drawer" | "clientAction" }>
    | FooterDrawerAction,
): string[] {
  if (action.kind === "drawer") {
    return action.params === undefined ? [] : [...rowFieldExtractorKeys(action.params)];
  }
  const { payload } = action;
  if (payload === undefined) return ["id"];
  return "pick" in payload ? [...payload.pick] : Object.keys(payload.map);
}

type DetailSection = ProjectionDetailScreenDefinition["layout"]["sections"][number];

function validateSectionPresentationFlags(
  where: string,
  label: string,
  section: DetailSection,
  isTabs: boolean,
  screenSectionStyle: "cards" | undefined,
): void {
  if (section.tabLabel !== undefined && !isTabs) {
    throw bootRuleError(PROJECTION_DETAIL_RULES.presentationOptionInvalid, {
      message: `${where} section "${label}" sets tabLabel without layout.mode "tabs".`,
    });
  }
  if (section.tabBadge !== undefined && !isTabs) {
    throw bootRuleError(PROJECTION_DETAIL_RULES.presentationOptionInvalid, {
      message: `${where} section "${label}" sets tabBadge without layout.mode "tabs".`,
    });
  }
  if (section.hideOnNarrow === true && section.showOnNarrowOnly === true) {
    throw bootRuleError(PROJECTION_DETAIL_RULES.presentationOptionInvalid, {
      message: `${where} section "${label}" sets both hideOnNarrow and showOnNarrowOnly — the section would never show.`,
    });
  }
  if (section.width !== undefined && screenSectionStyle !== "cards") {
    throw bootRuleError(PROJECTION_DETAIL_RULES.presentationOptionInvalid, {
      message: `${where} section "${label}" sets width without layout.sectionStyle "cards".`,
    });
  }
  if (section.width !== undefined && section.showOnNarrowOnly === true) {
    throw bootRuleError(PROJECTION_DETAIL_RULES.presentationOptionInvalid, {
      message: `${where} section "${label}" sets width "${section.width}" with showOnNarrowOnly — it never shows from lg up, so it can't share a row.`,
    });
  }
  if (
    section.kind === "relatedList" &&
    section.photoGrid?.badgeFirst === true &&
    section.photoGrid.badgeField === undefined
  ) {
    throw bootRuleError(PROJECTION_DETAIL_RULES.presentationOptionInvalid, {
      message: `${where} section "${label}" sets photoGrid.badgeFirst without badgeField.`,
    });
  }
}

function validateSubmitWithSection(
  where: string,
  label: string,
  screen: ProjectionDetailScreenDefinition,
  section: EditWriteFormSection,
  submitWith: string,
  isTabs: boolean,
  submitWithIds: Set<string>,
): void {
  const action = (screen.actions ?? []).find((a) => a.id === submitWith);
  if (
    action === undefined ||
    action.kind === "navigate" ||
    action.kind === "drawer" ||
    action.kind === "clientAction" ||
    action.kind === "download"
  ) {
    throw bootRuleError(PROJECTION_DETAIL_RULES.submitWithInvalid, {
      message: `${where} section "${label}" sets submitWith "${submitWith}", which is not a writeHandler action in screen.actions.`,
    });
  }
  if (submitWithIds.has(submitWith)) {
    throw bootRuleError(PROJECTION_DETAIL_RULES.submitWithInvalid, {
      message: `${where} action "${submitWith}" is the submitWith of more than one writeForm — it can send one form only.`,
    });
  }
  submitWithIds.add(submitWith);
  // In tabs mode only the active tab's form is mounted, so the action must not show on any other tab.
  if (
    isTabs &&
    (section.id === undefined ||
      action.showOnTabs === undefined ||
      action.showOnTabs.length === 0 ||
      action.showOnTabs.some((tab) => tab !== section.id))
  ) {
    throw bootRuleError(PROJECTION_DETAIL_RULES.submitWithInvalid, {
      message: `${where} action "${action.id}" is the submitWith of section "${label}" in a tabs layout, so it needs an id on that section and showOnTabs: ["<that id>"] — a form on another tab is not mounted and would not be sent.`,
    });
  }
  const payloadKeys = payloadKeysOf(action);
  const clash = section.fields
    .map((f) => normalizeEditField(f).field)
    .find((name) => payloadKeys.includes(name));
  if (clash !== undefined) {
    throw bootRuleError(PROJECTION_DETAIL_RULES.submitWithInvalid, {
      message: `${where} section "${label}" has the field "${clash}", which action "${action.id}" also sends in its payload — the write would be ambiguous. Rename the field or the payload key.`,
    });
  }
}

// A wrong submitWith or a flag the renderer would ignore must fail at boot, not silently do nothing.
function validateProjectionDetailPresentation(
  featureName: string,
  screenId: string,
  screen: ProjectionDetailScreenDefinition,
): void {
  const where = `[Feature ${featureName}] Screen "${screenId}" (projectionDetail)`;
  const isTabs = screen.layout.mode === "tabs";
  if (screen.layout.narrowTabs !== undefined && !isTabs) {
    throw bootRuleError(PROJECTION_DETAIL_RULES.presentationOptionInvalid, {
      message: `${where} sets layout.narrowTabs without layout.mode "tabs".`,
    });
  }
  if (screen.layout.sectionStyle === "cards" && screen.photosBeside === true) {
    throw bootRuleError(PROJECTION_DETAIL_RULES.presentationOptionInvalid, {
      message: `${where} sets photosBeside with layout.sectionStyle "cards" — cards mode stacks the sections and ignores photosBeside.`,
    });
  }
  const submitWithIds = new Set<string>();
  for (const [index, section] of screen.layout.sections.entries()) {
    const label = editSectionLabel(section);
    validateSectionPresentationFlags(where, label, section, isTabs, screen.layout.sectionStyle);
    validateSectionStacking(where, label, section, index, screen.layout.sectionStyle);
    validateRelatedListSectionOptions(where, label, section);
    if (!isWriteFormEditSection(section) || section.submitWith === undefined) continue;
    validateSubmitWithSection(
      where,
      label,
      screen,
      section,
      section.submitWith,
      isTabs,
      submitWithIds,
    );
  }
}

function validateProjectionDetailMetricNavigate(
  ctx: ScreenValidationContext,
  screenId: string,
  screen: ProjectionDetailScreenDefinition,
  field: string,
  navigate: NonNullable<MetricSpec["navigate"]>,
): void {
  const featureName = ctx.feature.name;
  if (navigate.screen === undefined && navigate.entity === undefined) {
    const tabTarget =
      navigate.tab === undefined
        ? undefined
        : screen.layout.sections.find((section) => section.id === navigate.tab);
    if (navigate.tab !== undefined && tabTarget === undefined) {
      throw bootRuleError(PROJECTION_DETAIL_RULES.metricNavigateTabUnknown, {
        message:
          `[Feature ${featureName}] Screen "${screenId}" (projectionDetail) metric "${field}" ` +
          `navigates to tab "${navigate.tab}", which is not a section id on this screen. Navigate to an existing section id or remove navigate.tab.`,
      });
    }
    if (tabTarget !== undefined && isAboveTabsStepList(tabTarget)) {
      throw bootRuleError(PROJECTION_DETAIL_RULES.metricNavigateTabUnknown, {
        message:
          `[Feature ${featureName}] Screen "${screenId}" (projectionDetail) metric "${field}" ` +
          `navigates to "${navigate.tab}", a stepList with placement "above-tabs" that is no tab. Navigate to a tab section id or remove navigate.tab.`,
      });
    }
  } else {
    // Also runs without `tab`: a typo'd screen/entity or an entity
    // target without entityId would otherwise render a clickable
    // metric that silently does nothing.
    resolveRowActionNavigateTarget(
      featureName,
      screenId,
      "projectionDetail",
      "metric",
      navigateActionFromLink(field, navigate),
      ctx.allScreenQns,
      ctx.navTargetShortIds,
      ctx.screensByShortId,
      ctx.detailForScreens,
    );
  }
}

function validateProjectionDetailMetric(
  ctx: ScreenValidationContext,
  screenId: string,
  screen: ProjectionDetailScreenDefinition,
  metric: MetricSpec,
): void {
  if (typeof metric.label !== "string" || metric.label.length === 0) {
    throw bootRuleError(PROJECTION_DETAIL_RULES.metricLabelMissing, {
      message:
        `[Feature ${ctx.feature.name}] Screen "${screenId}" (projectionDetail) metric "${metric.field}" has ` +
        `no "label" — every metric needs an i18n label key, ` +
        `there is no fallback to the raw column name.`,
    });
  }
  validateRelativeTimeFormat(
    `[Feature ${ctx.feature.name}] Screen "${screenId}" (projectionDetail)`,
    `metric "${metric.field}"`,
    metric.format,
  );
  if (metric.navigate !== undefined) {
    validateProjectionDetailMetricNavigate(ctx, screenId, screen, metric.field, metric.navigate);
  }
}

function validateProjectionDetailStatusTones(
  featureName: string,
  screenId: string,
  screen: ProjectionDetailScreenDefinition,
): void {
  for (const [statusValue, tone] of Object.entries(screen.header?.statusTones ?? {})) {
    if (tone !== "violet" && !isSelectOptionTone(tone)) {
      throw bootRuleError(PROJECTION_DETAIL_RULES.statusToneInvalid, {
        message:
          `[Feature ${featureName}] Screen "${screenId}" (projectionDetail) header.statusTones["${statusValue}"] ` +
          `is "${String(tone)}" — expected one of ${[...SELECT_OPTION_TONES, "violet"].join(", ")}.`,
      });
    }
  }
}

function validateProjectionDetailStatusFormat(
  featureName: string,
  screenId: string,
  screen: ProjectionDetailScreenDefinition,
): void {
  const header = screen.header;
  if (header?.statusFormat !== undefined && header.status === undefined) {
    throw bootRuleError(PROJECTION_DETAIL_RULES.statusFormatWithoutStatus, {
      message:
        `[Feature ${featureName}] Screen "${screenId}" (projectionDetail) sets header.statusFormat ` +
        `without header.status — there is no status badge to format. Set header.status or remove statusFormat.`,
    });
  }
  if (header?.secondaryStatusFormat !== undefined && header.secondaryStatus === undefined) {
    throw bootRuleError(PROJECTION_DETAIL_RULES.statusFormatWithoutStatus, {
      message:
        `[Feature ${featureName}] Screen "${screenId}" (projectionDetail) sets header.secondaryStatusFormat ` +
        `without header.secondaryStatus — there is no second badge to format. Set header.secondaryStatus or remove secondaryStatusFormat.`,
    });
  }
}

function validateProjectionDetailSubtitleParts(
  ctx: ScreenValidationContext,
  screenId: string,
  subtitleHref: string | undefined,
  parts: readonly RecordHeaderSubtitlePart[],
): void {
  const featureName = ctx.feature.name;
  if (subtitleHref !== undefined) {
    throw bootRuleError(PROJECTION_DETAIL_RULES.subtitleHrefWithMultiPart, {
      message:
        `[Feature ${featureName}] Screen "${screenId}" (projectionDetail) sets header.subtitleHref ` +
        `together with a multi-part header.subtitle — subtitleHref only works with the string form. Use a single-field subtitle or remove subtitleHref.`,
    });
  }
  const seenPartFields = new Set<string>();
  for (const part of parts) {
    const partField = typeof part === "string" ? part : part.field;
    if (seenPartFields.has(partField)) {
      throw bootRuleError(PROJECTION_DETAIL_RULES.subtitlePartDuplicate, {
        message:
          `[Feature ${featureName}] Screen "${screenId}" (projectionDetail) header.subtitle ` +
          `lists field "${partField}" twice. List each field once.`,
      });
    }
    seenPartFields.add(partField);
    const navigate = typeof part === "string" ? undefined : part.navigate;
    if (navigate === undefined) continue;
    if (navigate.screen === undefined && navigate.entity === undefined) {
      throw bootRuleError(PROJECTION_DETAIL_RULES.subtitlePartNavigateTargetMissing, {
        message:
          `[Feature ${featureName}] Screen "${screenId}" (projectionDetail) header.subtitle part ` +
          `"${partField}" navigates with neither "screen" nor "entity" — a tab-only navigate has no link target.`,
      });
    }
    resolveRowActionNavigateTarget(
      featureName,
      screenId,
      "projectionDetail",
      "subtitle part",
      navigateActionFromLink(partField, navigate),
      ctx.allScreenQns,
      ctx.navTargetShortIds,
      ctx.screensByShortId,
      ctx.detailForScreens,
    );
  }
}

function validateProjectionDetailSubtitle(
  ctx: ScreenValidationContext,
  screenId: string,
  screen: ProjectionDetailScreenDefinition,
): void {
  const header = screen.header;
  if (header !== undefined && Array.isArray(header.subtitle)) {
    validateProjectionDetailSubtitleParts(ctx, screenId, header.subtitleHref, header.subtitle);
  }
}

function validateProjectionDetailExtensionSection(
  featureName: string,
  screenId: string,
  section: EditExtensionSection,
): void {
  // projectionDetail is read-only (no composed form submit) — an
  // extension that persists through the host's Save button has
  // nothing to save against. Extensions that persist themselves
  // (e.g. notes-history NotesSection, via their own dispatcher
  // writes) are fine.
  if (section.contributesToFormSubmit === true) {
    throw bootRuleError(PROJECTION_DETAIL_RULES.extensionContributesToFormSubmit, {
      message:
        `[Feature ${featureName}] Screen "${screenId}" (projectionDetail) extension section ` +
        `"${section.title}" sets contributesToFormSubmit: true, but projectionDetail has no ` +
        `form submit to contribute to (read-only screen). Omit contributesToFormSubmit and ` +
        `persist through the extension's own dispatcher writes instead.`,
    });
  }
  assertExtensionSectionHasComponent(featureName, screenId, "projectionDetail", section);
  // The host-derived entity name on projectionDetail is an internal
  // placeholder (no real entity backs this screen) — a self-
  // persisting extension needs the real domain entity name declared
  // explicitly, or it silently reads/writes against the wrong type.
  if (section.entityName === undefined || section.entityName.trim().length === 0) {
    throw bootRuleError(PROJECTION_DETAIL_RULES.extensionEntityNameMissing, {
      message:
        `[Feature ${featureName}] Screen "${screenId}" (projectionDetail) extension section ` +
        `"${section.title}" has no entityName — projectionDetail has no real entity, so the ` +
        `extension must declare entityName explicitly (the domain entity it persists against).`,
    });
  }
}

function validateProjectionDetailRelatedList(
  ctx: ScreenValidationContext,
  screenId: string,
  screen: ProjectionDetailScreenDefinition,
  section: EditRelatedListSection,
): void {
  if (screen.layout.mode === "wizard") {
    throw bootRuleError(PROJECTION_DETAIL_RULES.wizardRelatedList, {
      message:
        `[Feature ${ctx.feature.name}] Screen "${screenId}" (projectionDetail) section "${section.title}" ` +
        `is kind "relatedList" in a wizard layout — a read-only list is not supported in a ` +
        `stepped form. Remove mode: "wizard" or drop the relatedList section.`,
    });
  }
  validateRelatedListSection({
    featureName: ctx.feature.name,
    featureMap: ctx.featureMap,
    screenId,
    screenType: "projectionDetail",
    where: `Screen "${screenId}" (projectionDetail) section "${section.title}" (relatedList)`,
    section,
    screens: ctx.feature.screens,
    allWriteHandlerQns: ctx.allWriteHandlerQns,
    allScreenQns: ctx.allScreenQns,
    navTargetShortIds: ctx.navTargetShortIds,
    screensByShortId: ctx.screensByShortId,
    detailForScreens: ctx.detailForScreens,
  });
}

// A form file is stored pending until a handler saves it; only an upload stored as the host
// entity's field is bound by that entity's executor, so the form must name that entity.
function validateWriteFormUploadEntity(
  ctx: ScreenValidationContext,
  screenId: string,
  section: EditWriteFormSection,
): void {
  const where =
    `[Feature ${ctx.feature.name}] Screen "${screenId}" (projectionDetail) section ` +
    `"${section.title}" (writeForm)`;
  const entityName = section.uploadEntity;
  const entity = entityName === undefined ? undefined : findEntity(ctx.featureMap, entityName);
  for (const [defName, fdef] of Object.entries(section.fieldDefs)) {
    if (!isFileField(fdef)) continue;
    if (entityName === undefined) {
      throw bootRuleError(PROJECTION_DETAIL_RULES.writeFormUploadEntityInvalid, {
        message:
          `${where} has the file field "${defName}" but no uploadEntity — without it the ` +
          `upload cannot be bound and fails. Set uploadEntity to the entity that has a file field "${defName}".`,
      });
    }
    if (entity === undefined) {
      throw bootRuleError(PROJECTION_DETAIL_RULES.writeFormUploadEntityInvalid, {
        message:
          `${where} has uploadEntity "${entityName}", which is not a registered entity. ` +
          `Name an entity that has a file field "${defName}".`,
      });
    }
    if (!isFileField(entity.fields[defName])) {
      throw bootRuleError(PROJECTION_DETAIL_RULES.writeFormUploadEntityInvalid, {
        message:
          `${where} has the file field "${defName}", but entity "${entityName}" has no file field ` +
          `of that name. Add it to the entity or rename the form field.`,
      });
    }
  }
}

function validateProjectionDetailWriteForm(
  ctx: ScreenValidationContext,
  screenId: string,
  screen: ProjectionDetailScreenDefinition,
  section: EditWriteFormSection,
): void {
  const featureName = ctx.feature.name;
  if (Object.keys(section.fieldDefs).length === 0) {
    throw bootRuleError(PROJECTION_DETAIL_RULES.writeFormFieldDefsEmpty, {
      message:
        `[Feature ${featureName}] Screen "${screenId}" (projectionDetail) section "${section.title}" ` +
        `(writeForm) has an empty fieldDefs map — declare at least one field type.`,
    });
  }
  if (section.fields.length === 0) {
    throw bootRuleError(PROJECTION_DETAIL_RULES.writeFormFieldsEmpty, {
      message:
        `[Feature ${featureName}] Screen "${screenId}" (projectionDetail) section "${section.title}" ` +
        `(writeForm) has zero fields — drop the section or add fields to it.`,
    });
  }
  validateWriteFormUploadEntity(ctx, screenId, section);
  // A ref to a fieldDef the form never renders would never resolve.
  const writeFormFieldNames = new Set(section.fields.map((f) => normalizeEditField(f).field));
  for (const [defName, fdef] of Object.entries(section.fieldDefs)) {
    validateFormSelectOptions(
      featureName,
      screenId,
      `projectionDetail section "${section.title}" writeForm`,
      defName,
      fdef,
      writeFormFieldNames,
    );
    rejectWriteOnlyFormField(
      featureName,
      screenId,
      `projectionDetail section "${section.title}" writeForm`,
      defName,
      fdef,
    );
  }
  for (const f of section.fields) {
    rejectFieldActions(featureName, screenId, "projectionDetail writeForm", f);
    const fieldName = normalizeEditField(f).field;
    if (section.fieldDefs[fieldName] === undefined) {
      throw bootRuleError(PROJECTION_DETAIL_RULES.writeFormFieldWithoutDef, {
        message:
          `[Feature ${featureName}] Screen "${screenId}" (projectionDetail) section "${section.title}" ` +
          `(writeForm) field "${fieldName}" has no entry in fieldDefs — every rendered field needs ` +
          `a type declared there. Add the field to fieldDefs.`,
      });
    }
  }
  if (screen.layout.mode === "wizard") {
    throw bootRuleError(PROJECTION_DETAIL_RULES.wizardWriteForm, {
      message:
        `[Feature ${featureName}] Screen "${screenId}" (projectionDetail) section "${section.title}" ` +
        `is kind "writeForm" in a wizard layout — a self-persisting form is not supported in a ` +
        `stepped form. Remove mode: "wizard" or drop the writeForm section.`,
    });
  }
  // skip: a footer form has no handler of its own, its actions write
  if (section.placement === "footer") return;
  assertWriteHandlerRegistered(
    featureName,
    `Screen "${screenId}" (projectionDetail) section "${section.title}" (writeForm)`,
    section.handler,
    ctx.allWriteHandlerQns,
  );
}

function withoutFooterSections(
  screen: ProjectionDetailScreenDefinition,
): ProjectionDetailScreenDefinition {
  return {
    ...screen,
    layout: {
      ...screen.layout,
      sections: screen.layout.sections.filter((section) => !isFooterWriteForm(section)),
    },
  };
}

// A drawer action submits the footer input by prefilling its actionForm, so that form must take
// every footer field; one it does not render, or marks sensitive, would be dropped without a trace.
function validateFooterDrawerTarget(
  ctx: ScreenValidationContext,
  screenId: string,
  where: string,
  action: FooterDrawerAction,
  footerFields: ReadonlySet<string>,
): void {
  validateDrawerTargetAction(
    ctx.feature.name,
    screenId,
    "projectionDetail",
    "action",
    action,
    ctx.feature.screens,
  );
  const target = ctx.feature.screens[action.screen];
  // skip: validateDrawerTargetAction rejected every other target type
  if (target?.type !== "actionForm") return;
  const about = `${where} action "${action.id}" opens drawer-target "${action.screen}"`;
  const invalid = (message: string): Error =>
    bootRuleError(PROJECTION_DETAIL_RULES.footerWriteFormInvalid, { message });
  if (target.load !== undefined) {
    throw invalid(
      `${about}, which declares load — a loaded form takes its values from the record, so it would ignore the footer input. Point the action at an actionForm without load.`,
    );
  }
  const rendered = renderedEditFieldNames(target.layout.sections);
  const missing = [...footerFields].filter((name) => !rendered.has(name));
  if (missing.length > 0) {
    throw invalid(
      `${about}, whose layout does not list the footer field(s) ${missing.map((name) => `"${name}"`).join(", ")} — the footer input would be lost on submit. List each footer field in the target's layout (visible: false is enough).`,
    );
  }
  const withheld = [...footerFields].find((name) =>
    isSensitiveOrPasswordField(target.fields[name]),
  );
  if (withheld !== undefined) {
    throw invalid(
      `${about}, which marks the footer field "${withheld}" as sensitive or password — the renderer never prefills those, so the input would be lost on submit. Use a non-sensitive field in the target.`,
    );
  }
}

// Footer actions send the form's values with their own payload, so a missing writeHandler action
// leaves a form nothing could submit, and a shared key would make the write ambiguous.
function validateProjectionDetailFooter(
  ctx: ScreenValidationContext,
  screenId: string,
  screen: ProjectionDetailScreenDefinition,
  section: EditWriteFormFooterSection,
  footerCount: number,
): void {
  const where = `[Feature ${ctx.feature.name}] Screen "${screenId}" (projectionDetail) footer writeForm`;
  const invalid = (message: string): Error =>
    bootRuleError(PROJECTION_DETAIL_RULES.footerWriteFormInvalid, { message });
  if (footerCount > 1) {
    throw invalid(
      `${where} is declared ${footerCount} times — a screen has at most one footer form.`,
    );
  }
  if (
    section.handler !== undefined ||
    section.submitLabel !== undefined ||
    section.submitWith !== undefined
  ) {
    throw invalid(
      `${where} sets handler, submitLabel or submitWith — a footer form has no submit button of its own; its actions send it.`,
    );
  }
  if (screen.layout.mode === "wizard") {
    throw invalid(
      `${where} is not supported in a wizard layout. Remove mode: "wizard" or the footer.`,
    );
  }
  validateRecordSectionActions(ctx, screenId, "projectionDetail", section);
  validateProjectionDetailWriteForm(ctx, screenId, screen, section);
  const writeActions = (section.actions ?? []).filter(
    (action): action is RowActionWriteHandler =>
      action.kind === undefined || action.kind === "writeHandler",
  );
  if (writeActions.length === 0) {
    throw invalid(
      `${where} has no writeHandler action in its actions — nothing would submit the form.`,
    );
  }
  const fieldNames = new Set(section.fields.map((f) => normalizeEditField(f).field));
  const submittingActions = (section.actions ?? []).filter(
    (action): action is RowActionWriteHandler | FooterDrawerAction =>
      action.kind === undefined || action.kind === "writeHandler" || action.kind === "drawer",
  );
  for (const action of submittingActions) {
    if ((screen.actions ?? []).some((own) => own.id === action.id)) {
      throw invalid(
        `${where} action "${action.id}" has the id of an action of the screen — the form registry and the buttons are keyed by action id, so the two would collide. Rename the footer action.`,
      );
    }
    if (action.kind === "drawer") {
      validateFooterDrawerTarget(ctx, screenId, where, action, fieldNames);
    } else {
      assertWriteHandlerRegistered(
        ctx.feature.name,
        `${where} action "${action.id}"`,
        action.handler,
        ctx.allWriteHandlerQns,
      );
    }
    const clash = payloadKeysOf(action).find((key) => fieldNames.has(key));
    if (clash !== undefined) {
      throw invalid(
        `${where} has the field "${clash}", which action "${action.id}" also sends in its payload — the write would be ambiguous. Rename the field or the payload key.`,
      );
    }
  }
}

function validateProjectionDetailFieldsSection(
  ctx: ScreenValidationContext,
  screenId: string,
  screen: ProjectionDetailScreenDefinition,
  section: EditFieldsSection,
): void {
  const featureName = ctx.feature.name;
  validateFieldsXorGroups(
    `[Feature ${featureName}] Screen "${screenId}" (projectionDetail)`,
    section,
  );
  for (const fieldSpec of sectionFieldSpecs(section)) {
    const normalizedField = normalizeEditField(fieldSpec);
    if (normalizedField.refEntity !== undefined) {
      assertRefTargetRegistered(
        `[Feature ${featureName}] Screen "${screenId}" (projectionDetail)`,
        `field "${normalizedField.field}" (refEntity)`,
        normalizedField.refEntity,
        featureName,
        ctx.featureMap,
      );
    }
    for (const action of normalizedField.actions ?? []) {
      // Text-only next to the value by default; a declared icon still has to be registered.
      if (action.icon !== undefined)
        validateActionHasIcon(
          featureName,
          screenId,
          "projectionDetail",
          `field "${normalizedField.field}" action`,
          action,
        );
      validateRecordHeaderAction(ctx, screenId, "projectionDetail", screen.detailFor, action);
      validateNavigateActionTab(
        featureName,
        screenId,
        "projectionDetail",
        `field "${normalizedField.field}" action`,
        action,
        ctx,
      );
    }
  }
}

function validateProjectionDetailSection(
  ctx: ScreenValidationContext,
  screenId: string,
  screen: ProjectionDetailScreenDefinition,
  section: EditSectionSpec,
): void {
  const featureName = ctx.feature.name;
  validateRecordSectionActions(ctx, screenId, "projectionDetail", section);
  if (section.kind === "relatedList" && section.emptyState?.action !== undefined) {
    const sectionLabel = editSectionLabel(section);
    validateActionHasIcon(
      featureName,
      screenId,
      "projectionDetail",
      `section "${sectionLabel}" emptyState action`,
      section.emptyState.action,
    );
    validateListActionTargets(
      listActionContext(
        ctx,
        screenId,
        "projectionDetail",
        undefined,
        `Screen "${screenId}" (projectionDetail) section "${sectionLabel}"`,
      ),
      "emptyState action",
      section.emptyState.action,
    );
  }
  if (isExtensionEditSection(section)) {
    validateProjectionDetailExtensionSection(featureName, screenId, section);
  } else if (section.kind === "relatedList") {
    validateProjectionDetailRelatedList(ctx, screenId, screen, section);
  } else if (isWriteFormEditSection(section)) {
    validateProjectionDetailWriteForm(ctx, screenId, screen, section);
  } else if (section.kind === "stepList") {
    // field existence is checked against the outputSchema in query-output-columns
    return;
  } else if (section.kind === "chart") {
    validateDetailChartSection(featureName, screenId, editSectionLabel(section), section.chart);
  } else {
    validateProjectionDetailFieldsSection(ctx, screenId, screen, section);
  }
}

// One check for every showOnTabs owner on the screen (header actions, metrics, summary).
function validateShowOnTabs(
  featureName: string,
  screenId: string,
  screen: ProjectionDetailScreenDefinition,
  owner: string,
  showOnTabs: readonly string[] | undefined,
): void {
  // skip: no showOnTabs declared, the owner is shown on every tab
  if (showOnTabs === undefined) return;
  const sectionIds = screen.layout.sections.map((section) => section.id);
  const unknownTab = showOnTabs.find((tab) => !sectionIds.includes(tab));
  if (screen.layout.mode !== "tabs" || showOnTabs.length === 0 || unknownTab !== undefined) {
    throw bootRuleError(PROJECTION_DETAIL_RULES.actionShowOnTabsInvalid, {
      message:
        `[Feature ${featureName}] Screen "${screenId}" (projectionDetail) ${owner} ` +
        `sets showOnTabs ${JSON.stringify(showOnTabs)}` +
        (unknownTab !== undefined
          ? `, but "${unknownTab}" is not a section id on this screen`
          : "") +
        (screen.layout.mode !== "tabs" ? ` — showOnTabs needs layout.mode "tabs"` : "") +
        `. List existing section ids (at least one) or remove showOnTabs.`,
    });
  }
}

// Query-driven like projectionList, but a single row plus layout instead of
// columns. No entity check is possible: fields resolve against the query
// response at render time, not against an entity.
export function validateProjectionDetailScreen(
  ctx: ScreenValidationContext,
  screenId: string,
  fullScreen: ProjectionDetailScreenDefinition,
): void {
  const featureName = ctx.feature.name;
  // A footer form is no tab and no body section: tab, id and emptiness rules see only the body.
  const screen = withoutFooterSections(fullScreen);
  const footers = fullScreen.layout.sections.filter(isFooterWriteForm);
  for (const footer of footers) {
    validateProjectionDetailFooter(ctx, screenId, screen, footer, footers.length);
  }
  rejectMissingQuery(featureName, screenId, "projectionDetail", screen.query);
  validateProjectionDetailFlags(featureName, screenId, screen);
  rejectEmptySections(featureName, screenId, "projectionDetail", screen.layout.sections.length);
  validateProjectionDetailTabs(featureName, screenId, screen);
  validateProjectionDetailInitialTab(featureName, screenId, screen);
  validateProjectionDetailPresentation(featureName, screenId, screen);
  for (const metric of screen.metrics ?? []) {
    validateProjectionDetailMetric(ctx, screenId, screen, metric);
    validateShowOnTabs(
      featureName,
      screenId,
      screen,
      `metric "${metric.field}"`,
      metric.showOnTabs,
    );
  }
  validateShowOnTabs(featureName, screenId, screen, "summary", screen.summary?.showOnTabs);
  validateProjectionDetailStatusTones(featureName, screenId, screen);
  validateProjectionDetailStatusFormat(featureName, screenId, screen);
  validateProjectionDetailSubtitle(ctx, screenId, screen);
  for (const section of screen.layout.sections) {
    validateProjectionDetailSection(ctx, screenId, screen, section);
  }
  validatePrimaryActionTarget(featureName, screenId, screen);
  for (const action of screen.actions ?? []) {
    validateActionHasIcon(featureName, screenId, "projectionDetail", "action", action);
    if (action.kind !== "download") {
      validateRecordHeaderAction(ctx, screenId, "projectionDetail", screen.detailFor, action);
    }
    validateShowOnTabs(featureName, screenId, screen, `action "${action.id}"`, action.showOnTabs);
  }
  validateProjectionDetailGuidance(ctx, screenId, screen);
}
