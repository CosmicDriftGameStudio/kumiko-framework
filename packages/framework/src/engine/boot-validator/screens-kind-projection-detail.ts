import { SELECT_OPTION_TONES } from "@cosmicdrift/kumiko-types/fields";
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
  MetricSpec,
  ProjectionDetailScreenDefinition,
  RecordHeaderSubtitlePart,
} from "../types/screen.ts";
import { bootRuleError } from "./boot-rule.ts";
import { validateRelativeTimeFormat } from "./relative-time-format.ts";
import { validateActionHasIcon, validatePrimaryActionTarget } from "./screens-actions.ts";
import { validateDetailChartSection } from "./screens-dashboard-chart.ts";
import {
  assertExtensionHasComponent,
  validateFieldsXorGroups,
  validateTabSections,
} from "./screens-forms-layout.ts";
import { validateProjectionDetailGuidance } from "./screens-kind-projection-detail-guidance.ts";
import { PROJECTION_DETAIL_RULES } from "./screens-kind-projection-detail-rules.ts";
import {
  validateRelatedListSectionOptions,
  validateSectionStacking,
} from "./screens-kind-projection-detail-section-options.ts";
import {
  validateProjectionDetailFooter,
  validateProjectionDetailWriteForm,
  validateSubmitWithSection,
} from "./screens-kind-projection-detail-write-form.ts";
import {
  editSectionLabel,
  navigateActionFromLink,
  rejectEmptySections,
  rejectMissingQuery,
  type ScreenValidationContext,
  validateRecordHeaderAction,
  validateRecordSectionActions,
} from "./screens-kind-shared.ts";
import { listActionSite, validateListActionTargets } from "./screens-list-actions.ts";
import { assertRefTargetRegistered, type ScreenSite } from "./screens-nav-targets.ts";
import {
  resolveRowActionNavigateTarget,
  validateNavigateActionTab,
} from "./screens-navigate-target.ts";
import { validateInlineSelectEdit, validateRelatedListSection } from "./screens-related-list.ts";
import { isSelectOptionTone } from "./select-option-tone.ts";

const invalidPresentation = (message: string): Error =>
  bootRuleError(PROJECTION_DETAIL_RULES.presentationOptionInvalid, { message });

const invalidInitialTab = (message: string): Error =>
  bootRuleError(PROJECTION_DETAIL_RULES.initialTabInvalid, { message });

function validateProjectionDetailFlags(
  site: ScreenSite<"projectionDetail">,
  screen: ProjectionDetailScreenDefinition,
): void {
  if (screen.singleton === true && screen.idParam !== undefined) {
    throw bootRuleError(PROJECTION_DETAIL_RULES.singletonWithIdParam, {
      message:
        `${site.where} sets both singleton: true ` +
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
        `${site.where} sets both singleton: true ` +
        `and detailFor — the auto-generated "Edit" action navigates using the path's row id, which a ` +
        `singleton screen never has. Remove detailFor, or declare an explicit "edit" action instead.`,
    });
  }
  if (screen.recordTitleField !== undefined && screen.header !== undefined) {
    throw bootRuleError(PROJECTION_DETAIL_RULES.headerWithRecordTitleField, {
      message:
        `${site.where} sets both header and ` +
        `recordTitleField — header.title already names the record, so drop recordTitleField.`,
    });
  }
}

function validateProjectionDetailTabs(
  site: ScreenSite<"projectionDetail">,
  screen: ProjectionDetailScreenDefinition,
): void {
  if (screen.layout.mode !== "tabs") {
    const aboveTabs = screen.layout.sections.find(isAboveTabsStepList);
    // skip: no step list asks to sit above a tab strip
    if (aboveTabs === undefined) return;
    throw invalidPresentation(
      `${site.where} stepList ` +
        `"${aboveTabs.id ?? aboveTabs.field}" sets placement "above-tabs" without layout.mode "tabs" — ` +
        `there is no tab strip to sit above. Set layout.mode "tabs" or drop the placement.`,
    );
  }
  // An above-tabs step list sits outside the tab strip, so it needs no title, id or tab slot.
  validateTabSections(
    site,
    screen.layout.sections.filter((section) => !isAboveTabsStepList(section)),
  );
  for (const section of screen.layout.sections) {
    if (isFieldsEditSection(section) && "groups" in section && section.actions !== undefined) {
      throw bootRuleError(PROJECTION_DETAIL_RULES.tabsSectionGroupsAndActions, {
        message:
          `${site.where} section "${section.id}" ` +
          `declares both groups and actions in tabs mode — actions has no single group's Card to sit ` +
          `in, and an extra title-less Card around the group cards would nest a Card inside a Card. ` +
          `Move the actions onto one group's title, or drop groups for a flat fields grid.`,
      });
    }
  }
}

