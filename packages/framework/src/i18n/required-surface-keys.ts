import type { TranslationEntry, TranslationKeys } from "@cosmicdrift/kumiko-types/config";
import type { NavDefinition } from "@cosmicdrift/kumiko-types/nav";
import type {
  DashboardChartSpec,
  DashboardFilterDefinition,
  DashboardPanelDefinition,
  DashboardScreenDefinition,
  DashboardText,
  DashboardTextPanel,
  EditChartSection,
  EditFieldSpec,
  EditRelatedListSection,
  EditStepListSection,
  EditWriteFormSection,
  EntityListExpandableRow,
  FieldTextRef,
  ListBulkAction,
  ListEmptyStateSpec,
  ListRowAction,
  PageHelpSpec,
  ScreenDefinition,
  SecretMintScreenDefinition,
  TimelineScreenDefinition,
  ToolbarAction,
} from "@cosmicdrift/kumiko-types/screen";
import type { WorkspaceDefinition } from "@cosmicdrift/kumiko-types/workspace";
import { isExplicitDotFormKey } from "../engine/i18n-key.ts";
import { type QnType, QnTypes, qualifyEntityName } from "../engine/qualified-name.ts";
import type { FieldsOrGroupsSection } from "../engine/screen-helpers.ts";
import {
  isExtensionEditSection,
  isWriteFormEditSection,
  normalizeListColumn,
  sectionFieldSpecs,
} from "../engine/screen-helpers.ts";
import type { ScreenKind, ScreenOfKind } from "../engine/screen-kind.ts";
import type { FieldDefinition } from "../engine/types/fields.ts";
import type { FeatureDefinition } from "../engine/types/index.ts";
import type { TranslationValue } from "../ui-types/plural.ts";
import { compareByCodepoint } from "../utils/compare.ts";
import { pushDetailGuidanceKeys } from "./required-surface-guidance-keys.ts";

/** Pseudo-entity for actionForm field labels (renderer action-form-shim). */
export const ACTION_FORM_ENTITY = "__action-form__";

/** Pseudo-entity for configEdit field labels (renderer config-edit-shim). */
export const CONFIG_EDIT_ENTITY = "__config-edit__";

/** Pseudo-entity for projectionDetail field labels (renderer projection-detail-shim). */
export const PROJECTION_DETAIL_ENTITY = "__projection-detail__";

/** Pseudo-entity for a projectionDetail writeForm section's own fieldDefs
 *  (distinct from PROJECTION_DETAIL_ENTITY — the section's fields aren't
 *  drawn from the host record's display entity). */
export const WRITE_FORM_SECTION_ENTITY = "__write-form-section__";

export function fieldLabelKey(featureName: string, entityName: string, fieldName: string): string {
  return `${featureName}:entity:${entityName}:field:${fieldName}`;
}

export function handlerTitleKey(handlerQn: string): string {
  return `${handlerQn}:title`;
}

export function handlerDescriptionKey(handlerQn: string): string {
  return `${handlerQn}:description`;
}

// `feature:name` becomes `feature:webhook:name`, so the keys never collide with handler keys.
function webhookEventKeyBase(webhookEventQn: string): string {
  const separator = webhookEventQn.indexOf(":");
  return `${webhookEventQn.slice(0, separator)}:webhook:${webhookEventQn.slice(separator + 1)}`;
}

export function webhookEventDescriptionKey(webhookEventQn: string): string {
  return `${webhookEventKeyBase(webhookEventQn)}:description`;
}

/** `fieldPath` is the payload row name as the docs list it, nested fields dotted. */
export function webhookEventFieldKey(webhookEventQn: string, fieldPath: string): string {
  return `${webhookEventKeyBase(webhookEventQn)}:field:${fieldPath}`;
}

export function handlerFieldLabelKey(handlerQn: string, fieldName: string): string {
  return `${handlerQn}:field:${fieldName}`;
}

export type HandlerTranslationTexts = {
  readonly title: TranslationEntry;
  readonly description?: TranslationEntry;
  readonly fields?: Readonly<Record<string, TranslationEntry>>;
};

export type HandlerTranslations = {
  readonly writes?: Readonly<Record<string, HandlerTranslationTexts>>;
  readonly queries?: Readonly<Record<string, HandlerTranslationTexts>>;
};

// Handler names are the short names given to r.writeHandler / r.queryHandler; the QN is
// qualified the same way the registry does, so the keys match what boot validation requires.
export function handlerTranslationKeys(
  featureName: string,
  handlers: HandlerTranslations,
): TranslationKeys {
  const keys: Record<string, TranslationEntry> = {};
  const add = (
    type: QnType,
    byName: Readonly<Record<string, HandlerTranslationTexts>> | undefined,
  ) => {
    for (const [name, texts] of Object.entries(byName ?? {})) {
      const handlerQn = qualifyEntityName(featureName, type, name);
      keys[handlerTitleKey(handlerQn)] = texts.title;
      if (texts.description !== undefined) {
        keys[handlerDescriptionKey(handlerQn)] = texts.description;
      }
      for (const [field, label] of Object.entries(texts.fields ?? {})) {
        keys[handlerFieldLabelKey(handlerQn, field)] = label;
      }
    }
  };
  add(QnTypes.write, handlers.writes);
  add(QnTypes.query, handlers.queries);
  return keys;
}

export function booleanFacetOptionKeys(
  featureName: string,
  entityName: string,
  fieldName: string,
): readonly string[] {
  const base = `${featureName}:entity:${entityName}:field:${fieldName}:option`;
  return [`${base}:true`, `${base}:false`];
}

export function selectFacetOptionKey(
  featureName: string,
  entityName: string,
  fieldName: string,
  value: string,
): string {
  return `${featureName}:entity:${entityName}:field:${fieldName}:option:${value}`;
}

