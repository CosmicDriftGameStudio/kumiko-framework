import { errorCodeOf, propertyOf } from "@cosmicdrift/kumiko-types/type-guards";
import type { EntityId, TenantId } from "../engine/types/identifiers.ts";
import { importOptionalPeer } from "../utils/import-optional-peer.ts";
import { createInMemorySearchAdapter } from "./in-memory-adapter.ts";
import {
  type MeilisearchAdapterOptions,
  resolveMeilisearchIndexPrefix,
} from "./meilisearch-adapter-internals.ts";
import {
  buildPieceDocuments,
  entityPiecesFilter,
  filterTypeClause,
  stalePiecesFilter,
} from "./meilisearch-chunking.ts";
import { MEILISEARCH_PEER } from "./meilisearch-peer.ts";
import { awaitSucceededTask, createTenantIndexConfig } from "./meilisearch-tenant-config.ts";
import type { SearchAdapter, SearchDocument, SearchResult } from "./types.ts";

export { MEILI_INDEX_PREFIX_ENV } from "./meilisearch-adapter-internals.ts";

// meilisearch is an optional peer; a static import would fail with the runtime's bare
// "Cannot find package" error instead of naming the peer and how to install it.
const { ErrorStatusCode, Meilisearch } = await importOptionalPeer(
  MEILISEARCH_PEER,
  () => import("meilisearch"),
);

// A tenant whose index was never created (no default config, nothing ever
// indexed) has nothing to delete: the remove's end state already holds.
// Without this, a delete event or a DSGVO subject purge for such a tenant
// would fail forever.
const REMOVE_TOLERATED_ERROR_CODES: readonly string[] = [ErrorStatusCode.INDEX_NOT_FOUND];

const INDEX_LIST_PAGE_SIZE = 1000;

// Filters per deleteDocuments call: one task per call, and the filter string stays short.
const DELETE_FILTER_BATCH = 100;

// Meili reports ENOENT as "No such file or directory (os error 2)" when an index's files vanish
// under a running task.
const MISSING_INDEX_FILES = "os error 2";

/** A drop that finds its index already deleted by a concurrent drop (index_not_found, or the
 *  vanished index files) has reached its end state. Reads a task error or an API error's cause. */
export function isGoneIndexError(error: unknown): boolean {
  const message = propertyOf(error, "message");
  return (
    errorCodeOf(error) === ErrorStatusCode.INDEX_NOT_FOUND ||
    (typeof message === "string" && message.includes(MISSING_INDEX_FILES))
  );
}

/** The part of the Meilisearch client an index listing needs. */
export type IndexListingClient = {
  getIndexes(query: {
    limit: number;
    offset: number;
  }): Promise<{ results: readonly { uid: string }[]; total: number }>;
  tasks: {
    getTasks(query: {
      types: "indexDeletion"[];
      statuses: ("enqueued" | "processing")[];
      limit: number;
    }): Promise<{ results: readonly { uid: number }[] }>;
    waitForTasks(taskUids: number[]): Promise<unknown>;
  };
};

/** Every index uid on the instance, paged. Several apps or test runs can share one Meilisearch:
 *  a listing that meets another client's index deletion fails as a whole (500 "os error 2"),
 *  so it waits for the deletions in flight and reads once more. A deletion enqueued between
 *  that wait and the second read still fails the call. */
export async function listIndexUids(client: IndexListingClient): Promise<readonly string[]> {
  try {
    return await readIndexUids(client);
  } catch (err) {
    if (!isGoneIndexError(propertyOf(err, "cause"))) throw err;
  }
  const pending = await client.tasks.getTasks({
    types: ["indexDeletion"],
    statuses: ["enqueued", "processing"],
    limit: INDEX_LIST_PAGE_SIZE,
  });
  await client.tasks.waitForTasks(pending.results.map((task) => task.uid));
  return readIndexUids(client);
}

async function readIndexUids(client: IndexListingClient): Promise<string[]> {
  const uids: string[] = [];
  for (let offset = 0; ; offset += INDEX_LIST_PAGE_SIZE) {
    const page = await client.getIndexes({ limit: INDEX_LIST_PAGE_SIZE, offset });
    uids.push(...page.results.map((index) => index.uid));
    if (page.results.length === 0 || offset + page.results.length >= page.total) return uids;
  }
}

// Enqueued together so Meili batches the deletions: every deletion in flight fails other
// clients' index listings, and one batch keeps that window short.
async function dropIndexesIfPresent(
  client: InstanceType<typeof Meilisearch>,
  uids: readonly string[],
): Promise<void> {
  const enqueued = await Promise.all(uids.map((uid) => client.deleteIndex(uid)));
  const tasks = await client.tasks.waitForTasks(enqueued);
  // A concurrent drop that got there first leaves the index gone, which is the goal.
  const failed = tasks.find((task) => task.status !== "succeeded" && !isGoneIndexError(task.error));
  if (failed) {
    throw new Error(
      `Meilisearch task ${failed.uid} (${failed.type}) ended with status "${failed.status}": ${failed.error ? failed.error.code : "no error code"}`,
    );
  }
}

// Exported for unit tests (index-name / primary-key shape) without a live Meili.
// Meilisearch primary-key-ids: alphanumerics, `-`, `_`. UUIDs contain `-` —
// legal. Replace anything else just in case callers pass unexpected shapes.

