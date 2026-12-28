// prompt-store barrel — public surface for consumers (ai-tasks triage and extract
// resolve their system-prompt via resolveActivePrompt) + Admin-UI write
// handlers (prompt-store:write:edit / revert) and query keys/revisions.

export {
  PROMPT_ADMIN_SCREEN_ID,
  PROMPT_STORE_FEATURE,
  PROMPT_STORE_TENANT_DATA_FEATURE_NAME,
  PROMPT_TEMPLATE_EXTENSION,
  PROMPT_TEMPLATE_VERSION_ENTITY,
  PromptStoreHandlers,
  PromptStoreQueries,
  PromptStoreReasons,
} from "./constants.ts";
export { promptTemplateVersionEntity } from "./entity.ts";
export {
  type AppendPromptRevisionResult,
  appendPromptRevision,
  createPromptStoreFeature,
  type PromptRevisionSnapshot,
  type PromptStoreFeatureOptions,
  promptRevisionAggregateId,
  promptStoreFeature,
  promptVersionTableFromRegistry,
  resolveActivePrompt,
  resolveActivePromptWithRevision,
} from "./feature.ts";
export { mergeModelSettings } from "./model-settings.ts";
export {
  type PromptTemplateRegistration,
  registerPromptTemplate,
} from "./prompt-template-registration.ts";
export { type PromptAndProvider, resolvePromptAndProvider } from "./resolve-prompt-and-provider.ts";
export { promptStoreTenantDataFeature } from "./tenant-data-feature.ts";
export { promptStoreUserDataFeature } from "./user-data-feature.ts";