export function screenTitleKey(screenId: string): string {
  return `screen:${screenId}.title`;
}

function isI18nKey(value: string): boolean {
  return value.includes(":") || isExplicitDotFormKey(value);
}

/**
 * `treatAsKey` bypasses the colon-only `isI18nKey` check — used by the Settings-Hub
 * generator's dot-form labels (`${feature}.settings`, mask titles), which are
 * always i18n references by construction, never literal display text.
 * `isI18nKey` itself also accepts dot-form labels explicitly marked via `i18nKey()`.
 */
function pushKey(out: Set<string>, value: string | undefined, treatAsKey = false): void {
  if (value !== undefined && (treatAsKey || isI18nKey(value))) out.add(value);
}

function pushBulkActionKeys(out: Set<string>, bulk: ListBulkAction): void {
  if ("screen" in bulk || "query" in bulk) pushKey(out, bulk.label);
  else pushKey(out, bulk.confirm);
}

function editFieldName(f: string | { readonly field: string }): string {
  return typeof f === "string" ? f : f.field;
}

// Placeholder, affix texts and the fill button label of a field spec; a `{ field }`
// affix reads another form field and is no key.
function pushEditFieldTextKeys(out: Set<string>, spec: EditFieldSpec, treatAsKey = false): void {
  // skip: shorthand field name carries no texts
  if (typeof spec === "string") return;
  pushKey(out, spec.placeholder, treatAsKey);
  pushKey(out, spec.emptyLabel, treatAsKey);
  for (const affix of [spec.prefix, spec.suffix]) {
    if (typeof affix === "string") pushKey(out, affix, treatAsKey);
  }
  for (const choice of spec.quickChoices ?? []) pushKey(out, choice.label, treatAsKey);
  for (const chip of spec.textChips ?? []) {
    pushKey(out, chip.label, treatAsKey);
    pushKey(out, chip.text, treatAsKey);
  }
  pushKey(out, spec.fillAction?.label, treatAsKey);
  for (const fact of spec.fillAction?.facts ?? []) pushKey(out, fact.label, treatAsKey);
  for (const chip of spec.aiAssist?.chips ?? []) pushKey(out, chip.label, treatAsKey);
  pushKey(out, spec.aiAssist?.prompt?.placeholder, treatAsKey);
  pushOptionDescriptionKeys(out, spec.optionDescriptions);
}

// Group titles are translated exactly like the section title (computeEditViewModel).
function pushSectionTitles(
  out: Set<string>,
  section: { readonly title?: string; readonly subtitle?: string } & FieldsOrGroupsSection,
  treatAsKey = false,
): void {
  pushKey(out, section.title, treatAsKey);
  pushKey(out, section.subtitle, treatAsKey);
  for (const group of section.groups ?? []) pushKey(out, group.title, treatAsKey);
}

type ActionFormShapedStep = Pick<SecretMintScreenDefinition, "fields" | "layout">;

// Field labels and section titles of a step rendered through the action-form shim.
function pushActionFormShapedKeys(
  out: Set<string>,
  featureName: string,
  step: ActionFormShapedStep,
): void {
  for (const fieldName of Object.keys(step.fields)) {
    out.add(fieldLabelKey(featureName, ACTION_FORM_ENTITY, fieldName));
  }
  for (const section of step.layout.sections) {
    if (isExtensionEditSection(section)) {
      pushKey(out, section.title);
      continue;
    }
    if (section.kind === "relatedList" || section.kind === "stepList" || section.kind === "chart")
      continue; // rejected at boot, unreachable here
    pushSectionTitles(out, section);
    for (const f of sectionFieldSpecs(section)) {
      out.add(fieldLabelKey(featureName, ACTION_FORM_ENTITY, editFieldName(f)));
      pushEditFieldTextKeys(out, f);
    }
  }
}

function pushRowActionKeys(out: Set<string>, action: ListRowAction): void {
  pushKey(out, typeof action.label === "object" ? action.label.key : action.label);
  pushKey(
    out,
    typeof action.disabledReason === "object" ? action.disabledReason.key : action.disabledReason,
  );
  if (
    action.kind === "writeHandler" ||
    action.kind === "clientAction" ||
    action.kind === undefined
  ) {
    pushKey(out, typeof action.confirm === "object" ? action.confirm.key : action.confirm);
    pushKey(out, action.confirmLabel);
    pushKey(
      out,
      typeof action.confirmTitle === "object" ? action.confirmTitle.key : action.confirmTitle,
    );
  }
  if (action.kind === "clientAction" && action.successMessage !== false) {
    pushKey(out, action.successMessage);
  }
  if (action.kind === "drawer") {
    pushKey(out, action.title);
    pushKey(out, action.subtitle);
  }
}

function pushDashboardScreenKeys(out: Set<string>, dashboard: DashboardScreenDefinition): void {
  for (const panel of dashboard.panels) pushDashboardPanelKeys(out, panel);
  if (dashboard.filter !== undefined) pushDashboardFilterKeys(out, dashboard.filter);
  for (const option of dashboard.timeRange?.options ?? []) pushKey(out, option.label);
  pushKey(out, dashboard.scope?.badge);
  pushKey(out, dashboard.scope?.notice);
  for (const action of dashboard.actions ?? []) pushRowActionKeys(out, action);
  for (const action of dashboard.headerNavigation ?? []) pushToolbarActionKeys(out, action);
  pushKey(out, dashboard.emptyStart?.title);
  for (const action of dashboard.emptyStart?.actions ?? []) pushToolbarActionKeys(out, action);
  for (const action of dashboard.headerActions ?? []) pushToolbarActionKeys(out, action);
}

function pushTimelineScreenKeys(out: Set<string>, timeline: TimelineScreenDefinition): void {
  for (const lane of timeline.lanes) pushKey(out, lane.label);
  if (timeline.filter === undefined) return;
  pushKey(out, timeline.filter.label);
  for (const option of timeline.filter.options) pushKey(out, option.label);
}

