// @runtime client
// Qualified names for prompt-store handlers + the admin screen id.

export const PROMPT_STORE_FEATURE = "prompt-store" as const;

/** Extension point a feature uses to declare a code-owned prompt key (see registerPromptTemplate). */
export const PROMPT_TEMPLATE_EXTENSION = "promptTemplate" as const;

// Events are written under this name; renaming it strands every existing revision stream.
export const PROMPT_TEMPLATE_VERSION_ENTITY = "prompt-template-version";

export const PromptStoreHandlers = {
  edit: "prompt-store:write:edit",
  revert: "prompt-store:write:revert",
} as const;

export const PromptStoreQueries = {
  keys: "prompt-store:query:keys",
  revisions: "prompt-store:query:revisions",
  detail: "prompt-store:query:detail",
  /** Entity list — filterable by promptKey when a custom revisions query is not enough. */
  list: "prompt-store:query:prompt-template-version:list",
  entityDetail: "prompt-store:query:prompt-template-version:detail",
} as const;

/** TenantAdmin surface: list keys → edit content → roll back. */
export const PROMPT_ADMIN_SCREEN_ID = "prompt-admin" as const;

/** Editor for one prompt key, reached from PROMPT_ADMIN_SCREEN_ID via route entityId. */
export const PROMPT_ADMIN_EDIT_SCREEN_ID = "prompt-admin-edit" as const;

/** Client column-renderer for the prompt-admin list's author column. */
export const PROMPT_ADMIN_AUTHOR_CELL_COMPONENT = "PromptAuthorCell" as const;

/** Tab of the prompt editor that holds the model settings. */
export const PROMPT_MODEL_SETTINGS_SECTION_ID = "model-settings" as const;

export const PromptStoreReasons = {
  clearModelSettingsConflict: "prompt_store.clear_model_settings_conflict",
  revisionNotFound: "prompt_store.revision_not_found",
  modelSettingsLocked: "prompt_store.model_settings_locked",
  contentRequired: "prompt_store.content_required",
  noChange: "prompt_store.no_change",
  alreadyActive: "prompt_store.already_active",
} as const;
