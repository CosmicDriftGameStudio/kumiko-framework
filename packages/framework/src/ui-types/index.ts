// @runtime client
//
// Client-safe subset of engine types + the two normalize helpers. Split
// out into its own subpath (`@cosmicdrift/kumiko-framework/ui-types`) so ui-core and
// renderer packages can import without pulling node-only framework
// internals (postgres, drizzle-kit, ioredis, bullmq, ...) into the
// browser or Expo bundle through the main `./engine` barrel.
//
// The main `./engine` barrel re-exports `createApp`, `defineFeature`,
// and other server-runtime factories. Even with `import type` on the
// consumer side, some bundlers pull evaluation of the barrel, which
// transitively reaches `pg` / `ioredis` / `tls`. This entry stays narrow:
// types + the two pure-fn normalize helpers. No runtime imports of node
// built-ins or of framework DB / pipeline modules.
//
// The `type` re-exports below still chain into files that contain
// runtime code (fields.ts → ownership.ts → drizzle-orm; handlers.ts →
// ioredis etc.). With `verbatimModuleSyntax: true` and `import type` on
// every hop the bundler strips those; this file reaches only type-space.
// When adding a symbol here, verify it's either a type or a pure
// helper with no cross-module side-effects.

export { NO_WIDGET_FIELD_TYPES } from "@cosmicdrift/kumiko-types/fields";
export type { DerivedCellRoundingTarget } from "../engine/embedded-derived.ts";
export {
  computeDerivedCellValue,
  roundDerivedCellValue,
  withDerivedCells,
} from "../engine/embedded-derived.ts";
export {
  findMissingConditionalRequirements,
  isFieldRequired,
  isFieldVisible,
  isMissingRequiredValue,
} from "../engine/field-state.ts";
export type { FormDerivationScreen } from "../engine/form-derivations.ts";
export {
  applyFormDerivations,
  isFormDerivationInputMode,
  isUnusedFallbackOperand,
} from "../engine/form-derivations.ts";
export type { ParsedFieldOptionsRef, ParsedRefTarget } from "../engine/parse-ref-target.ts";
export { parseFieldOptionsRef, parseRefTarget } from "../engine/parse-ref-target.ts";
export {
  ACTION_FORM_PSEUDO_ENTITY,
  availableSelectOptions,
  conditionFields,
  conditionLeaves,
  declaredSortNulls,
  evalFieldCondition,
  findUnavailableSelectOptions,
  instantSortKey,
  isAboveTabsStepList,
  isExtensionEditSection,
  isFieldsEditSection,
  isFooterWriteForm,
  isFormatSpec,
  isRecordLocked,
  isUnchangedValue,
  isWriteFormEditSection,
  normalizeEditField,
  normalizeListColumn,
  nullsSortFirst,
  pickEmptyStateText,
  resolveNavParentScreen,
  sectionFieldSpecs,
} from "../engine/screen-helpers.ts";
// Entity + field types. EntityDefinition is the canonical shape that
// view-model builders iterate; FieldDefinition is the per-field union
// (text, number, boolean, ...) they branch on. AccessRule is used by
// resolveNavigation to gate entries by user roles.
export type {
  EmbeddedDerivedCellDef,
  EntityDefinition,
  FieldDefinition,
  OptionsQueryPayload,
  SelectOptionTone,
  TextFieldDef,
} from "../engine/types/fields.ts";
export type { AccessRule } from "../engine/types/handlers.ts";
export { isOpenToAllGranted, isUiAccessGranted } from "../engine/types/handlers.ts";
export type {
  IconKey,
  NavBadgeDefinition,
  NavDefinition,
  NavIconKey,
  NavMergedScreen,
} from "../engine/types/nav.ts";
export type {
  ActionFormFillOnChange,
  ActionFormFooterAction,
  ActionFormFormLink,
  ActionFormLoad,
  ActionFormMailto,
  ActionFormPreview,
  ActionFormPreviewBanner,
  ActionFormPreviewFooterRow,
  ActionFormPreviewList,
  ActionFormRedirect,
  ActionFormScreenDefinition,
  ActionFormSuccessFact,
  ActionFormSuccessItems,
  ActionFormSuccessLink,
  ActionFormValueType,
  ConfigEditAction,
  ConfigEditPreview,
  ConfigEditPreviewLine,
  ConfigEditScreenDefinition,
  CustomScreenDefinition,
  DashboardChartMarkerKind,
  DashboardChartPanel,
  DashboardChartSpec,
  DashboardChartThreshold,
  DashboardCurrencyFormat,
  DashboardCustomPanel,
  DashboardDateParam,
  DashboardEmptyStart,
  DashboardFeedPanel,
  DashboardFilterDefinition,
  DashboardHeaderCsvAction,
  DashboardI18nText,
  DashboardLayout,
  DashboardListCountBadge,
  DashboardListFooterLink,
  DashboardListNarrow,
  DashboardListPanel,
  DashboardListRowToneMarker,
  DashboardMoneyParam,
  DashboardNavigateAction,
  DashboardPanelColumn,
  DashboardPanelDefinition,
  DashboardPanelEmptyState,
  DashboardPanelNarrow,
  DashboardPanelQueryOptions,
  DashboardPanelRow,
  DashboardPanelSpan,
  DashboardPanelVisibility,
  DashboardProgressListPanel,
  DashboardProgressTone,
  DashboardRefresh,
  DashboardRelativeTimeParam,
  DashboardScopeDefinition,
  DashboardScreenDefinition,
  DashboardScreenPanel,
  DashboardStatGroupLayout,
  DashboardStatGroupLink,
  DashboardStatGroupNarrow,
  DashboardStatGroupPanel,
  DashboardStatPanel,
  DashboardText,
  DashboardTextBlock,
  DashboardTextListItem,
  DashboardTextPanel,
  DashboardTextParam,
  DashboardTimeRangeDefinition,
  EditChartSection,
  EditExtensionSection,
  EditFieldSpec,
  EditFieldsSection,
  EditLayout,
  EditRelatedListSection,
  EditSectionSpec,
  EditStepListSection,
  EditWriteFormFooterSection,
  EditWriteFormInlineSection,
  EditWriteFormSection,
  EmbeddedListEditSpec,
  EntityEditAction,
  EntityEditScreenDefinition,
  EntityListArrange,
  EntityListFacetConfig,
  EntityListScreenDefinition,
  FieldAffix,
  FieldAiAssist,
  FieldAiAssistChip,
  FieldBadge,
  FieldCondition,
  FieldDateQuickChoice,
  FieldFillAction,
  FieldIconKey,
  FieldRenderer,
  FieldTextChip,
  FieldTextRef,
  FieldValueChips,
  FormWidth,
  ListBulkAction,
  ListColumnEdit,
  ListColumnHint,
  ListColumnSpec,
  ListEmptyStateSpec,
  ListFacetSpec,
  ListNotice,
  ListPhoneRow,
  ListRowAction,
  ListRowDecoration,
  ListSortOption,
  ListSortSpec,
  ListTableOptions,
  ListTableSummaryRow,
  ListToolbarActionsPlacement,
  MetricNavigate,
  NativeHintComponent,
  PageHelpSection,
  PageHelpSpec,
  PageHelpStatusSection,
  PageHelpTextSection,
  PlatformComponent,
  ProjectionDetailAction,
  ProjectionDetailInitialTab,
  ProjectionDetailScreenDefinition,
  ProjectionListScreenDefinition,
  RecordBannerSpec,
  RecordBreadcrumbItem,
  RecordBreadcrumbSpec,
  RecordHeaderSubtitlePart,
  RecordNextStepSpec,
  RecordNotice,
  RecordProgress,
  RecordProgressSpec,
  RecordProgressStep,
  RecordStep,
  RecordStepsSpec,
  RecordSummarySpec,
  RecordTextParams,
  RelatedListEmptyStateSpec,
  RelatedListEmptyStateVariant,
  RelatedListRowTone,
  RelatedListToolbarAction,
  RowAction,
  RowActionActive,
  RowActionClientAction,
  RowActionDisplay,
  RowActionDownload,
  RowActionDrawer,
  RowActionMode,
  RowActionNavigate,
  RowActionWriteHandler,
  RowFieldExtractor,
  RowI18nRef,
  ScreenDefinition,
  ScreenFallback,
  ScreenFallbackByReason,
  ScreenFallbackReason,
  ScreenSlots,
  ScreenVisibility,
  SecretMintConfirmStep,
  SecretMintScreenDefinition,
  SecretsEditScreenDefinition,
  StepListItem,
  TimelineEntryKind,
  TimelineFilter,
  TimelineLane,
  TimelineScreenDefinition,
  TimelineView,
  ToolbarAction,
  TypeToConfirm,
} from "../engine/types/screen.ts";
export { MAX_BULK_SELECTION } from "../engine/types/screen.ts";
export type { TargetRef } from "../engine/types/target-ref.ts";
export type { TreeAction } from "../engine/types/tree-node.ts";
export type { WorkspaceDefinition } from "../engine/types/workspace.ts";
export type {
  HandlerTranslations,
  HandlerTranslationTexts,
} from "../i18n/required-surface-keys.ts";
export {
  ACTION_FORM_ENTITY,
  CONFIG_EDIT_ENTITY,
  handlerFieldLabelKey,
  handlerTitleKey,
  handlerTranslationKeys,
  PROJECTION_DETAIL_ENTITY,
  WRITE_FORM_SECTION_ENTITY,
} from "../i18n/required-surface-keys.ts";
export type {
  AppSchema,
  FeatureSchema,
  QualifiedContentCollection,
  WorkspaceSchema,
} from "./app-schema.ts";
export {
  CARD_META_MAX,
  cardColumnRoles,
  cardMetaLines,
  referencedFileFieldOf,
} from "./card-column-roles.ts";
export { type Formality, formalLocaleTag } from "./formality.ts";
export { resolveHomeScreenQn } from "./home-screen.ts";
export {
  LIST_ROW_META_COLUMNS,
  LIST_ROW_META_REFERENCES,
  REFERENCE_LOOKUP_SOURCES,
  SYSTEM_REFERENCE_LABELS,
  UNRESOLVED_REFERENCE_LABEL_KEYS,
} from "./list-row-meta.ts";
export {
  resolveTranslationValue,
  type TranslationValue,
  translationValueOtherText,
} from "./plural.ts";