function pushDashboardPanelKeys(out: Set<string>, panel: DashboardPanelDefinition): void {
  // skip: custom panels translate themselves, so no key is collected here
  if (panel.kind === "custom") return;
  pushKey(out, panel.label);
  if (panel.kind === "screen") {
    pushKey(out, panel.collapsed?.actionLabel);
    pushKey(out, panel.collapsed?.hint);
    pushKey(out, panel.collapsed?.wayLabel);
  }
  if (panel.kind === "chart" || panel.kind === "stat-group" || panel.kind === "list") {
    pushKey(out, panel.subtitle);
  }
  if (panel.kind === "list") pushKey(out, panel.footerLink?.label);
  if (panel.kind === "list") pushKey(out, panel.footnote);
  if (panel.kind === "stat-group") pushKey(out, panel.link?.label);
  if (panel.kind === "text") pushDashboardTextBlockKeys(out, panel);
  if (panel.kind === "chart") pushDashboardChartSpecKeys(out, panel);
  if (
    panel.kind === "chart" ||
    panel.kind === "list" ||
    panel.kind === "feed" ||
    panel.kind === "progress-list"
  ) {
    pushKey(out, panel.emptyLabel);
    pushKey(out, panel.emptyHint);
  }
  pushDashboardChildLabelKeys(out, panel);
}

function pushDashboardChildLabelKeys(out: Set<string>, panel: DashboardPanelDefinition): void {
  if (panel.kind === "stat-group") {
    for (const stat of panel.stats) pushKey(out, stat.label);
  }
  if (panel.kind === "list") {
    for (const action of panel.rowActions ?? []) pushRowActionKeys(out, action);
    for (const col of panel.columns) {
      const normalized = normalizeListColumn(col);
      if (normalized.label !== undefined) pushKey(out, normalized.label);
      pushKey(out, normalized.hint?.emptyLabel);
    }
  }
}

function pushDashboardTextKey(out: Set<string>, text: DashboardText): void {
  pushKey(out, typeof text === "string" ? text : text.i18nKey);
}

function pushDashboardTextBlockKeys(out: Set<string>, panel: DashboardTextPanel): void {
  for (const block of [...(panel.blocks ?? []), ...(panel.narrowBlocks ?? [])]) {
    // skip: code is shown verbatim, not translated
    if (block.kind === "code") continue;
    if (block.kind === "list") {
      for (const item of block.items) {
        const isPlainText = typeof item === "string" || "i18nKey" in item;
        pushDashboardTextKey(out, isPlainText ? item : item.text);
      }
    } else {
      pushDashboardTextKey(out, block.text);
    }
  }
}

function pushStepListOrChartSectionKeys(
  out: Set<string>,
  section: EditStepListSection | EditChartSection,
): void {
  pushKey(out, section.title);
  pushKey(out, section.subtitle);
  if (section.kind === "chart") {
    pushDashboardChartSpecKeys(out, section.chart);
    for (const action of section.actions ?? []) pushRowActionKeys(out, action);
  }
}

function pushDashboardChartSpecKeys(out: Set<string>, spec: DashboardChartSpec): void {
  pushKey(out, spec.unit);
  pushKey(out, spec.yAxisLabel);
  for (const option of spec.ranges?.options ?? []) pushKey(out, option.label);
  for (const kind of Object.values(spec.markerKinds ?? {})) pushKey(out, kind.label);
  for (const threshold of spec.thresholds ?? []) pushKey(out, threshold.label);
}

function pushDashboardFilterKeys(out: Set<string>, filter: DashboardFilterDefinition): void {
  pushKey(out, filter.label);
  if (filter.allLabel !== undefined) pushKey(out, filter.allLabel);
  if (filter.placeholder !== undefined) pushKey(out, filter.placeholder);
  for (const opt of filter.options ?? []) pushKey(out, opt.label);
}

function pushToolbarActionKeys(out: Set<string>, action: ToolbarAction): void {
  pushKey(out, action.label);
  pushKey(out, action.disabledReason);
  if (action.kind === "writeHandler") {
    pushKey(out, action.confirm);
    pushKey(out, action.confirmLabel);
    pushKey(out, action.confirmTitle);
  }
  // drawer-kind carries no confirm/confirmLabel — action.label is the
  // toolbar button and the Drawer title unless `title` overrides it.
  if (action.kind === "drawer") {
    pushKey(out, action.title);
    pushKey(out, action.subtitle);
  }
}

function pushPageHelpKeys(out: Set<string>, pageHelp: PageHelpSpec | undefined): void {
  for (const section of pageHelp?.sections ?? []) {
    pushKey(out, section.title);
    if (section.kind === "text") pushKey(out, section.text);
  }
}

function pushRelatedListSectionKeys(
  out: Set<string>,
  section: EntityListExpandableRow | EditRelatedListSection,
): void {
  pushKey(out, section.title);
  pushKey(out, section.description);
  pushKey(out, section.itemNoun);
  for (const col of section.columns) {
    const normalized = normalizeListColumn(col);
    if (normalized.label !== undefined) pushKey(out, normalized.label);
  }
  for (const action of section.rowActions ?? []) pushRowActionKeys(out, action);
  const grouping = section.table?.grouping;
  pushKey(out, grouping?.label);
  for (const label of Object.values<string>(grouping?.labels ?? {})) pushKey(out, label);
  for (const variant of section.emptyState?.variants ?? []) {
    pushKey(out, variant.title);
    pushKey(out, variant.description);
  }
}

function pushListEmptyStateKeys(
  out: Set<string>,
  emptyState: ListEmptyStateSpec | undefined,
): void {
  pushKey(out, emptyState?.title);
  pushKey(out, emptyState?.description);
  pushKey(out, emptyState?.tip);
  if (emptyState?.action !== undefined) pushRowActionKeys(out, emptyState.action);
}