function validateProjectionDetailInitialTab(
  site: ScreenSite<"projectionDetail">,
  screen: ProjectionDetailScreenDefinition,
): void {
  const { where } = site;
  if (screen.footerHint !== undefined && (screen.footerActions ?? []).length === 0) {
    throw invalidInitialTab(
      `${where} sets footerHint without footerActions — the footer bar only exists with footer actions.`,
    );
  }
  // skip: the first tab opens first
  if (screen.initialTab === undefined) return;
  if (screen.layout.mode !== "tabs") {
    throw invalidInitialTab(`${where} sets initialTab without layout.mode "tabs".`);
  }
  for (const rule of screen.initialTab) {
    const target = screen.layout.sections.find((section) => section.id === rule.tab);
    if (target === undefined) {
      throw invalidInitialTab(
        `${where} initialTab names tab "${rule.tab}", which is not a section id on this screen.`,
      );
    }
    if (isAboveTabsStepList(target)) {
      throw invalidInitialTab(
        `${where} initialTab names "${rule.tab}", a stepList with placement "above-tabs" that is no tab. Name a tab section id or drop the placement.`,
      );
    }
  }
}

type DetailSection = ProjectionDetailScreenDefinition["layout"]["sections"][number];

// What is wrong with the section's presentation flags, as the end of the boot message.
function presentationProblemOf(
  section: DetailSection,
  layout: ProjectionDetailScreenDefinition["layout"],
): string | undefined {
  const isTabs = layout.mode === "tabs";
  if (section.tabLabel !== undefined && !isTabs) {
    return `sets tabLabel without layout.mode "tabs".`;
  }
  if (section.tabBadge !== undefined && !isTabs) {
    return `sets tabBadge without layout.mode "tabs".`;
  }
  if (section.hideOnNarrow === true && section.showOnNarrowOnly === true) {
    return "sets both hideOnNarrow and showOnNarrowOnly — the section would never show.";
  }
  if (section.width !== undefined && layout.sectionStyle !== "cards") {
    return `sets width without layout.sectionStyle "cards".`;
  }
  if (section.width !== undefined && section.showOnNarrowOnly === true) {
    return `sets width "${section.width}" with showOnNarrowOnly — it never shows from lg up, so it can't share a row.`;
  }
  if (
    section.kind === "relatedList" &&
    section.photoGrid?.badgeFirst === true &&
    section.photoGrid.badgeField === undefined
  ) {
    return "sets photoGrid.badgeFirst without badgeField.";
  }
  return undefined;
}

// A wrong submitWith or a flag the renderer would ignore must fail at boot, not silently do nothing.
function validateProjectionDetailPresentation(
  site: ScreenSite<"projectionDetail">,
  screen: ProjectionDetailScreenDefinition,
): void {
  const { where } = site;
  const isTabs = screen.layout.mode === "tabs";
  if (screen.layout.narrowTabs !== undefined && !isTabs) {
    throw invalidPresentation(`${where} sets layout.narrowTabs without layout.mode "tabs".`);
  }
  if (screen.layout.sectionStyle === "cards" && screen.photosBeside === true) {
    throw invalidPresentation(
      `${where} sets photosBeside with layout.sectionStyle "cards" — cards mode stacks the sections and ignores photosBeside.`,
    );
  }
  const submitWithIds = new Set<string>();
  for (const [index, section] of screen.layout.sections.entries()) {
    const label = editSectionLabel(section);
    const problem = presentationProblemOf(section, screen.layout);
    if (problem !== undefined) {
      throw invalidPresentation(`${where} section "${label}" ${problem}`);
    }
    validateSectionStacking(where, label, section, index, screen.layout.sectionStyle);
    validateRelatedListSectionOptions(where, label, section);
    if (isWriteFormEditSection(section)) {
      validateSubmitWithSection(where, screen, section, submitWithIds);
    }
  }
}

