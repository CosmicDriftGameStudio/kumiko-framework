import { errorCodeOf } from "@cosmicdrift/kumiko-types/type-guards";
import type {
  EnqueuedTaskPromise,
  FilterableAttributes,
  Meilisearch,
  Settings,
  Task,
} from "meilisearch";
import type { TenantId } from "../engine/types/identifiers.ts";
import { importOptionalPeer } from "../utils/import-optional-peer.ts";
import { meilisearchTenantIndex } from "./meilisearch-adapter-internals.ts";
import { MEILISEARCH_PEER } from "./meilisearch-peer.ts";
import type { SearchAdapterConfig } from "./types.ts";

const { ErrorStatusCode } = await importOptionalPeer(MEILISEARCH_PEER, () => import("meilisearch"));

// meilisearch's waitTask() RESOLVES (never rejects) once the server task
// reaches a terminal state, even "failed" — a rejected doc (e.g. an id over
// Meili's 511-byte limit) otherwise fails silently and the caller thinks
// the write succeeded. Route every waitTask() through here so a non-
// "succeeded" status always throws, except for the error codes a caller
// declares as an already-reached end state.
export async function awaitSucceededTask(
  enqueued: EnqueuedTaskPromise,
  toleratedErrorCodes: readonly string[] = [],
): Promise<Task> {
  const task = await enqueued.waitTask();
  const tolerated = task.error ? toleratedErrorCodes.includes(task.error.code) : false;
  if (task.status !== "succeeded" && !tolerated) {
    // Only the code: Meili's message can embed the whole rejected document (missing_document_id),
    // and this error ends up in the consumer's lastError and the logs. The task uid leads to it.
    const detail = task.error ? task.error.code : "no error code";
    throw new Error(
      `Meilisearch task ${task.uid} (${task.type}) ended with status "${task.status}": ${detail}`,
    );
  }
  return task;
}

// What an unconfigured Meilisearch index reports as searchableAttributes.
const MEILI_ALL_ATTRIBUTES = "*";

// _entityId and _chunk back the piece filters (stale-piece cleanup, remove); distinct on
// _entityId makes an entity with several matching pieces appear once in the results.
const DISTINCT_ATTRIBUTE = "_entityId";
const DEFAULT_FILTERABLE_ATTRIBUTES: readonly string[] = [
  "_type",
  "_weight",
  DISTINCT_ATTRIBUTE,
  "_chunk",
];
const DEFAULT_SORTABLE_ATTRIBUTES: readonly string[] = ["_weight"];

// Meilisearch has no free-form index metadata, so an explicit configure() leaves this foreign
// filterable attribute behind; a later lazy default then sees a foreign attribute and keeps it.
const EXPLICIT_CONFIG_MARKER = "_explicitConfig";

function defaultSearchableAttributes(config: SearchAdapterConfig): readonly string[] {
  return config.rankingFields ?? config.searchableFields;
}

// Meilisearch may return granular filterable objects; those are never part of our default.
function isSubsetOf(stored: readonly unknown[], wanted: readonly string[]): boolean {
  return stored.every((attribute) => typeof attribute === "string" && wanted.includes(attribute));
}

// A stored list that lies inside the current default and misses attributes is an
// older default that gained fields since; anything with a foreign attribute (including the
// explicit-config marker) is an explicit configure() and stays untouched.
function isOutdatedDefault(
  stored: {
    searchable: readonly unknown[];
    filterable: readonly unknown[];
    sortable: readonly unknown[];
  },
  wanted: {
    searchable: readonly string[];
    filterable: readonly string[];
    sortable: readonly string[];
  },
  distinctMissing: boolean,
): boolean {
  const pairs = [
    [stored.searchable, wanted.searchable],
    [stored.filterable, wanted.filterable],
    [stored.sortable, wanted.sortable],
  ] as const;
  return (
    pairs.every(([have, want]) => isSubsetOf(have, want)) &&
    (distinctMissing ||
      pairs.some(([have, want]) => want.some((attribute) => !have.includes(attribute))))
  );
}

type ConfigAction =
  | { readonly kind: "apply-default" }
  | { readonly kind: "keep" }
  | { readonly kind: "add-filterable"; readonly filterable: NonNullable<FilterableAttributes> };

function isIndexNotFound(err: unknown): boolean {
  const cause = typeof err === "object" && err !== null && "cause" in err ? err.cause : null;
  return errorCodeOf(cause) === ErrorStatusCode.INDEX_NOT_FOUND;
}

function configActionForSettings(settings: Settings, config: SearchAdapterConfig): ConfigAction {
  const searchable = settings.searchableAttributes ?? [MEILI_ALL_ATTRIBUTES];
  const filterable = settings.filterableAttributes ?? [];
  const hasFactorySettings =
    searchable.length === 1 &&
    searchable[0] === MEILI_ALL_ATTRIBUTES &&
    !filterable.includes("_type");
  const needsDefault =
    hasFactorySettings ||
    isOutdatedDefault(
      { searchable, filterable, sortable: settings.sortableAttributes ?? [] },
      {
        searchable: defaultSearchableAttributes(config),
        filterable: DEFAULT_FILTERABLE_ATTRIBUTES,
        sortable: DEFAULT_SORTABLE_ATTRIBUTES,
      },
      settings.distinctAttribute !== DISTINCT_ATTRIBUTE,
    );
  if (needsDefault) return { kind: "apply-default" };
  const missing = DEFAULT_FILTERABLE_ATTRIBUTES.filter(
    (attribute) => !filterable.includes(attribute),
  );
  return missing.length === 0
    ? { kind: "keep" }
    : { kind: "add-filterable", filterable: [...filterable, ...missing] };
}