function pushExpandableRowKeys(out: Set<string>, section: EntityListExpandableRow): void {
  pushRelatedListSectionKeys(out, section);
  pushKey(out, section.arrange?.hint);
  for (const action of section.actions ?? []) pushRowActionKeys(out, action);
  for (const action of section.toolbarActions ?? []) pushToolbarActionKeys(out, action);
  pushKey(out, section.emptyState?.title);
  pushKey(out, section.emptyState?.description);
  if (section.emptyState?.action !== undefined) {
    pushRowActionKeys(out, section.emptyState.action);
  }
}

type ScreenKeyCollectorContext = {
  readonly out: Set<string>;
  readonly featureName: string;
  readonly treatDotFormAsKey: boolean;
  readonly entities: FeatureDefinition["entities"];
};

type ScreenKeyCollectors = {
  readonly [K in ScreenKind]: (ctx: ScreenKeyCollectorContext, screen: ScreenOfKind[K]) => void;
};

type FieldLabelOverrides = Readonly<Record<string, FieldTextRef>> | undefined;

function fieldTextRefKeys(ref: FieldTextRef): readonly string[] {
  if (typeof ref === "string") return [ref];
  return "byField" in ref ? [...Object.values(ref.keys), ref.otherwise] : [ref.key];
}

function pushFieldLabelOrOverrideKey(
  ctx: ScreenKeyCollectorContext,
  labelEntity: string,
  fieldName: string,
  fieldLabels: FieldLabelOverrides,
  treatAsKey = false,
): void {
  const override = fieldLabels?.[fieldName];
  if (override !== undefined) {
    for (const key of fieldTextRefKeys(override)) pushKey(ctx.out, key, treatAsKey);
  } else ctx.out.add(fieldLabelKey(ctx.featureName, labelEntity, fieldName));
}

function pushListChromeKeys(
  out: Set<string>,
  list: ScreenOfKind["entityList"] | ScreenOfKind["projectionList"],
): void {
  for (const col of list.columns) pushKey(out, normalizeListColumn(col).hint?.emptyLabel);
  for (const option of list.sortOptions ?? []) pushKey(out, option.label);
  pushKey(out, list.createLabel);
  pushKey(out, list.searchPlaceholder);
  pushKey(out, list.description);
  pushKey(out, list.notice?.text);
  pushKey(out, list.notice?.link?.label);
  pushListEmptyStateKeys(out, list.emptyState);
  for (const action of list.rowActions ?? []) pushRowActionKeys(out, action);
  for (const action of list.toolbarActions ?? []) pushToolbarActionKeys(out, action);
  for (const bulk of list.bulkActions ?? []) pushBulkActionKeys(out, bulk);
}

function collectEntityListKeys(
  ctx: ScreenKeyCollectorContext,
  list: ScreenOfKind["entityList"],
): void {
  for (const col of list.columns) {
    const normalized = normalizeListColumn(col);
    if (normalized.label !== undefined) {
      pushKey(ctx.out, normalized.label);
    } else {
      ctx.out.add(fieldLabelKey(ctx.featureName, list.entity, normalized.field));
    }
  }
  pushListChromeKeys(ctx.out, list);
  pushPageHelpKeys(ctx.out, list.pageHelp);
  if (list.expandableRow !== undefined) pushExpandableRowKeys(ctx.out, list.expandableRow);
}

function collectProjectionListKeys(
  ctx: ScreenKeyCollectorContext,
  list: ScreenOfKind["projectionList"],
): void {
  // No entity means there are no field-label fallbacks; only explicit column labels are
  // collected.
  for (const col of list.columns) {
    const normalized = normalizeListColumn(col);
    if (normalized.label !== undefined) pushKey(ctx.out, normalized.label);
  }
  pushListChromeKeys(ctx.out, list);
  pushKey(ctx.out, list.footnote);
}

function pushEditLayoutSectionKeys(
  ctx: ScreenKeyCollectorContext,
  sections: ScreenOfKind["entityEdit"]["layout"]["sections"],
  textEntityOf: (fieldName: string) => string,
  fieldLabels: FieldLabelOverrides,
): void {
  for (const section of sections) {
    if (isExtensionEditSection(section)) {
      pushKey(ctx.out, section.title);
      continue;
    }
    if (section.kind === "relatedList" || section.kind === "stepList" || section.kind === "chart")
      continue; // rejected at boot, unreachable here
    pushSectionTitles(ctx.out, section);
    for (const f of sectionFieldSpecs(section)) {
      pushEditFieldTextKeys(ctx.out, f);
      const fieldName = editFieldName(f);
      pushFieldLabelOrOverrideKey(ctx, textEntityOf(fieldName), fieldName, fieldLabels);
    }
  }
}

function collectEntityEditKeys(
  ctx: ScreenKeyCollectorContext,
  edit: ScreenOfKind["entityEdit"],
): void {
  pushKey(ctx.out, edit.submitLabel);
  pushKey(ctx.out, edit.titleTemplate);
  pushEditLayoutSectionKeys(ctx, edit.layout.sections, () => edit.entity, edit.fieldLabels);
}

function pushPreviewKeys(
  ctx: ScreenKeyCollectorContext,
  preview: ScreenOfKind["actionForm"]["preview"],
): void {
  pushKey(ctx.out, preview?.title);
  for (const fact of preview?.facts ?? []) pushKey(ctx.out, fact.label);
  for (const column of preview?.list?.columns ?? []) {
    pushKey(ctx.out, column.label);
    for (const option of column.options ?? []) pushKey(ctx.out, option.label);
  }
  pushKey(ctx.out, preview?.bannerAction?.label);
  const locked = preview?.lockedWhileIncomplete;
  if (typeof locked === "object") pushKey(ctx.out, locked.reasonI18nKey);
  const emptyText = preview?.list?.emptyText;
  if (typeof emptyText === "string") pushKey(ctx.out, emptyText);
}