function validateMetricTab(
  site: ScreenSite<"projectionDetail">,
  screen: ProjectionDetailScreenDefinition,
  field: string,
  tab: string | undefined,
): void {
  // skip: the metric navigates to no tab
  if (tab === undefined) return;
  const target = screen.layout.sections.find((section) => section.id === tab);
  if (target === undefined) {
    throw bootRuleError(PROJECTION_DETAIL_RULES.metricNavigateTabUnknown, {
      message:
        `${site.where} metric "${field}" ` +
        `navigates to tab "${tab}", which is not a section id on this screen. Navigate to an existing section id or remove navigate.tab.`,
    });
  }
  if (isAboveTabsStepList(target)) {
    throw bootRuleError(PROJECTION_DETAIL_RULES.metricNavigateTabUnknown, {
      message:
        `${site.where} metric "${field}" ` +
        `navigates to "${tab}", a stepList with placement "above-tabs" that is no tab. Navigate to a tab section id or remove navigate.tab.`,
    });
  }
}

function validateProjectionDetailMetric(
  ctx: ScreenValidationContext,
  site: ScreenSite<"projectionDetail">,
  screen: ProjectionDetailScreenDefinition,
  metric: MetricSpec,
): void {
  const { field, navigate } = metric;
  if (typeof metric.label !== "string" || metric.label.length === 0) {
    throw bootRuleError(PROJECTION_DETAIL_RULES.metricLabelMissing, {
      message:
        `${site.where} metric "${metric.field}" has ` +
        `no "label" — every metric needs an i18n label key, ` +
        `there is no fallback to the raw column name.`,
    });
  }
  validateRelativeTimeFormat(site.where, `metric "${metric.field}"`, metric.format);
  // skip: a metric without navigate is not clickable
  if (navigate === undefined) return;
  if (navigate.screen === undefined && navigate.entity === undefined) {
    validateMetricTab(site, screen, field, navigate.tab);
  } else {
    // Also runs without `tab`: a typo'd screen/entity or an entity
    // target without entityId would otherwise render a clickable
    // metric that silently does nothing.
    resolveRowActionNavigateTarget(ctx, site, "metric", navigateActionFromLink(field, navigate));
  }
}

function validateProjectionDetailSubtitleParts(
  ctx: ScreenValidationContext,
  site: ScreenSite<"projectionDetail">,
  subtitleHref: string | undefined,
  parts: readonly RecordHeaderSubtitlePart[],
): void {
  if (subtitleHref !== undefined) {
    throw bootRuleError(PROJECTION_DETAIL_RULES.subtitleHrefWithMultiPart, {
      message:
        `${site.where} sets header.subtitleHref ` +
        `together with a multi-part header.subtitle — subtitleHref only works with the string form. Use a single-field subtitle or remove subtitleHref.`,
    });
  }
  const seenPartFields = new Set<string>();
  for (const part of parts) {
    const partField = typeof part === "string" ? part : part.field;
    if (seenPartFields.has(partField)) {
      throw bootRuleError(PROJECTION_DETAIL_RULES.subtitlePartDuplicate, {
        message:
          `${site.where} header.subtitle ` +
          `lists field "${partField}" twice. List each field once.`,
      });
    }
    seenPartFields.add(partField);
    const navigate = typeof part === "string" ? undefined : part.navigate;
    if (navigate === undefined) continue;
    if (navigate.screen === undefined && navigate.entity === undefined) {
      throw bootRuleError(PROJECTION_DETAIL_RULES.subtitlePartNavigateTargetMissing, {
        message:
          `${site.where} header.subtitle part ` +
          `"${partField}" navigates with neither "screen" nor "entity" — a tab-only navigate has no link target.`,
      });
    }
    resolveRowActionNavigateTarget(
      ctx,
      site,
      "subtitle part",
      navigateActionFromLink(partField, navigate),
    );
  }
}

