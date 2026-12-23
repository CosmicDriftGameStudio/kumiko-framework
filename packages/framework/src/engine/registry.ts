import { validateExtensionPreSaveWiring } from "./boot-validator/entity-extension-presave.ts";
import { dedupeFeatures } from "./dedupe-features.ts";
import {
  buildEntityEventUpcasterChains,
  buildEventUpcasterChains,
  publishEventPiiCatalog,
  validateEventMigrationVersions,
} from "./registry-event-upcasters.ts";
import { applyExtensionUsages } from "./registry-extension-usages.ts";
import { buildRegistryFacade } from "./registry-facade.ts";
import { populateHooks } from "./registry-hooks.ts";
import { buildImplicitProjections } from "./registry-implicit-projections.ts";
import {
  populateClaimsAndAuth,
  populateConfigKeys,
  populateEvents,
  populateExtensionsAndSeeds,
  populateFeatureCore,
  populateHandlers,
  populateMetricsAndSecrets,
} from "./registry-ingest.ts";
import { populateNotifications } from "./registry-ingest-notifications.ts";
import { populateProjectionsAndTables } from "./registry-ingest-tables.ts";
import {
  finalizeWorkspaceNavMembership,
  populateScreensNavWorkspaces,
  populateTranslations,
} from "./registry-ingest-ui.ts";
import { resolveJobTriggers } from "./registry-job-triggers.ts";
import {
  autoWireSoftDeleteJobs,
  populateJobs,
  validateBootGates,
  validateJobBackoff,
  validateMaxDefers,
  validateMaxPerTenant,
  validatePerTenantJobOptions,
} from "./registry-jobs.ts";
import {
  buildIncomingRelations,
  buildSearchableSortableCaches,
  computeHasRateLimitedHandler,
} from "./registry-lookup-caches.ts";
import { populateReadModelEntities } from "./registry-read-models.ts";
import { createInitialState } from "./registry-state.ts";
import {
  populateHandlerEntityMappings,
  validateCrossTenantFileReadWithExtensionFields,
  validateFieldAccessHandlersAreEntityMapped,
} from "./registry-validate-access.ts";
import {
  resolveLiveIfMounted,
  validateLiveSources,
  validateSharedAnswers,
} from "./registry-validate-live.ts";
import {
  resolveNotificationTriggersAndRegisterHooks,
  validateNotificationRecordMappings,
  validateNotificationRenamedFrom,
} from "./registry-validate-notifications.ts";
import {
  validateEntityHookTargets,
  validateExtensionSelectors,
  validateExtensionUsageTargets,
  validateLifecycleHookTargets,
  validateLiveEntities,
  validateProjectionApplyKeys,
  validateRelationTargetsExist,
  validateRequiredFeatures,
} from "./registry-validate-references.ts";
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
    populateJobs(state, feature);
    populateNotifications(state, feature);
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