function actionFormTextEntityOf(
  ctx: ScreenKeyCollectorContext,
  form: ScreenOfKind["actionForm"],
): (fieldName: string) => string {
  const labelEntity = form.labelEntity;
  const entityFields = labelEntity === undefined ? undefined : ctx.entities?.[labelEntity]?.fields;
  return (fieldName) =>
    labelEntity !== undefined &&
    entityFields !== undefined &&
    Object.hasOwn(entityFields, fieldName)
      ? labelEntity
      : ACTION_FORM_ENTITY;
}

function collectActionFormKeys(
  ctx: ScreenKeyCollectorContext,
  form: ScreenOfKind["actionForm"],
): void {
  pushKey(ctx.out, form.submitLabel);
  pushKey(ctx.out, form.summary?.title);
  pushKey(ctx.out, form.summary?.subtitle);
  for (const action of form.footerActions ?? []) pushKey(ctx.out, action.label);
  for (const ref of Object.values(form.fieldDescriptions ?? {})) {
    for (const key of fieldTextRefKeys(ref)) pushKey(ctx.out, key);
  }
  pushKey(ctx.out, form.infoBand);
  for (const badge of Object.values(form.fieldBadges ?? {})) pushKey(ctx.out, badge.label);
  for (const link of form.successLinks ?? []) pushKey(ctx.out, link.label);
  if (form.formLink !== undefined) {
    pushKey(ctx.out, form.formLink.label);
    pushKey(ctx.out, form.formLink.prompt);
  }
  for (const fact of form.successFacts ?? []) pushKey(ctx.out, fact.label);
  pushPreviewKeys(ctx, form.preview);
  pushKey(ctx.out, form.successItems?.link?.label);
  const textEntityOf = actionFormTextEntityOf(ctx, form);
  for (const [fieldName, def] of Object.entries(form.fields)) {
    pushFieldLabelOrOverrideKey(ctx, textEntityOf(fieldName), fieldName, form.fieldLabels);
    pushOptionDescriptionKeys(ctx.out, def.type === "select" ? def.optionDescriptions : undefined);
  }
  pushEditLayoutSectionKeys(ctx, form.layout.sections, textEntityOf, form.fieldLabels);
}

function collectSecretMintKeys(
  ctx: ScreenKeyCollectorContext,
  mint: ScreenOfKind["secretMint"],
): void {
  const { out, featureName } = ctx;
  pushKey(out, mint.submitLabel);
  pushActionFormShapedKeys(out, featureName, mint);
  for (const ref of Object.values(mint.fieldDescriptions ?? {})) {
    for (const key of fieldTextRefKeys(ref)) pushKey(out, key);
  }
  pushKey(out, mint.reveal.title);
  pushKey(out, mint.reveal.warning);
  pushKey(out, mint.reveal.hint);
  pushKey(out, mint.reveal.confirmLabel);
  pushKey(out, mint.reveal.acknowledge);
  for (const revealField of mint.reveal.fields) {
    pushKey(out, revealField.label);
    pushKey(out, revealField.description);
  }
  if (mint.confirm !== undefined) {
    pushKey(out, mint.confirm.submitLabel);
    pushKey(out, mint.confirm.doneMessage);
    pushActionFormShapedKeys(out, featureName, mint.confirm);
  }
}

function pushConfigEditSectionKeys(
  ctx: ScreenKeyCollectorContext,
  config: ScreenOfKind["configEdit"],
): void {
  const { out, treatDotFormAsKey } = ctx;
  for (const section of config.layout.sections) {
    if (isExtensionEditSection(section)) {
      pushKey(out, section.title);
      continue;
    }
    if (section.kind === "relatedList" || section.kind === "stepList" || section.kind === "chart")
      continue; // rejected at boot, unreachable here
    pushSectionTitles(out, section, treatDotFormAsKey);
    pushKey(out, section.description, treatDotFormAsKey);
    for (const f of sectionFieldSpecs(section)) {
      pushEditFieldTextKeys(out, f, treatDotFormAsKey);
      pushFieldLabelOrOverrideKey(
        ctx,
        CONFIG_EDIT_ENTITY,
        editFieldName(f),
        config.fieldLabels,
        treatDotFormAsKey,
      );
    }
  }
}

function collectConfigEditKeys(
  ctx: ScreenKeyCollectorContext,
  config: ScreenOfKind["configEdit"],
): void {
  const { out, treatDotFormAsKey } = ctx;
  pushKey(out, config.submitLabel);
  pushKey(out, config.description, treatDotFormAsKey);
  for (const key of Object.values(config.fieldDescriptions ?? {})) {
    pushKey(out, key, treatDotFormAsKey);
  }
  for (const [fieldName, def] of Object.entries(config.fields)) {
    pushFieldLabelOrOverrideKey(
      ctx,
      CONFIG_EDIT_ENTITY,
      fieldName,
      config.fieldLabels,
      treatDotFormAsKey,
    );
    pushOptionDescriptionKeys(ctx.out, def.type === "select" ? def.optionDescriptions : undefined);
  }
  pushConfigEditSectionKeys(ctx, config);
}

function collectSecretsEditKeys(
  ctx: ScreenKeyCollectorContext,
  secretsEdit: ScreenOfKind["secretsEdit"],
): void {
  const { out, treatDotFormAsKey } = ctx;
  for (const key of Object.values(secretsEdit.fieldLabels)) pushKey(out, key, treatDotFormAsKey);
  for (const key of Object.values(secretsEdit.fieldHints ?? {})) {
    pushKey(out, key, treatDotFormAsKey);
  }
  for (const section of secretsEdit.sections) pushKey(out, section.title, treatDotFormAsKey);
}