function validateProjectionDetailHeader(
  ctx: ScreenValidationContext,
  site: ScreenSite<"projectionDetail">,
  screen: ProjectionDetailScreenDefinition,
): void {
  const { header } = screen;
  // skip: no header declared
  if (header === undefined) return;
  for (const [statusValue, tone] of Object.entries(header.statusTones ?? {})) {
    if (tone !== "violet" && !isSelectOptionTone(tone)) {
      throw bootRuleError(PROJECTION_DETAIL_RULES.statusToneInvalid, {
        message:
          `${site.where} header.statusTones["${statusValue}"] ` +
          `is "${String(
            tone,
          )}" — expected one of ${[...SELECT_OPTION_TONES, "violet"].join(", ")}.`,
      });
    }
  }
  if (header.statusFormat !== undefined && header.status === undefined) {
    throw bootRuleError(PROJECTION_DETAIL_RULES.statusFormatWithoutStatus, {
      message:
        `${site.where} sets header.statusFormat ` +
        `without header.status — there is no status badge to format. Set header.status or remove statusFormat.`,
    });
  }
  if (header.secondaryStatusFormat !== undefined && header.secondaryStatus === undefined) {
    throw bootRuleError(PROJECTION_DETAIL_RULES.statusFormatWithoutStatus, {
      message:
        `${site.where} sets header.secondaryStatusFormat ` +
        `without header.secondaryStatus — there is no second badge to format. Set header.secondaryStatus or remove secondaryStatusFormat.`,
    });
  }
  validateHeaderStatusEdit(ctx, site, header);
  if (Array.isArray(header.subtitle)) {
    validateProjectionDetailSubtitleParts(ctx, site, header.subtitleHref, header.subtitle);
  }
}

function validateHeaderStatusEdit(
  ctx: ScreenValidationContext,
  site: ScreenSite<"projectionDetail">,
  header: NonNullable<ProjectionDetailScreenDefinition["header"]>,
): void {
  const { status, statusEdit } = header;
  // skip: the badge is read-only
  if (statusEdit === undefined) return;
  if (status === undefined) {
    throw bootRuleError(PROJECTION_DETAIL_RULES.statusFormatWithoutStatus, {
      message: `${site.where} sets header.statusEdit without header.status — there is no status badge to edit. Set header.status or remove statusEdit.`,
    });
  }
  validateInlineSelectEdit(
    ctx,
    {
      featureName: site.featureName,
      listPlace: `${site.where} header`,
      listWhere: `${site.where} header`,
    },
    {
      column: { field: status, edit: statusEdit },
      sectionEntity: ctx.featureMap.get(site.featureName)?.entities?.[statusEdit.entity],
      targetEntity: statusEdit.entity,
    },
  );
}

function validateProjectionDetailExtensionSection(
  site: ScreenSite<"projectionDetail">,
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
        `${site.where} extension section ` +
        `"${section.title}" sets contributesToFormSubmit: true, but projectionDetail has no ` +
        `form submit to contribute to (read-only screen). Omit contributesToFormSubmit and ` +
        `persist through the extension's own dispatcher writes instead.`,
    });
  }
  assertExtensionHasComponent(site.where, section);
  // The host-derived entity name on projectionDetail is an internal
  // placeholder (no real entity backs this screen) — a self-
  // persisting extension needs the real domain entity name declared
  // explicitly, or it silently reads/writes against the wrong type.
  if (section.entityName === undefined || section.entityName.trim().length === 0) {
    throw bootRuleError(PROJECTION_DETAIL_RULES.extensionEntityNameMissing, {
      message:
        `${site.where} extension section ` +
        `"${section.title}" has no entityName — projectionDetail has no real entity, so the ` +
        `extension must declare entityName explicitly (the domain entity it persists against).`,
    });
  }
}