export function createMeilisearchAdapter(options: MeilisearchAdapterOptions): SearchAdapter {
  const client = new Meilisearch({ host: options.url, apiKey: options.apiKey });
  const prefix = resolveMeilisearchIndexPrefix(options.indexPrefix);
  const config = createTenantIndexConfig(client, prefix);

  // Exact inverse of meilisearchTenantIndex. A bare startsWith(prefix) would also
  // match a longer sibling prefix (`kumiko_` vs `kumiko_staging_`) sharing the
  // instance; tenant ids never contain `_`, which excludes that sibling.
  function isOwnTenantIndex(uid: string): boolean {
    return uid.startsWith(prefix) && /^t[0-9A-Za-z-]+$/.test(uid.slice(prefix.length));
  }

  async function deleteByFilters(tenantId: TenantId, filters: readonly string[]): Promise<void> {
    const index = config.tenantIndex(tenantId);
    await config.writeForgettingConfigOnFailure(tenantId, async () => {
      for (let offset = 0; offset < filters.length; offset += DELETE_FILTER_BATCH) {
        const filter = filters.slice(offset, offset + DELETE_FILTER_BATCH).join(" OR ");
        await awaitSucceededTask(index.deleteDocuments({ filter }), REMOVE_TOLERATED_ERROR_CODES);
      }
    });
  }

  // All pieces first, then the leftovers of an earlier, longer version: a failure in between
  // leaves a document that is too long, never a hole.
  async function writeDocuments(
    tenantId: TenantId,
    docs: readonly SearchDocument[],
  ): Promise<void> {
    const index = config.tenantIndex(tenantId);
    const pieces = docs.flatMap(buildPieceDocuments);
    await config.writeForgettingConfigOnFailure(tenantId, async () => {
      await awaitSucceededTask(index.addDocuments(pieces, { primaryKey: "_id" }));
    });
    await deleteByFilters(
      tenantId,
      docs.map((doc) =>
        stalePiecesFilter(doc.entityType, doc.entityId, buildPieceDocuments(doc).length),
      ),
    );
  }

  return {
    setDefaultConfig: config.setDefaultConfig,
    configure: config.configure,

    async index(tenantId, doc) {
      await config.ensureConfigured(tenantId);
      await writeDocuments(tenantId, [doc]);
    },

    async indexBatch(tenantId, docs) {
      // skip: empty batch — avoid an unnecessary Meilisearch round-trip
      if (docs.length === 0) return;
      await config.ensureConfigured(tenantId);
      await writeDocuments(tenantId, docs);
    },

    async dropAllIndexes() {
      // An empty prefix matches every index, which would wipe the whole Meili instance.
      if (prefix === "") {
        throw new Error("refusing to drop Meilisearch indexes with an empty prefix");
      }
      // Cleared even when the listing or a delete throws midway: otherwise ensureConfigured
      // treats the already-dropped tenants as configured and the next index() recreates an
      // unconfigured index ("not filterable" on filtered search).
      try {
        const uids = (await listIndexUids(client)).filter(isOwnTenantIndex);
        await dropIndexesIfPresent(client, uids);
        return uids.length;
      } finally {
        config.forgetAll();
      }
    },

    async removeBatch(tenantId, items) {
      // skip: empty batch — avoid an unnecessary Meilisearch round-trip
      if (items.length === 0) return;
      // skip: the tenant has no index, so nothing is left to remove
      if (!(await config.ensureConfiguredIfIndexExists(tenantId))) return;
      await deleteByFilters(
        tenantId,
        items.map((item) => entityPiecesFilter(item.entityType, item.entityId)),
      );
    },

    async search(tenantId, query, options) {
      await config.ensureConfigured(tenantId);
      const filterType = options?.filterType;
      const results = await config.tenantIndex(tenantId).search(query, {
        limit: options?.limit ?? 50,
        sort: ["_weight:desc"],
        ...(filterType ? { filter: [filterTypeClause(filterType)] } : {}),
      });

      return results.hits.map(
        (hit: Record<string, unknown>): SearchResult => ({
          entityType: hit["_type"] as string, // @cast-boundary engine-bridge
          entityId: hit["_entityId"] as EntityId, // @cast-boundary engine-bridge
        }),
      );
    },

    async remove(tenantId, entityType, entityId) {
      // skip: the tenant has no index, so nothing is left to remove
      if (!(await config.ensureConfiguredIfIndexExists(tenantId))) return;
      await deleteByFilters(tenantId, [entityPiecesFilter(entityType, entityId)]);
    },
  };
}

export type SearchAdapterEnv = {
  readonly MEILI_URL?: string | undefined;
  readonly MEILI_MASTER_KEY?: string | undefined;
};

/** Meilisearch when MEILI_URL and MEILI_MASTER_KEY are both set, in-memory when neither is
 *  (dev, e2e). One without the other throws: a half-configured deploy would otherwise index
 *  into memory and lose the index on every restart. */
export function createSearchAdapterFromEnv(
  env: SearchAdapterEnv,
  options: { readonly indexPrefix?: string } = {},
): SearchAdapter {
  const url = env.MEILI_URL?.trim() || undefined;
  const apiKey = env.MEILI_MASTER_KEY?.trim() || undefined;
  if (url && apiKey) {
    return createMeilisearchAdapter({
      url,
      apiKey,
      ...(options.indexPrefix !== undefined && { indexPrefix: options.indexPrefix }),
    });
  }
  if (!url && !apiKey) return createInMemorySearchAdapter();
  const missing = url ? "MEILI_MASTER_KEY" : "MEILI_URL";
  throw new Error(`Meilisearch needs MEILI_URL and MEILI_MASTER_KEY; ${missing} is not set.`);
}