function pushWriteFormSectionKeys(
  ctx: ScreenKeyCollectorContext,
  section: EditWriteFormSection,
): void {
  pushKey(ctx.out, section.title);
  pushKey(ctx.out, section.description);
  pushKey(ctx.out, section.submitLabel);
  for (const f of section.fields) {
    pushEditFieldTextKeys(ctx.out, f);
    ctx.out.add(fieldLabelKey(ctx.featureName, WRITE_FORM_SECTION_ENTITY, editFieldName(f)));
  }
}

function collectProjectionDetailKeys(
  ctx: ScreenKeyCollectorContext,
  detail: ScreenOfKind["projectionDetail"],
): void {
  for (const metric of detail.metrics ?? []) pushKey(ctx.out, metric.label);
  if (detail.nextStep?.contact?.action !== undefined)
    pushRowActionKeys(ctx.out, detail.nextStep.contact.action);
  pushKey(ctx.out, detail.header?.narrowTitle);
  pushPageHelpKeys(ctx.out, detail.pageHelp);
  for (const section of detail.layout.sections) {
    pushKey(ctx.out, section.tabLabel);
    pushKey(ctx.out, section.tabBadge);
    if ("descriptionNarrow" in section) pushKey(ctx.out, section.descriptionNarrow);
  }
  pushDetailGuidanceKeys(
    detail,
    (value) => pushKey(ctx.out, value),
    (action) => pushRowActionKeys(ctx.out, action),
  );
  for (const section of detail.layout.sections) {
    if (isExtensionEditSection(section)) {
      pushKey(ctx.out, section.title);
      continue;
    }
    if (section.kind === "relatedList") {
      pushRelatedListSectionKeys(ctx.out, section);
      pushPageHelpKeys(ctx.out, section.pageHelp);
      for (const bulk of section.bulkActions ?? []) pushBulkActionKeys(ctx.out, bulk);
      continue;
    }
    if (section.kind === "stepList" || section.kind === "chart") {
      pushStepListOrChartSectionKeys(ctx.out, section);
      continue;
    }
    if (isWriteFormEditSection(section)) {
      pushWriteFormSectionKeys(ctx, section);
      continue;
    }
    pushSectionTitles(ctx.out, section);
    for (const f of sectionFieldSpecs(section)) {
      pushEditFieldTextKeys(ctx.out, f);
      pushFieldLabelOrOverrideKey(
        ctx,
        PROJECTION_DETAIL_ENTITY,
        editFieldName(f),
        detail.fieldLabels,
      );
    }
  }
}

const SCREEN_KEY_COLLECTORS: ScreenKeyCollectors = {
  entityList: collectEntityListKeys,
  projectionList: collectProjectionListKeys,
  entityEdit: collectEntityEditKeys,
  actionForm: collectActionFormKeys,
  secretMint: collectSecretMintKeys,
  configEdit: collectConfigEditKeys,
  secretsEdit: collectSecretsEditKeys,
  projectionDetail: collectProjectionDetailKeys,
  dashboard: (ctx, screen) => pushDashboardScreenKeys(ctx.out, screen),
  timeline: (ctx, screen) => pushTimelineScreenKeys(ctx.out, screen),
  // Custom screens translate their own texts.
  custom: () => {},
};

function collectScreenKeysOfKind<K extends ScreenKind>(
  ctx: ScreenKeyCollectorContext,
  kind: K,
  screen: ScreenOfKind[K],
): void {
  SCREEN_KEY_COLLECTORS[kind](ctx, screen);
}

export type RequiredKeysOptions = {
  /** Bypass `isI18nKey`'s colon-only check for generated dot-form labels. */
  readonly treatDotFormAsKey?: boolean;
  /** Entities of the screen's feature; an actionForm `labelEntity` resolves its field keys against them. */
  readonly entities?: FeatureDefinition["entities"];
};

export function requiredKeysFromScreen(
  featureName: string,
  screen: ScreenDefinition,
  options: RequiredKeysOptions = {},
): readonly string[] {
  const ctx: ScreenKeyCollectorContext = {
    out: new Set<string>(),
    featureName,
    treatDotFormAsKey: options.treatDotFormAsKey ?? false,
    entities: options.entities,
  };
  pushKey(ctx.out, screenTitleKey(screen.id));
  // An unknown type is only reachable by casting past ScreenDefinition and yields the title key alone.
  if (Object.hasOwn(SCREEN_KEY_COLLECTORS, screen.type)) {
    collectScreenKeysOfKind(ctx, screen.type, screen);
  }
  return [...ctx.out];
}

export function requiredKeysFromNav(
  nav: NavDefinition,
  options: RequiredKeysOptions = {},
): readonly string[] {
  const out = new Set<string>();
  pushKey(out, nav.label, options.treatDotFormAsKey ?? false);
  return [...out];
}

export function requiredKeysFromWorkspace(ws: WorkspaceDefinition): readonly string[] {
  const out = new Set<string>();
  pushKey(out, ws.label);
  if (ws.note !== undefined) pushKey(out, ws.note.label);
  return [...out];
}

function collectEntityListFilterKeys(feature: FeatureDefinition, out: Set<string>): void {
  for (const screen of Object.values(feature.screens)) {
    if (screen.type !== "entityList") continue;
    const entity = feature.entities?.[screen.entity];
    if (!entity) continue;
    for (const [fieldName, def] of Object.entries(entity.fields)) {
      if (!("filterable" in def) || def.filterable !== true) continue;
      if (def.type === "boolean") {
        for (const key of booleanFacetOptionKeys(feature.name, screen.entity, fieldName)) {
          out.add(key);
        }
      } else if (
        (def.type === "select" || def.type === "multiSelect") &&
        Array.isArray(def.options)
      ) {
        for (const value of def.options) {
          out.add(selectFacetOptionKey(feature.name, screen.entity, fieldName, value));
        }
      }
    }
  }
}