function validateProjectionDetailRelatedList(
  ctx: ScreenValidationContext,
  site: ScreenSite<"projectionDetail">,
  screen: ProjectionDetailScreenDefinition,
  section: EditRelatedListSection,
): void {
  const { screenId } = site;
  if (screen.layout.mode === "wizard") {
    throw bootRuleError(PROJECTION_DETAIL_RULES.wizardRelatedList, {
      message:
        `${site.where} section "${section.title}" ` +
        `is kind "relatedList" in a wizard layout — a read-only list is not supported in a ` +
        `stepped form. Remove mode: "wizard" or drop the relatedList section.`,
    });
  }
  validateRelatedListSection(
    ctx,
    listActionSite(
      site,
      undefined,
      `Screen "${screenId}" (projectionDetail) section "${section.title}" (relatedList)`,
    ),
    section,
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

function validateProjectionDetailFieldsSection(
  ctx: ScreenValidationContext,
  site: ScreenSite<"projectionDetail">,
  screen: ProjectionDetailScreenDefinition,
  section: EditFieldsSection,
): void {
  const { screenId } = site;
  const featureName = ctx.feature.name;
  validateFieldsXorGroups(site.where, section);
  for (const fieldSpec of sectionFieldSpecs(section)) {
    const normalizedField = normalizeEditField(fieldSpec);
    if (normalizedField.refEntity !== undefined) {
      assertRefTargetRegistered(
        site.where,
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
      validateRecordHeaderAction(ctx, site, screen.detailFor, action);
      validateNavigateActionTab(ctx, site, `field "${normalizedField.field}" action`, action);
    }
  }
}

function validateRelatedListEmptyStateAction(
  ctx: ScreenValidationContext,
  site: ScreenSite<"projectionDetail">,
  section: EditRelatedListSection,
): void {
  const action = section.emptyState?.action;
  // skip: the empty state offers no action
  if (action === undefined) return;
  const { screenId } = site;
  const sectionLabel = editSectionLabel(section);
  validateActionHasIcon(
    ctx.feature.name,
    screenId,
    "projectionDetail",
    `section "${sectionLabel}" emptyState action`,
    action,
  );
  validateListActionTargets(
    ctx,
    listActionSite(
      site,
      undefined,
      `Screen "${screenId}" (projectionDetail) section "${sectionLabel}"`,
    ),
    action,
    { actionLabel: "emptyState action" },
  );
}

function validateProjectionDetailSection(
  ctx: ScreenValidationContext,
  site: ScreenSite<"projectionDetail">,
  screen: ProjectionDetailScreenDefinition,
  section: EditSectionSpec,
): void {
  validateRecordSectionActions(ctx, site, section);
  if (section.kind === "relatedList") validateRelatedListEmptyStateAction(ctx, site, section);
  if (isExtensionEditSection(section)) {
    validateProjectionDetailExtensionSection(site, section);
  } else if (section.kind === "relatedList") {
    validateProjectionDetailRelatedList(ctx, site, screen, section);
  } else if (isWriteFormEditSection(section)) {
    validateProjectionDetailWriteForm(ctx, site, screen, section);
  } else if (section.kind === "stepList") {
    // field existence is checked against the outputSchema in query-output-columns
    return;
  } else if (section.kind === "chart") {
    validateDetailChartSection(site, editSectionLabel(section), section.chart);
  } else {
    validateProjectionDetailFieldsSection(ctx, site, screen, section);
  }
}

// One check for every showOnTabs owner on the screen (header actions, metrics, summary).
function validateShowOnTabs(
  site: ScreenSite<"projectionDetail">,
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
        `${site.where} ${owner} ` +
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
  site: ScreenSite<"projectionDetail">,
  fullScreen: ProjectionDetailScreenDefinition,
): void {
  const { screenId } = site;
  const featureName = ctx.feature.name;
  // A footer form is no tab and no body section: tab, id and emptiness rules see only the body.
  const screen = withoutFooterSections(fullScreen);
  const footers = fullScreen.layout.sections.filter(isFooterWriteForm);
  validateProjectionDetailFooter(ctx, site, screen, footers);
  rejectMissingQuery(site, screen.query);
  validateProjectionDetailFlags(site, screen);
  rejectEmptySections(site, screen.layout.sections.length);
  validateProjectionDetailTabs(site, screen);
  validateProjectionDetailInitialTab(site, screen);
  validateProjectionDetailPresentation(site, screen);
  for (const metric of screen.metrics ?? []) {
    validateProjectionDetailMetric(ctx, site, screen, metric);
    validateShowOnTabs(site, screen, `metric "${metric.field}"`, metric.showOnTabs);
  }
  validateShowOnTabs(site, screen, "summary", screen.summary?.showOnTabs);
  validateProjectionDetailHeader(ctx, site, screen);
  for (const section of screen.layout.sections) {
    validateProjectionDetailSection(ctx, site, screen, section);
  }
  validatePrimaryActionTarget(site, screen);
  for (const action of screen.actions ?? []) {
    validateActionHasIcon(featureName, screenId, "projectionDetail", "action", action);
    if (action.kind !== "download") {
      validateRecordHeaderAction(ctx, site, screen.detailFor, action);
    }
    validateShowOnTabs(site, screen, `action "${action.id}"`, action.showOnTabs);
  }
  validateProjectionDetailGuidance(ctx, site, screen);
}
