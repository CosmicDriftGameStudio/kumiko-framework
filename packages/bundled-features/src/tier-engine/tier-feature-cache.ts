// In-memory cache with push invalidation:
//   Closure state per feature instance stores each tenant's tier name. The
//   effective feature set per tier is computed once in build(). `r.entityHook`
//   on tier-assignment postSave/postDelete keeps the cache current. The
//   extension-pickup path pre-loads the cache through build(deps) at boot via
//   runDevApp/runProdApp.
//
// SYSTEM_TENANT_ID convention:
//   A resolver callback invoked with SYSTEM_TENANT_ID returns the union of all
//   tier features for asynchronous event dispatch and operator tooling.
//   See the DispatcherOptions.effectiveFeatures documentation.

import { fetchOne, selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  type FeatureDefinition,
  parseTenantId,
  SYSTEM_TENANT_ID,
  type TenantId,
  type TierResolverPlugin,
  type TrialGate,
} from "@cosmicdrift/kumiko-framework/engine";
import { systemScopedRunner } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import { createFallbackLogger } from "@cosmicdrift/kumiko-framework/logging";
import {
  CACHE_SYNC_TOPICS,
  type CacheSyncBus,
  isTierAssignmentSyncMessage,
  type TierAssignmentSyncMessage,
} from "@cosmicdrift/kumiko-framework/redis";
import { getTemporal } from "@cosmicdrift/kumiko-framework/time";
import { tenantTable } from "../tenant/index.ts";
import type { TierMap } from "./compose-app.ts";
import { tierAssignmentTable } from "./table.ts";
import { isTierAllowedForTenant, type TierTenantRestrictions } from "./tier-tenant-restrictions.ts";
import { isTrialActive, type TrialPolicy } from "./trial.ts";

const log = createFallbackLogger("tier-engine");

type AssignmentRow = { tenantId: string; tier: string };
type SystemDb = ReturnType<typeof systemScopedRunner>;
type TierCaps = Readonly<Record<string, unknown>>;

// The sets the resolver answers with. Always-on are all features that never call
// `r.toggleable()` (auth, user, tenant, ...); without them the dispatcher would answer 403 on the
// login handler. Only toggleable features are cut by tier.
function buildTierFeatureSets<TCaps extends TierCaps>(
  features: Iterable<FeatureDefinition>,
  tierMap: TierMap<TCaps>,
  defaultTier: string | undefined,
) {
  const alwaysOn = new Set(
    [...features].filter((f) => f.toggleableDefault === undefined).map((f) => f.name),
  );
  const withAlwaysOn = (tierFeatures: readonly string[]): ReadonlySet<string> =>
    new Set([...alwaysOn, ...tierFeatures]);
  const byTier = new Map(
    Object.entries(tierMap).map(([name, tier]) => [name, withAlwaysOn(tier.features)]),
  );
  return {
    // SYSTEM_TENANT_ID (operator tooling, async event dispatch) runs without tier restrictions.
    systemTenant: withAlwaysOn(Object.values(tierMap).flatMap((tier) => tier.features)),
    // Cache miss (brand new tenant, defaultTier hook not fired yet): least privileged. The trial
    // is not added here; the sync resolver cannot see time pass, the trialGate does that.
    fallback: (defaultTier === undefined ? undefined : byTier.get(defaultTier)) ?? alwaysOn,
    // Unknown tier name (tier names are not validated at boot): only the always-on features.
    forTier: (tier: string): ReadonlySet<string> => byTier.get(tier) ?? alwaysOn,
  };
}

async function loadAssignments(db: SystemDb): Promise<ReadonlyMap<TenantId, string>> {
  const rows = await selectMany<AssignmentRow>(db, tierAssignmentTable);
  return new Map(
    rows.flatMap((row): [TenantId, string][] => {
      const tenantId = parseTenantId(row.tenantId);
      return tenantId === null ? [] : [[tenantId, row.tier]];
    }),
  );
}

