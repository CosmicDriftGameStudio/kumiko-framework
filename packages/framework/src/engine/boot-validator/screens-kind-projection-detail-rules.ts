import type { BootRuleTable } from "./boot-rule.ts";

export const PROJECTION_DETAIL_RULES = {
  singletonWithIdParam: {
    id: "projection-detail/singleton-with-id-param",
    summary: "A singleton projectionDetail sets no idParam.",
    fix: "Remove idParam.",
  },
  singletonWithDetailFor: {
    id: "projection-detail/singleton-with-detail-for",
    summary: "A singleton projectionDetail sets no detailFor.",
    fix: "Remove detailFor, or declare an explicit edit action.",
  },
  headerWithRecordTitleField: {
    id: "projection-detail/header-with-record-title-field",
    summary: "A projectionDetail with a header sets no recordTitleField.",
    fix: "Drop recordTitleField; header.title names the record.",
  },
  initialTabInvalid: {
    id: "projection-detail/initial-tab-invalid",
    summary:
      "initialTab needs layout.mode tabs and each rule names an existing tab section id (not an above-tabs stepList); footerHint needs footerActions.",
    fix: "Use tabs mode and section ids from the layout for initialTab, or declare footerActions next to footerHint.",
  },
  tabsSectionGroupsAndActions: {
    id: "projection-detail/tabs-section-groups-and-actions",
    summary: "A tabs-mode section declares groups or actions, not both.",
    fix: "Move the actions onto one group's title, or drop groups.",
  },
  metricNavigateTabUnknown: {
    id: "projection-detail/metric-navigate-tab-unknown",
    summary:
      "A metric navigate.tab names a tab section id of the screen (not an above-tabs stepList).",
    fix: "Navigate to an existing tab section id or remove navigate.tab.",
  },
  actionShowOnTabsInvalid: {
    id: "projection-detail/action-show-on-tabs-invalid",
    summary:
      'A showOnTabs on a header action, metric or summary is non-empty, names section ids of the screen and needs layout.mode "tabs".',
    fix: "List existing section ids or remove showOnTabs.",
  },
  metricLabelMissing: {
    id: "projection-detail/metric-label-missing",
    summary: "Every metric has an i18n label key.",
    fix: "Set label on the metric.",
  },
  statusToneInvalid: {
    id: "projection-detail/status-tone-invalid",
    summary: "header.statusTones values are known select option tones.",
    fix: "Use one of SELECT_OPTION_TONES.",
  },
  statusFormatWithoutStatus: {
    id: "projection-detail/status-format-without-status",
    summary:
      "header.statusFormat is only set together with header.status, header.secondaryStatusFormat with header.secondaryStatus.",
    fix: "Set the matching status field or remove the format.",
  },
  subtitleHrefWithMultiPart: {
    id: "projection-detail/subtitle-href-with-multi-part",
    summary: "header.subtitleHref is only set with the string form of header.subtitle.",
    fix: "Use a single-field subtitle or remove subtitleHref.",
  },
  subtitlePartDuplicate: {
    id: "projection-detail/subtitle-part-duplicate",
    summary: "Each field appears once in header.subtitle.",
    fix: "List each field once.",
  },
  subtitlePartNavigateTargetMissing: {
    id: "projection-detail/subtitle-part-navigate-target-missing",
    summary: "A header.subtitle part navigate names a screen or an entity.",
    fix: "Set screen or entity on the part's navigate.",
  },
  guidanceFieldEmpty: {
    id: "projection-detail/guidance-field-empty",
    summary:
      "The field names of breadcrumb, summary, nextStep, banner, steps and progress are non-empty strings.",
    fix: "Name a query output field or remove the block.",
  },
  summaryAfterMetricsWithoutMetrics: {
    id: "projection-detail/summary-after-metrics-without-metrics",
    summary: 'summary.placement "after-metrics" needs metrics to sit below.',
    fix: "Add metrics to the projectionDetail or remove summary.placement.",
  },
  progressBesideStepsWithoutSteps: {
    id: "projection-detail/progress-beside-steps-without-steps",
    summary: 'progress.placement "beside-steps" needs a steps block to sit next to.',
    fix: "Add steps to the projectionDetail or remove progress.placement.",
  },
  stepsNarrowLimitInvalid: {
    id: "projection-detail/steps-narrow-limit-invalid",
    summary: "steps.narrowLimit is a positive integer.",
    fix: "Set narrowLimit to a whole number of at least 1 or remove it.",
  },
  guidanceActionShowOnTabs: {
    id: "projection-detail/guidance-action-show-on-tabs",
    summary: "Banner and steps actions set no showOnTabs.",
    fix: "Remove showOnTabs.",
  },
  extensionContributesToFormSubmit: {
    id: "projection-detail/extension-contributes-to-form-submit",
    summary: "A projectionDetail extension section does not set contributesToFormSubmit.",
    fix: "Omit contributesToFormSubmit and persist through the extension's own dispatcher writes.",
  },
  extensionEntityNameMissing: {
    id: "projection-detail/extension-entity-name-missing",
    summary: "A projectionDetail extension section declares entityName.",
    fix: "Set entityName to the domain entity the extension persists against.",
  },
  wizardRelatedList: {
    id: "projection-detail/wizard-related-list",
    summary: "A wizard-mode layout has no relatedList section.",
    fix: 'Remove mode: "wizard" or drop the relatedList section.',
  },
  writeFormFieldDefsEmpty: {
    id: "projection-detail/write-form-field-defs-empty",
    summary: "A writeForm section declares at least one fieldDefs entry.",
    fix: "Declare at least one field type.",
  },
  writeFormFieldsEmpty: {
    id: "projection-detail/write-form-fields-empty",
    summary: "A writeForm section lists at least one field.",
    fix: "Drop the section or add fields.",
  },
  writeFormFieldWithoutDef: {
    id: "projection-detail/write-form-field-without-def",
    summary: "Every rendered writeForm field has a fieldDefs entry.",
    fix: "Add the field to fieldDefs.",
  },
  writeFormUploadEntityInvalid: {
    id: "projection-detail/write-form-upload-entity-invalid",
    summary:
      "A writeForm with a file, image, files or images field names uploadEntity (an entity that declares a file field of each such field's name) or uploadScreen (an actionForm screen that does).",
    fix: "Set uploadEntity to the entity whose same-named file fields the handler saves through its executor, and give that entity a file field per form file field. A handler that takes pending uploads over itself sets uploadScreen instead.",
  },
  submitWithInvalid: {
    id: "projection-detail/submit-with-invalid",
    summary:
      "A writeForm submitWith names a writeHandler action of the screen, no other form uses the same action, and no form field shares a name with the action's payload keys.",
    fix: "Point submitWith at a writeHandler action id in screen.actions, give each form its own action, and rename the colliding field or payload key.",
  },
  footerWriteFormInvalid: {
    id: "projection-detail/footer-write-form-invalid",
    summary:
      "A footer writeForm is declared once per screen, sets no handler, submitLabel or submitWith, stays out of wizard layouts, and its writeHandler actions are registered, no action reuses an id of the screen's actions, and no action shares a payload key (drawer: params key) with its fields. A drawer action opens an actionForm without load whose layout lists every footer field, none of them sensitive or password.",
    fix: "Declare one footer form, send it through at least one writeHandler action in its actions, rename a colliding field, payload key or action id, and give a drawer action's target an actionForm without load that lists every footer field.",
  },
  presentationOptionInvalid: {
    id: "projection-detail/presentation-option-invalid",
    summary:
      'tabLabel, tabBadge, layout.narrowTabs and a stepList placement "above-tabs" need layout.mode "tabs"; hideOnNarrow and showOnNarrowOnly exclude each other on a section; photoGrid.badgeFirst needs badgeField; a section width or stackWithPrevious needs layout.sectionStyle "cards"; a section with a width or stackWithPrevious is not showOnNarrowOnly; stackWithPrevious is not on the first section; a photoGrid names exactly one of imageField and imageUrlField; display "textBlocks" needs valueField and excludes photoGrid, and titleField, metaField and valueField need display "textBlocks" or "history"; display "history" needs titleField and valueField and excludes photoGrid, and iconByValue needs it; headerProgress.field is not empty; showHeader false excludes photoGrid and display "textBlocks" or "history"; layout.sectionStyle "cards" excludes photosBeside; steps.placement.tab needs tabs mode, names a tab section and excludes progress.placement "beside-steps".',
    fix: 'Use tabs mode for tabLabel/tabBadge/narrowTabs, set only one of hideOnNarrow/showOnNarrowOnly, set badgeField next to badgeFirst, set layout.sectionStyle: "cards" next to a section width or stackWithPrevious, drop width and stackWithPrevious from a showOnNarrowOnly section, name one image source on a photoGrid, set valueField with display "textBlocks", and use either sectionStyle "cards" or photosBeside. Point steps.placement.tab at a tab section id and drop progress.placement "beside-steps".',
  },
  wizardWriteForm: {
    id: "projection-detail/wizard-write-form",
    summary: "A wizard-mode layout has no writeForm section.",
    fix: 'Remove mode: "wizard" or drop the writeForm section.',
  },
} as const satisfies BootRuleTable;