export function featureHasI18nSurface(feature: FeatureDefinition): boolean {
  if (Object.keys(feature.screens).length > 0) return true;
  if (Object.keys(feature.navs).length > 0) return true;
  if (Object.keys(feature.workspaces).length > 0) return true;
  for (const def of Object.values(feature.configKeys)) {
    if (def.mask !== undefined) return true;
  }
  return false;
}

export function requiredKeysFromFeature(feature: FeatureDefinition): readonly string[] {
  const out = new Set<string>();

  for (const screen of Object.values(feature.screens)) {
    for (const key of requiredKeysFromScreen(feature.name, screen, {
      entities: feature.entities,
    })) {
      out.add(key);
    }
  }
  for (const nav of Object.values(feature.navs)) {
    for (const key of requiredKeysFromNav(nav)) out.add(key);
  }
  for (const collection of Object.values(feature.contentCollections ?? {})) {
    pushKey(out, collection.nav.entryLabel);
  }
  for (const ws of Object.values(feature.workspaces)) {
    for (const key of requiredKeysFromWorkspace(ws)) out.add(key);
  }
  for (const def of Object.values(feature.configKeys)) {
    // mask.title is always an i18n key by construction (ConfigKeyDefinition contract), not literal text.
    pushKey(out, def.mask?.title, true);
  }
  collectEntityListFilterKeys(feature, out);

  return [...out];
}

/** Effective lookup keys — mirrors registry merge (`feature:localKey` + raw full keys). */
export function buildEffectiveTranslationKeys(features: readonly FeatureDefinition[]): Set<string> {
  const out = new Set<string>();
  for (const feature of features) {
    for (const key of Object.keys(feature.translations ?? {})) {
      out.add(`${feature.name}:${key}`);
      // Blank form too — Settings-Hub group namespaces (`group: "tenant-settings"`)
      // require `${group}.settings` which is not `${feature}:${key}`.
      out.add(key);
    }
  }
  return out;
}

export type TranslationLocaleGap = {
  readonly featureName: string;
  readonly key: string;
  readonly missingLocales: readonly string[];
};

export function hasLocaleValue(value: TranslationValue | undefined): boolean {
  if (value === undefined) return false;
  const forms = typeof value === "string" ? [value] : Object.values(value);
  return forms.every((form) => form.trim() !== "");
}

/**
 * Per feature, every translation key must carry every locale that any key of the
 * same feature carries. A feature with a single locale across all keys is
 * consistent by definition (locale packages, en-only framework features).
 */
export function findTranslationLocaleGaps(
  features: readonly FeatureDefinition[],
): readonly TranslationLocaleGap[] {
  const gaps: TranslationLocaleGap[] = [];
  for (const feature of features) {
    const entries = Object.entries(feature.translations ?? {});
    const featureLocales = new Set<string>();
    for (const [, byLocale] of entries) {
      for (const locale of Object.keys(byLocale)) featureLocales.add(locale);
    }
    if (featureLocales.size < 2) continue;
    const sortedLocales = [...featureLocales].sort(compareByCodepoint);
    for (const [key, byLocale] of entries) {
      const missingLocales = sortedLocales.filter((locale) => !hasLocaleValue(byLocale[locale]));
      if (missingLocales.length > 0) gaps.push({ featureName: feature.name, key, missingLocales });
    }
  }
  return gaps;
}

const LOCALE_PACKAGE_PREFIX = "locale-";

export type RequiredLocaleGap = {
  readonly featureName: string;
  readonly key: string;
  readonly missingLocales: readonly string[];
};

const PLURAL_FORM_NAMES = ["zero", "one", "two", "few", "many", "other"] as const;

type LocalesByName = {
  readonly localesByName: ReadonlyMap<string, ReadonlySet<string>>;
  readonly blankLocalesByName: ReadonlyMap<string, ReadonlySet<string>>;
};

function collectLocalesByName(features: readonly FeatureDefinition[]): LocalesByName {
  // A plain key of a regular feature is only its own; registering it raw would let two
  // features with the same plain key cover each other's missing locales.
  const namesOf = (featureName: string, key: string): readonly string[] =>
    featureName.startsWith(LOCALE_PACKAGE_PREFIX) || key.includes(":")
      ? [`${featureName}:${key}`, key]
      : [`${featureName}:${key}`];
  const localesByName = new Map<string, Set<string>>();
  const blankLocalesByName = new Map<string, Set<string>>();
  const addAll = (target: Map<string, Set<string>>, name: string, locales: readonly string[]) => {
    const set = target.get(name) ?? new Set<string>();
    for (const locale of locales) set.add(locale);
    target.set(name, set);
  };
  for (const feature of features) {
    for (const [key, byLocale] of Object.entries(feature.translations ?? {})) {
      const entries = Object.entries(byLocale);
      const present = entries
        .filter(([, value]) => hasLocaleValue(value))
        .map(([locale]) => locale);
      const blank = entries.filter(([, value]) => !hasLocaleValue(value)).map(([locale]) => locale);
      for (const name of namesOf(feature.name, key)) {
        addAll(localesByName, name, present);
        addAll(blankLocalesByName, name, blank);
      }
    }
  }
  return { localesByName, blankLocalesByName };
}