/** Which tenant indexes this process has configured, and how an unconfigured one gets the default. */
export function createTenantIndexConfig(client: Meilisearch, prefix: string) {
  // Set via setDefaultConfig once the registry is known (server.ts boot).
  // undefined until then — tenants stay unconfigured, matching prior behavior.
  let defaultConfig: SearchAdapterConfig | undefined;
  // Per-tenant configure state. An explicit `configure(tenantId, ...)` call
  // always wins and is never overwritten by the lazy default — its promise
  // sits in the map exactly like a lazily-triggered one.
  const configuredTenants = new Map<TenantId, Promise<void>>();

  const tenantIndex = (tenantId: TenantId) =>
    client.index(meilisearchTenantIndex(prefix, tenantId));

  async function applyConfig(
    tenantId: TenantId,
    config: SearchAdapterConfig,
    explicit: boolean,
  ): Promise<void> {
    // One settings task instead of one per attribute: the search consumer waits for every task
    // of a new tenant in turn, so each extra task adds a full Meilisearch round to its batch.
    await awaitSucceededTask(
      tenantIndex(tenantId).updateSettings({
        searchableAttributes: [...defaultSearchableAttributes(config)],
        filterableAttributes: explicit
          ? [...DEFAULT_FILTERABLE_ATTRIBUTES, EXPLICIT_CONFIG_MARKER]
          : [...DEFAULT_FILTERABLE_ATTRIBUTES],
        sortableAttributes: [...DEFAULT_SORTABLE_ATTRIBUTES],
        distinctAttribute: DISTINCT_ATTRIBUTE,
      }),
    );
  }

  // Filter deletes need the filterable attributes, but a tenant whose index was never created has
  // nothing to delete and must not get an empty index out of a delete.
  async function ensureConfiguredIfIndexExists(tenantId: TenantId): Promise<boolean> {
    if (!configuredTenants.has(tenantId)) {
      try {
        await client.getIndex(meilisearchTenantIndex(prefix, tenantId));
      } catch (err) {
        if (isIndexNotFound(err)) return false;
        throw err;
      }
    }
    await ensureConfigured(tenantId);
    return true;
  }

  // Lazily configures a tenant's index off the default config on its first
  // access, so callers that never call `configure` still get a filterable/
  // sortable index instead of failing with "not filterable"/"index not
  // found". A failed configure is never memoized — remove the map entry (iff
  // it's still the same in-flight promise) and rethrow, so a transient
  // Meili outage doesn't permanently poison the tenant for the process.
  // The configured-tenants map is process memory only: after a restart a stored explicit
  // configure() must not be overwritten by the registry default, so the default is applied only
  // to an index that is missing, carries Meilisearch's factory settings, or holds an older
  // default that is a strict subset of the current one (fields were added by a deploy); an
  // explicit configure() is told apart by EXPLICIT_CONFIG_MARKER.
  // A kept index still gets the default filterable attributes merged in: remove, purge and the
  // stale-piece delete filter on them, and an index without them rejects every delete.
  async function configActionFor(
    tenantId: TenantId,
    config: SearchAdapterConfig,
  ): Promise<ConfigAction> {
    try {
      return configActionForSettings(await tenantIndex(tenantId).getSettings(), config);
    } catch (err) {
      if (isIndexNotFound(err)) return { kind: "apply-default" };
      throw err;
    }
  }

  async function ensureConfigured(tenantId: TenantId): Promise<void> {
    // skip: no registry-derived default — callers configure tenants explicitly.
    if (!defaultConfig) return;
    const existing = configuredTenants.get(tenantId);
    if (existing !== undefined) {
      await existing;
      // skip: configured (or in flight) already for this tenant.
      return;
    }
    const config = defaultConfig;
    await trackConfigure(tenantId, async () => {
      const action = await configActionFor(tenantId, config);
      if (action.kind === "apply-default") await applyConfig(tenantId, config, false);
      if (action.kind === "add-filterable") {
        await awaitSucceededTask(
          tenantIndex(tenantId).updateFilterableAttributes(action.filterable),
        );
      }
    });
  }

  async function trackConfigure(tenantId: TenantId, run: () => Promise<void>): Promise<void> {
    const pending = run();
    configuredTenants.set(tenantId, pending);
    try {
      await pending;
    } catch (err) {
      if (configuredTenants.get(tenantId) === pending) {
        configuredTenants.delete(tenantId);
      }
      throw err;
    }
  }

  // A rejected write can mean another writer recreated or reconfigured the index since this
  // process configured it; forgetting the tenant makes the next write re-check its settings.
  async function writeForgettingConfigOnFailure(
    tenantId: TenantId,
    write: () => Promise<void>,
  ): Promise<void> {
    try {
      await write();
    } catch (err) {
      configuredTenants.delete(tenantId);
      throw err;
    }
  }

  return {
    tenantIndex,
    setDefaultConfig(config: SearchAdapterConfig): void {
      defaultConfig = config;
    },
    async configure(tenantId: TenantId, config: SearchAdapterConfig): Promise<void> {
      await trackConfigure(tenantId, () => applyConfig(tenantId, config, true));
    },
    ensureConfigured,
    ensureConfiguredIfIndexExists,
    writeForgettingConfigOnFailure,
    forgetAll(): void {
      configuredTenants.clear();
    },
  };
}