// Per-tenant tier name, kept current by hooks. Out-of-order guard: every mutation or reload start
// takes a ticket, and a database read is applied only while no newer ticket exists for the tenant.
function createAssignmentCache() {
  const cache = new Map<TenantId, string>();
  let ticketCounter = 0;
  const latestTicket = new Map<TenantId, number>();
  const takeTicket = (tenantId: TenantId): number => {
    const ticket = ++ticketCounter;
    latestTicket.set(tenantId, ticket);
    return ticket;
  };
  const isNewerThan = (tenantId: TenantId, ticket: number): boolean =>
    (latestTicket.get(tenantId) ?? 0) > ticket;

  return {
    get: (tenantId: TenantId): string | undefined => cache.get(tenantId),
    set: (tenantId: TenantId, tier: string): void => {
      takeTicket(tenantId);
      cache.set(tenantId, tier);
    },
    delete: (tenantId: TenantId): void => {
      takeTicket(tenantId);
      cache.delete(tenantId);
    },

    // One feature instance can serve several stacks in a process; rebuild state from this DB only.
    // The cache is shared per instance, so this is safe only for sequential stack lifecycles
    // (no request of an earlier stack still running): clear-then-refill would lock its tenants out.
    // A single-pass scan is fine for <100k tenants; beyond that: lazy load + LRU.
    preload: async (db: SystemDb): Promise<void> => {
      cache.clear();
      latestTicket.clear();
      const preloadTicket = ++ticketCounter;
      for (const [tenantId, tier] of await loadAssignments(db)) {
        // A tier write committed while the snapshot was read has the newer entry.
        if (!isNewerThan(tenantId, preloadTicket)) cache.set(tenantId, tier);
      }
    },

    // Read first, then set — never clear-then-refill: a cache miss falls back
    // to the default tier, which would lock paying tenants out meanwhile.
    reloadTenant: async (db: SystemDb, tenantId: TenantId): Promise<void> => {
      const ticket = takeTicket(tenantId);
      const row = await fetchOne<AssignmentRow>(db, tierAssignmentTable, { tenantId });
      // skip: a newer write or reload for this tenant started meanwhile and owns the entry
      if (latestTicket.get(tenantId) !== ticket) return;
      if (row) cache.set(tenantId, row.tier);
      else cache.delete(tenantId);
    },

    reloadAll: async (db: SystemDb): Promise<void> => {
      const snapshotTicket = ++ticketCounter;
      const loaded = await loadAssignments(db);
      // Recording the ticket makes a single reload that started before this snapshot discard its
      // older result.
      for (const tenantId of [...cache.keys()]) {
        if (loaded.has(tenantId) || isNewerThan(tenantId, snapshotTicket)) continue;
        cache.delete(tenantId);
        latestTicket.set(tenantId, snapshotTicket);
      }
      for (const [tenantId, tier] of loaded) {
        if (isNewerThan(tenantId, snapshotTicket)) continue;
        cache.set(tenantId, tier);
        latestTicket.set(tenantId, snapshotTicket);
      }
    },
  };
}

function subscribeToOtherPods(
  bus: CacheSyncBus,
  assignments: ReturnType<typeof createAssignmentCache>,
  db: SystemDb,
): void {
  bus.subscribe(CACHE_SYNC_TOPICS.tierAssignment, (message) => {
    // skip: malformed message from another process
    if (!isTierAssignmentSyncMessage(message)) return;
    assignments.reloadTenant(db, message.tenantId).catch((err: unknown) => {
      log.error("tier reload failed, keeping cached set", { tenantId: message.tenantId, err });
    });
  });
  bus.onResync(() => {
    assignments.reloadAll(db).catch((err: unknown) => {
      log.error("tier resync failed, keeping cached sets", { err });
    });
  });
}

// The trial is derived from time since tenant.inserted_at (≈ signup; exists for every tenant,
// unlike the tier-assignment row), so the boot-cached sync resolver cannot answer it. The
// dispatcher consults this gate only on the disabled path.
function createTrialGate(
  db: SystemDb,
  trialFeatures: ReadonlySet<string>,
  durationHours: number,
): TrialGate {
  // inserted_at is immutable → read once per tenant. Memoizes the promise, not the value, so that
  // concurrent requests of a fresh tenant await the same read.
  const startedMemo = new Map<TenantId, Promise<number | undefined>>();
  const readStartedMs = (tenantId: TenantId): Promise<number | undefined> => {
    const read = fetchOne<{ insertedAt?: Temporal.Instant }>(db, tenantTable, {
      id: tenantId,
    }).then((row) => row?.insertedAt?.epochMilliseconds);
    // A transient DB error must not poison every future call with the same cached rejection.
    read.catch(() => startedMemo.delete(tenantId));
    return read;
  };
  return async (tenantId, featureName) => {
    if (!trialFeatures.has(featureName)) return false;
    const startedMs = await startedMemo.getOrInsertComputed(tenantId, readStartedMs);
    // Tenant row not projected yet (replay race) → re-read on the next request.
    if (startedMs === undefined) {
      startedMemo.delete(tenantId);
      return false;
    }
    return isTrialActive(startedMs, getTemporal().Now.instant().epochMilliseconds, durationHours);
  };
}