function presentLocalesForKey(
  effective: string,
  key: string,
  localesByName: ReadonlyMap<string, ReadonlySet<string>>,
  blankLocalesByName: ReadonlyMap<string, ReadonlySet<string>>,
): Set<string> {
  // Locale packages spell plurals as flat `.one`/`.other` keys; `other` is the form every locale has.
  const present = new Set<string>(
    [effective, key, `${effective}.other`, `${key}.other`].flatMap((name) => [
      ...(localesByName.get(name) ?? []),
    ]),
  );
  // A blank flat form (`.one`) leaves the plural incomplete even when `.other` is filled.
  for (const name of [effective, key]) {
    for (const form of PLURAL_FORM_NAMES) {
      for (const locale of blankLocalesByName.get(`${name}.${form}`) ?? []) {
        present.delete(locale);
      }
    }
  }
  return present;
}

/**
 * Per translation key, the union of locales over ALL features must cover
 * `requiredLocales`. Locale packages translate other features' keys under the
 * full `feature:key` name, so the lookup unions by effective name. Raw names
 * only come from locale packages and already-prefixed keys. Entries that only translate another
 * mounted feature's key are not reported separately; the defining feature is.
 * Locale packages (`locale-*`) only contribute locales: their keys often belong to
 * client bundles (e.g. `auth.errors.*`) that no feature defines, so they are never
 * reported as gap owners.
 */
export function findRequiredLocaleGaps(
  features: readonly FeatureDefinition[],
  requiredLocales: readonly string[],
): readonly RequiredLocaleGap[] {
  const featureNames = new Set(features.map((feature) => feature.name));
  const { localesByName, blankLocalesByName } = collectLocalesByName(features);
  const gaps: RequiredLocaleGap[] = [];
  const reported = new Set<string>();
  for (const feature of features) {
    if (feature.name.startsWith(LOCALE_PACKAGE_PREFIX)) continue;
    for (const key of Object.keys(feature.translations ?? {})) {
      const prefix = key.includes(":") ? key.slice(0, key.indexOf(":")) : undefined;
      const translatesOtherFeature =
        prefix !== undefined && prefix !== feature.name && featureNames.has(prefix);
      if (translatesOtherFeature) continue;
      const effective = key.includes(":") ? key : `${feature.name}:${key}`;
      if (reported.has(effective)) continue;
      const present = presentLocalesForKey(effective, key, localesByName, blankLocalesByName);
      const missingLocales = requiredLocales.filter((locale) => !present.has(locale));
      if (missingLocales.length > 0) {
        reported.add(effective);
        gaps.push({ featureName: feature.name, key, missingLocales });
      }
    }
  }
  return gaps;
}

export function embeddedCellLabelKey(
  featureName: string,
  entityName: string,
  fieldName: string,
  subFieldName: string,
): string {
  return `${fieldLabelKey(featureName, entityName, fieldName)}:cell:${subFieldName}`;
}

export function embeddedCellOptionLabelKey(
  featureName: string,
  entityName: string,
  fieldName: string,
  subFieldName: string,
  value: string,
): string {
  return `${embeddedCellLabelKey(featureName, entityName, fieldName, subFieldName)}:option:${value}`;
}

function pushOptionDescriptionKeys(
  out: Set<string>,
  descriptions: Readonly<Partial<Record<string, string>>> | undefined,
): void {
  for (const key of Object.values(descriptions ?? {})) pushKey(out, key, true);
}

function pushFieldValueTranslationKeys(
  out: Set<string>,
  featureName: string,
  entityName: string,
  fieldName: string,
  def: FieldDefinition,
  includeEmbeddedCells: boolean,
): void {
  if (def.type === "select" || def.type === "multiSelect") {
    for (const value of def.options) {
      out.add(selectFacetOptionKey(featureName, entityName, fieldName, value));
    }
    pushOptionDescriptionKeys(out, def.type === "select" ? def.optionDescriptions : undefined);
    // skip: option keys are complete, nothing else to collect for select fields
    return;
  }
  // skip: only multi-row embedded fields render cell labels
  if (!includeEmbeddedCells || def.type !== "embedded" || def.multiple !== true) return;
  for (const [subName, sub] of Object.entries(def.schema)) {
    out.add(embeddedCellLabelKey(featureName, entityName, fieldName, subName));
    if (sub.type !== "select") continue;
    for (const value of sub.options) {
      out.add(embeddedCellOptionLabelKey(featureName, entityName, fieldName, subName, value));
    }
  }
}

function pushEntityListValueKeys(
  out: Set<string>,
  feature: FeatureDefinition,
  screen: ScreenOfKind["entityList"],
): void {
  const entity = feature.entities?.[screen.entity];
  if (!entity) return;
  for (const col of screen.columns) {
    const { field } = normalizeListColumn(col);
    const def = entity.fields[field];
    if (def) pushFieldValueTranslationKeys(out, feature.name, screen.entity, field, def, false);
  }
}

function pushEntityEditValueKeys(
  out: Set<string>,
  feature: FeatureDefinition,
  screen: ScreenOfKind["entityEdit"],
): void {
  const entity = feature.entities?.[screen.entity];
  if (!entity) return;
  for (const section of screen.layout.sections) {
    if (
      isExtensionEditSection(section) ||
      section.kind === "relatedList" ||
      section.kind === "stepList" ||
      section.kind === "chart"
    ) {
      continue;
    }
    for (const spec of sectionFieldSpecs(section)) {
      const field = editFieldName(spec);
      const def = entity.fields[field];
      if (def) pushFieldValueTranslationKeys(out, feature.name, screen.entity, field, def, true);
    }
  }
}

/** Keys for select option labels and embedded-list cells that the screens of one feature
 *  display. Opt-in via `requireFieldValueTranslations`: without them the renderer falls back
 *  to the raw option value or sub-field name. */
export function fieldValueTranslationKeysFromFeature(
  feature: FeatureDefinition,
): readonly string[] {
  const out = new Set<string>();
  for (const screen of Object.values(feature.screens)) {
    if (screen.type === "entityList") pushEntityListValueKeys(out, feature, screen);
    else if (screen.type === "entityEdit") pushEntityEditValueKeys(out, feature, screen);
  }
  return [...out];
}
