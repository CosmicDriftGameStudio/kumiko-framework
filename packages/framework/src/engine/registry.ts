import { validateExtensionPreSaveWiring } from "./boot-validator/entity-handler.ts";
import { dedupeFeatures } from "./dedupe-features.ts";
import { applyExtensionUsages } from "./registry-extension-usages.ts";
import { buildRegistryFacade } from "./registry-facade.ts";
import {
  populateClaimsAndAuth,
  populateConfigKeys,
  populateEvents,
  populateExtensionsAndSeeds,
  populateFeatureCore,
  populateHandlers,
  populateHooks,
  populateJobsAndNotifications,
  populateMetricsAndSecrets,
  populateProjectionsAndTables,
  populateScreensNavWorkspaces,
  populateTranslations,
} from "./registry-ingest.ts";
import { populateReadModelEntities } from "./registry-read-models.ts";
import { createInitialState } from "./registry-state.ts";
import {
  autoWireSoftDeleteJobs,
  buildEntityEventUpcasterChains,
  buildEventUpcasterChains,
  buildImplicitProjections,
  buildIncomingRelations,
  buildSearchableSortableCaches,
  computeHasRateLimitedHandler,
  finalizeWorkspaceNavMembership,
  populateHandlerEntityMappings,
  publishEventPiiCatalog,
  resolveJobTriggers,
  resolveNotificationTriggersAndRegisterHooks,
  validateBootGates,
  validateCrossTenantFileReadWithExtensionFields,
  validateEntityHookTargets,
  validateEventMigrationVersions,
  validateExtensionSelectors,
  validateExtensionUsageTargets,
  validateFieldAccessHandlersAreEntityMapped,
  validateJobBackoff,
  validateLifecycleHookTargets,
  validateLiveEntities,
  validateMaxDefers,
  validateMaxPerTenant,
  validateNotificationRecordMappings,
  validateNotificationRenamedFrom,
  validatePerTenantJobOptions,
  validateProjectionApplyKeys,
  validateRelationTargetsExist,
  validateRequiredFeatures,
} from "./registry-validate.ts";
import {
  resolveLiveIfMounted,
  validateLiveSources,
  validateSharedAnswers,
} from "./registry-validate-live.ts";
import type { FeatureDefinition, Registry } from "./types/index.ts";
import { validateNotificationCatalogCategories } from "./validate-notification-catalog.ts";

// This is where the magic happens. By "magic" I mean: precomputed maps.
// I build everything once at boot (hooks, relations, searchable fields, ...)
// so nothing has to iterate over objects at runtime. O(1) instead of O(n*m).
export function createRegistry(rawFeatures: readonly FeatureDefinition[]): Registry {
  const features = dedupeFeatures(rawFeatures);
  const state = createInitialState();

  for (const feature of features) {
    populateFeatureCore(state, feature);
    populateHandlers(state, feature);
    populateConfigKeys(state, feature);
    populateJobsAndNotifications(state, feature);
    populateEvents(state, feature);
    populateTranslations(state, feature);
    populateHooks(state, feature);
    populateExtensionsAndSeeds(state, feature);
    populateMetricsAndSecrets(state, feature);
    populateProjectionsAndTables(state, feature);
    populateClaimsAndAuth(state, feature);
    populateScreensNavWorkspaces(state, feature);
  }

  finalizeWorkspaceNavMembership(state);
  populateHandlerEntityMappings(state, features);
  validateExtensionSelectors(state);
  applyExtensionUsages(state);
  buildSearchableSortableCaches(state);
  buildImplicitProjections(state, features);
  populateReadModelEntities(state);
  buildIncomingRelations(state);
  validateFieldAccessHandlersAreEntityMapped(state, features);
  validateCrossTenantFileReadWithExtensionFields(state, features);
  validateExtensionPreSaveWiring(features);
  validateRelationTargetsExist(state);
  validateEventMigrationVersions(state, features);
  buildEventUpcasterChains(state, features);
  buildEntityEventUpcasterChains(state);
  validateProjectionApplyKeys(state);
  validateRequiredFeatures(state, features);
  resolveNotificationTriggersAndRegisterHooks(state);
  validateNotificationRecordMappings(state);
  validateNotificationRenamedFrom(state);
  validateNotificationCatalogCategories(state);
  validateLifecycleHookTargets(state);
  validateEntityHookTargets(state, features);
  resolveJobTriggers(state);
  validateBootGates(state);
  validatePerTenantJobOptions(state);
  resolveLiveIfMounted(state);
  validateLiveEntities(state);
  validateLiveSources(state);
  validateSharedAnswers(state);
  validateJobBackoff(state);
  validateMaxDefers(state);
  validateMaxPerTenant(state);
  validateExtensionUsageTargets(state);
  computeHasRateLimitedHandler(state);
  publishEventPiiCatalog(state);
  autoWireSoftDeleteJobs(state);

  return buildRegistryFacade(state);
}
