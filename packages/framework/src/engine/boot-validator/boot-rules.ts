import { ACTION_FORM_PREVIEW_RULES } from "./action-form-preview-rules.ts";
import { AGENT_EFFECT_RULES } from "./agent-effect-rules.ts";
import { API_EXT_RULES } from "./api-ext-rules.ts";
import { BOOT_CHECK_RULES } from "./boot-check-rules.ts";
import { BOOT_ENVIRONMENT_RULES } from "./boot-environment-rules.ts";
import type { BootRule } from "./boot-rule.ts";
import { CARD_META_OVERFLOW_RULES } from "./card-meta-overflow-rules.ts";
import { CARD_ROLES_RULES } from "./card-roles-rules.ts";
import { CHILD_SEARCH_RULES } from "./child-search-rules.ts";
import { CONFIG_EDIT_ACTION_RULES } from "./config-edit-action-rules.ts";
import { CONFIG_KEY_RULES } from "./config-key-rules.ts";
import { DEFINITION_CONFIG_EVENTS_JOBS_RULES } from "./definition-config-events-jobs-rules.ts";
import { DEFINITION_EVENT_RULES } from "./definition-events-rules.ts";
import { FEATURE_DEFINITION_RULES } from "./definition-feature-rules.ts";
import { DEFINITION_FIELD_FACTORY_RULES } from "./definition-field-factories-rules.ts";
import { DEFINITION_HANDLER_RULES } from "./definition-handlers-rules.ts";
import { DEFINITION_OWNERSHIP_FROM_RULES } from "./definition-ownership-from-rules.ts";
import { DEFINITION_PROBE_RULES } from "./definition-probes-rules.ts";
import { DEFINITION_ROLE_ASSIGNMENT_RULES } from "./definition-role-assignment-rules.ts";
import { DEFINITION_UI_EXTENSION_RULES } from "./definition-ui-extensions-rules.ts";
import { DEFINITION_WEBHOOK_EVENT_RULES } from "./definition-webhook-events-rules.ts";
import { DERIVED_SQL_FIELD_RULES } from "./derived-sql-fields-rules.ts";
import { ENTITY_DECLARATION_RULES } from "./entity-declaration-rules.ts";
import { HANDLER_ACCESS_RULES } from "./entity-handler-access-rules.ts";
import { ENTITY_LIST_RULES } from "./entity-list-screens-rules.ts";
import { ENTITY_REFERENCE_EMBEDDED_RULES } from "./entity-reference-embedded-rules.ts";
import { ENTITY_SELECT_IMAGE_RULES } from "./entity-select-image-rules.ts";
import { ENTITY_STRUCTURE_RULES } from "./entity-structure-rules.ts";
import { FIELD_CONDITION_RULES } from "./field-conditions-rules.ts";
import { FORM_DERIVATION_RULES } from "./form-derivations-rules.ts";
import { HANDLER_DECLARATION_RULES } from "./handler-declaration-rules.ts";
import { HANDLER_FIELD_REFERENCE_RULES } from "./handler-field-references-rules.ts";
import { I18N_RULES } from "./i18n-keys-rules.ts";
import { LIST_BULK_ACTION_RULES } from "./list-bulk-actions-rules.ts";
import { LIST_QUERY_RULES } from "./list-query-rules.ts";
import { LIST_ROW_GUIDANCE_RULES } from "./list-row-guidance-rules.ts";
import { LIST_SORT_SUMMARY_RULES } from "./list-sort-summary-rules.ts";
import { LIST_TABLE_AGGREGATE_RULES } from "./list-table-aggregate-rules.ts";
import { LIST_TABLE_RULES } from "./list-table-rules.ts";
import { NAMED_FILTER_RULES } from "./named-filter-rules.ts";
import { NAV_RULES } from "./nav-rules.ts";
import { OWNERSHIP_RULES } from "./ownership-rules.ts";
import { PAGE_HELP_RULES } from "./page-help-rules.ts";
import { PII_RULES } from "./pii-retention-rules.ts";
import { QUERY_RULES } from "./query-rules.ts";
import { SCREEN_ACTION_RULES } from "./screens-actions-rules.ts";
import { DASHBOARD_CHART_RULES } from "./screens-dashboard-chart-rules.ts";
import { DASHBOARD_RULES } from "./screens-dashboard-rules.ts";
import { FORM_LAYOUT_RULES } from "./screens-forms-layout-rules.ts";
import { FORM_FIELD_RULES } from "./screens-forms-rules.ts";
import { PROJECTION_DETAIL_RULES } from "./screens-kind-projection-detail-rules.ts";
import { SCREEN_KIND_RULES } from "./screens-kind-rules.ts";
import { LIST_SCREEN_RULES } from "./screens-lists-rules.ts";
import { SCREEN_RULES } from "./screens-rules.ts";

export const FRAMEWORK_BOOT_RULE_TABLES = [
  PII_RULES,
  ENTITY_LIST_RULES,
  PAGE_HELP_RULES,
  NAMED_FILTER_RULES,
  I18N_RULES,
  CARD_META_OVERFLOW_RULES,
  CARD_ROLES_RULES,
  SCREEN_ACTION_RULES,
  CONFIG_EDIT_ACTION_RULES,
  API_EXT_RULES,
  BOOT_CHECK_RULES,
  DASHBOARD_RULES,
  DASHBOARD_CHART_RULES,
  FORM_FIELD_RULES,
  FORM_LAYOUT_RULES,
  LIST_ROW_GUIDANCE_RULES,
  LIST_SCREEN_RULES,
  SCREEN_KIND_RULES,
  PROJECTION_DETAIL_RULES,
  SCREEN_RULES,
  DERIVED_SQL_FIELD_RULES,
  HANDLER_ACCESS_RULES,
  ENTITY_REFERENCE_EMBEDDED_RULES,
  ENTITY_SELECT_IMAGE_RULES,
  ENTITY_STRUCTURE_RULES,
  FIELD_CONDITION_RULES,
  FORM_DERIVATION_RULES,
  HANDLER_FIELD_REFERENCE_RULES,
  LIST_TABLE_RULES,
  LIST_TABLE_AGGREGATE_RULES,
  LIST_QUERY_RULES,
  LIST_SORT_SUMMARY_RULES,
  LIST_BULK_ACTION_RULES,
  ACTION_FORM_PREVIEW_RULES,
  QUERY_RULES,
  BOOT_ENVIRONMENT_RULES,
  CONFIG_KEY_RULES,
  ENTITY_DECLARATION_RULES,
  HANDLER_DECLARATION_RULES,
  NAV_RULES,
  OWNERSHIP_RULES,
  CHILD_SEARCH_RULES,
  AGENT_EFFECT_RULES,
  DEFINITION_CONFIG_EVENTS_JOBS_RULES,
  DEFINITION_EVENT_RULES,
  FEATURE_DEFINITION_RULES,
  DEFINITION_FIELD_FACTORY_RULES,
  DEFINITION_HANDLER_RULES,
  DEFINITION_OWNERSHIP_FROM_RULES,
  DEFINITION_PROBE_RULES,
  DEFINITION_ROLE_ASSIGNMENT_RULES,
  DEFINITION_UI_EXTENSION_RULES,
  DEFINITION_WEBHOOK_EVENT_RULES,
] as const;

export const FRAMEWORK_BOOT_RULES: readonly BootRule[] = FRAMEWORK_BOOT_RULE_TABLES.flatMap(
  (table) => Object.values<BootRule>(table),
);