export function createTierFeatureCache<TCaps extends TierCaps>(opts: {
  readonly tierMap: TierMap<TCaps>;
  readonly defaultTier: string | undefined;
  readonly trial: TrialPolicy | undefined;
  readonly restrictions?: TierTenantRestrictions | undefined;
}): {
  readonly applyAssignment: (tenantId: TenantId, tier: string) => void;
  readonly removeAssignment: (tenantId: TenantId) => void;
  readonly plugin: TierResolverPlugin;
} {
  const { tierMap, defaultTier, trial, restrictions } = opts;
  if (trial && !tierMap[trial.tier]) {
    throw new Error(
      `tier-engine: trial.tier "${trial.tier}" is not a key in tierMap — trial would unlock no features`,
    );
  }
  const trialFeatures: ReadonlySet<string> = new Set(trial && tierMap[trial.tier]?.features);

  const assignments = createAssignmentCache();
  // Bus handed to build(); hooks fire outside build and publish through it.
  let bus: CacheSyncBus | undefined;
  const publishAssignmentChange = (tenantId: TenantId): void => {
    const message: TierAssignmentSyncMessage = { tenantId };
    // The writer already updated its own cache; only other pods need to re-read.
    bus?.publish(CACHE_SYNC_TOPICS.tierAssignment, message, { remoteOnly: true });
  };

  const warnedDisallowed = new Set<string>();
  const reportReservedTier = (tenantId: TenantId, tier: string): void => {
    // skip: already reported for this tenant and tier
    if (warnedDisallowed.has(`${tenantId}:${tier}`)) return;
    warnedDisallowed.add(`${tenantId}:${tier}`);
    log.error("tier is reserved for other tenants, using the default tier's features", {
      tenantId,
      tier,
    });
  };

  // runDevApp/runProdApp pick this up after stack setup, call build(deps) and wire
  // effectiveFeatures.
  const plugin: TierResolverPlugin = {
    build: async (deps) => {
      // Preloads and bus-driven reloads run outside any request scope and read every
      // tenant's rows; the enforcing pool would return zero rows and lock paying tenants out.
      const systemDb = systemScopedRunner(
        deps.db,
        "tier cache preloads and reloads assignments and tenant creation times of all tenants",
      );
      const sets = buildTierFeatureSets(deps.registry.features.values(), tierMap, defaultTier);
      await assignments.preload(systemDb);
      bus = deps.cacheSync;
      if (bus) subscribeToOtherPods(bus, assignments, systemDb);

      // Synchronous resolver-callback for dispatcher hot-path.
      const resolver = (tenantId: TenantId): ReadonlySet<string> => {
        if (tenantId === SYSTEM_TENANT_ID) return sets.systemTenant;
        const tier = assignments.get(tenantId);
        if (tier === undefined) return sets.fallback;
        // A row stored before the binding existed must not keep a reserved tier.
        if (!isTierAllowedForTenant(restrictions, tenantId, tier)) {
          reportReservedTier(tenantId, tier);
          return sets.fallback;
        }
        return sets.forTier(tier);
      };

      if (trial === undefined) return resolver;
      const trialGate = createTrialGate(systemDb, trialFeatures, trial.durationHours);
      return Object.assign(resolver, { trialGate });
    },
  };

  return {
    // Visible at once on the writing pod; other pods learn via the bus and re-read the row.
    applyAssignment: (tenantId, tier) => {
      assignments.set(tenantId, tier);
      publishAssignmentChange(tenantId);
    },
    removeAssignment: (tenantId) => {
      assignments.delete(tenantId);
      publishAssignmentChange(tenantId);
    },
    plugin,
  };
}
