import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { generateId as uuid } from "@cosmicdrift/kumiko-framework/utils";
import { liveMeiliConnection, meiliAvailable } from "@cosmicdrift/kumiko-testing/helpers";
import { Meilisearch } from "meilisearch";
import { createMeilisearchAdapter, listIndexUids } from "../meilisearch-adapter.ts";
import { meilisearchTenantIndex } from "../meilisearch-adapter-internals.ts";

import type { SearchAdapter } from "../types.ts";

const { url: MEILI_URL, masterKey: MEILI_KEY } = liveMeiliConnection();

// skipIf when compose Meili is down — unit tests still cover index/doc id shaping.
// In a dedicated integration job (REQUIRE_MEILI=1) a down Meili is a hard
// failure, not a silent skip — the compose service is expected to be up there.
const MEILI_UP = await meiliAvailable();

// Use a fake tenantId to get a unique index name
const TENANT = uuid();

type Fields = Record<string, string>;

const doc = (entityType: string, entityId: number, weight: number, fields: Fields) => ({
  entityType,
  entityId,
  weight,
  fields,
});

const meiliClient = () => new Meilisearch({ host: MEILI_URL, apiKey: MEILI_KEY });

const meiliAdapter = (indexPrefix: string, defaultFields?: string[]): SearchAdapter => {
  const created = createMeilisearchAdapter({ url: MEILI_URL, apiKey: MEILI_KEY, indexPrefix });
  if (defaultFields) created.setDefaultConfig?.({ searchableFields: defaultFields });
  return created;
};

async function deletePrefixed(client: Meilisearch, prefix: string): Promise<void> {
  for (const uid of await listIndexUids(client)) {
    if (uid.startsWith(prefix)) {
      try {
        await client.index(uid).delete().waitTask();
      } catch {
        /* ok */
      }
    }
  }
}

const hit = (entityId: number, entityType: string) =>
  expect.objectContaining({ entityId, entityType });

let adapter: SearchAdapter;
let client: Meilisearch;
let indexPrefix: string;

describe.skipIf(!MEILI_UP)("meilisearch adapter (live)", () => {
  beforeAll(async () => {
    client = meiliClient();
    indexPrefix = `test_${uuid()}_`;
    adapter = meiliAdapter(indexPrefix);

    const searchable = ["email", "firstName", "lastName", "notes", "_roles"];
    await adapter.configure(TENANT, { searchableFields: searchable, rankingFields: searchable });

    const person = (firstName: string, lastName: string, email: string, notes: string) => ({
      email,
      firstName,
      lastName,
      notes,
    });
    // Seed data with different entity types and weights
    for (const seed of [
      doc("user", 1, 10, {
        ...person("Marc", "Weber", "marc.weber@company.de", "Senior developer"),
        _roles: "Admin, Developer",
      }),
      doc("user", 2, 10, person("Anna", "Schmidt", "anna.schmidt@company.de", "Project manager")),
      doc("user", 3, 10, person("Admin", "User", "admin@company.de", "System administrator")),
      doc("role", 1, 1, { firstName: "Admin" }),
      doc("role", 2, 1, { firstName: "Developer" }),
      doc("department", 1, 5, { firstName: "Engineering" }),
    ]) {
      await adapter.index(TENANT, seed);
    }
  });

  afterAll(async () => {
    await deletePrefixed(client, indexPrefix);
  });

  describe("basic search", () => {
    test("finds user by name", async () => {
      expect(await adapter.search(TENANT, "anna")).toContainEqual(hit(2, "user"));
    });

    test("returns empty for no match", async () => {
      expect(await adapter.search(TENANT, "zzzznonexistent99999")).toEqual([]);
    });
  });

  describe("partial matching", () => {
    test("finds by prefix", async () => {
      expect(await adapter.search(TENANT, "mar")).toContainEqual(hit(1, "user"));
    });
  });

  describe("typo tolerance", () => {
    test("finds despite typos", async () => {
      const results = await adapter.search(TENANT, "schmit");
      expect(results.map((r) => r.entityId)).toContain(2);
    });
  });

  describe("list search (filterType)", () => {
    test("only returns specified entity type", async () => {
      const results = await adapter.search(TENANT, "admin", { filterType: "user" });
      expect(results.every((r) => r.entityType === "user")).toBe(true);
      expect(results.length).toBeGreaterThan(0);
    });

    test("role filter returns only roles", async () => {
      const results = await adapter.search(TENANT, "admin", { filterType: "role" });
      expect(results.every((r) => r.entityType === "role")).toBe(true);
    });
  });

  describe("global search with searchWeight", () => {
    test("user (weight 10) ranks before role (weight 1) for same query", async () => {
      const results = await adapter.search(TENANT, "admin");
      const userIdx = results.findIndex((r) => r.entityType === "user");
      const roleIdx = results.findIndex((r) => r.entityType === "role");
      // User should appear before Role due to _weight:desc sort
      if (userIdx >= 0 && roleIdx >= 0) {
        expect(userIdx).toBeLessThan(roleIdx);
      }
    });
  });

  describe("relation data in search", () => {
    test("finds user by role name in _roles field", async () => {
      const results = await adapter.search(TENANT, "developer", { filterType: "user" });
      expect(results.map((r) => r.entityId)).toContain(1);
    });
  });

  describe("remove", () => {
    test("removed document not found", async () => {
      const found = async () => (await adapter.search(TENANT, "deleteme")).map((r) => r.entityId);
      await adapter.index(TENANT, doc("temp", 999, 1, { firstName: "DeleteMe" }));
      expect(await found()).toContain(999);

      await adapter.remove(TENANT, "temp", 999);
      expect(await found()).not.toContain(999);
    });

    test("remove and removeBatch tolerate a missing doc in an existing index and a never-created index", async () => {
      const neverCreatedTenant = uuid();
      const users = (...ids: number[]) => ids.map((entityId) => ({ entityType: "user", entityId }));

      await expect(adapter.remove(TENANT, "user", 424242)).resolves.toBeUndefined();
      await expect(adapter.removeBatch?.(TENANT, users(424242, 424243))).resolves.toBeUndefined();

      await expect(adapter.remove(neverCreatedTenant, "user", 1)).resolves.toBeUndefined();
      await expect(adapter.removeBatch?.(neverCreatedTenant, users(1))).resolves.toBeUndefined();
    });
  });

  describe("indexBatch / removeBatch", () => {
    const batchIds = [1000, 1001, 1002, 1003, 1004];
    const batchHits = () =>
      adapter.search(TENANT, "batchtoken", { limit: 20, filterType: "batch" });

    test("indexBatch indexes multiple docs in a single task", async () => {
      const docs = batchIds.map((id, i) =>
        doc("batch", id, 1, { firstName: `Bulk${i}`, notes: "batchtoken" }),
      );
      await adapter.indexBatch?.(TENANT, docs);

      const hits = await batchHits();
      expect(hits.length).toBe(5);
      expect(hits.map((h) => h.entityId).sort()).toEqual(batchIds);
    });

    test("removeBatch removes multiple docs in a single task", async () => {
      await adapter.removeBatch?.(
        TENANT,
        batchIds.map((id) => ({ entityType: "batch", entityId: id })),
      );
      expect((await batchHits()).length).toBe(0);
    });

    test("indexBatch no-ops on empty array — no Meilisearch task created", async () => {
      // An accidental addDocuments request (even with an empty body) would flip
      // isIndexing or queue a task; numberOfDocuments must stay unchanged too.
      const index = client.index(meilisearchTenantIndex(indexPrefix, TENANT));
      const before = await index.getStats();
      await expect(adapter.indexBatch?.(TENANT, [])).resolves.toBeUndefined();
      const after = await index.getStats();
      expect(after.numberOfDocuments).toBe(before.numberOfDocuments);
      expect(after.isIndexing).toBe(false);
    });
  });

  test("a search never returns more than maxTotalHits (1000), however high the limit is asked", async () => {
    const capTenant = uuid();
    await adapter.configure(capTenant, { searchableFields: ["firstName"] });
    await adapter.indexBatch?.(
      capTenant,
      Array.from({ length: 1001 }, (_, i) => doc("cap", i, 1, { firstName: "widget" })),
    );

    try {
      const results = await adapter.search(capTenant, "widget", { filterType: "cap", limit: 1001 });
      expect(results).toHaveLength(1000);
    } finally {
      await client.index(meilisearchTenantIndex(indexPrefix, capTenant)).delete().waitTask();
    }
  });
});

// Lazy tenant-index configuration off setDefaultConfig, with no
// explicit per-tenant configure() call from the app.
describe.skipIf(!MEILI_UP)("meilisearch adapter — lazy default config", () => {
  let lazyClient: Meilisearch;
  let lazyPrefix: string;

  beforeAll(() => {
    lazyClient = meiliClient();
    lazyPrefix = `test_lazy_${uuid()}_`;
  });

  afterAll(async () => {
    await deletePrefixed(lazyClient, lazyPrefix);
  });

  const lazy = (defaultFields?: string[]) => meiliAdapter(lazyPrefix, defaultFields);
  const indexOf = (tenant: string) => lazyClient.index(meilisearchTenantIndex(lazyPrefix, tenant));
  const user = (fields: Fields) => doc("user", 1, 1, fields);

  test("first access via index() configures the tenant index off the default config", async () => {
    const tenant = uuid();
    const lazyAdapter = lazy(["firstName"]);

    await lazyAdapter.index(tenant, user({ firstName: "Lazy" }));

    // Mutation-check target: without ensureConfigured() in index(), Meili
    // auto-creates the index on addDocuments but never sets filterable/
    // searchable attributes — assert those directly instead of relying on
    // adapter.search(), which would itself lazily configure the index and
    // mask the mutation.
    const index = indexOf(tenant);
    expect(await index.getFilterableAttributes()).toEqual(
      expect.arrayContaining(["_type", "_weight"]),
    );
    expect(await index.getSearchableAttributes()).toEqual(["firstName"]);

    const results = await lazyAdapter.search(tenant, "lazy", { filterType: "user" });
    expect(results).toContainEqual(hit(1, "user"));
  });

  test("a new tenant's default config is one settings task, so its first write waits for three tasks instead of six", async () => {
    const tenant = uuid();

    await lazy(["firstName"]).indexBatch?.(tenant, [user({ firstName: "Single" })]);

    const indexUid = meilisearchTenantIndex(lazyPrefix, tenant);
    const settingsTasks = await lazyClient.tasks.getTasks({
      indexUids: [indexUid],
      types: ["settingsUpdate"],
    });
    expect(settingsTasks.results.length).toBe(1);
    const settings = await lazyClient.index(indexUid).getSettings();
    expect(settings.searchableAttributes).toEqual(["firstName"]);
    expect(settings.filterableAttributes).toEqual(
      expect.arrayContaining(["_type", "_weight", "_entityId", "_chunk"]),
    );
    expect(settings.sortableAttributes).toEqual(["_weight"]);
    expect(settings.distinctAttribute).toBe("_entityId");
  });

  test("first access via search() with filterType on a never-written tenant returns empty, not an error", async () => {
    const results = await lazy(["firstName"]).search(uuid(), "anything", { filterType: "user" });
    expect(results).toEqual([]);
  });

  test("remove/removeBatch on a never-indexed tenant do not create an index", async () => {
    const tenant = uuid();
    const lazyAdapter = lazy(["firstName"]);

    await lazyAdapter.remove(tenant, "user", 1);
    await lazyAdapter.removeBatch?.(tenant, [{ entityType: "user", entityId: 2 }]);

    await expect(
      lazyClient.getIndex(meilisearchTenantIndex(lazyPrefix, tenant)),
    ).rejects.toMatchObject({ cause: { code: "index_not_found" } });
  });

  test("explicit configure() wins over a later setDefaultConfig() — never overwritten", async () => {
    const tenant = uuid();
    const lazyAdapter = lazy();

    await lazyAdapter.configure(tenant, { searchableFields: ["a"] });
    lazyAdapter.setDefaultConfig?.({ searchableFields: ["b"] });
    await lazyAdapter.index(tenant, user({ a: "value" }));

    expect(await indexOf(tenant).getSearchableAttributes()).toEqual(["a"]);
  });

  // The second adapter instance = fresh process memory after a pod restart or deploy.
  test.each<[string, string[], string[], Fields]>([
    [
      "an explicit configure() survives an adapter restart: the lazy default does not overwrite stored settings",
      ["a"],
      ["b"],
      { a: "value" },
    ],
    [
      "an explicit configure() narrowed to a subset of a later default is not widened again",
      ["a"],
      ["a", "b"],
      { a: "value", b: "other" },
    ],
    [
      "an index with an attribute outside the current default is left alone",
      ["a", "x"],
      ["a", "b"],
      { a: "value" },
    ],
  ])("%s", async (_name, stored, laterDefault, fields) => {
    const tenant = uuid();
    await lazy().configure(tenant, { searchableFields: stored });

    await lazy(laterDefault).index(tenant, user(fields));

    expect(await indexOf(tenant).getSearchableAttributes()).toEqual(stored);
  });

  test("an index holding an older default gains the fields a later default added", async () => {
    const tenant = uuid();
    await lazy(["a"]).index(tenant, user({ a: "value" }));

    await lazy(["a", "b"]).index(tenant, user({ a: "value", b: "other" }));

    expect(await indexOf(tenant).getSearchableAttributes()).toEqual(["a", "b"]);
  });

  test("a kept index without the delete attributes gains them, so remove still works", async () => {
    const tenant = uuid();
    // Stored by an older deploy: a field that has since lost find: "fuzzy" keeps the searchable
    // list foreign, and the filterable list predates _entityId and _chunk.
    const uid = meilisearchTenantIndex(lazyPrefix, tenant);
    await lazyClient.createIndex(uid, { primaryKey: "_id" }).waitTask();
    const stored = lazyClient.index(uid);
    await stored.updateSearchableAttributes(["a", "dropped"]).waitTask();
    await stored.updateFilterableAttributes(["_type", "_weight", "custom"]).waitTask();
    await stored.updateSortableAttributes(["_weight"]).waitTask();

    const afterDeploy = lazy(["a"]);
    await afterDeploy.index(tenant, user({ a: "keepme" }));
    await afterDeploy.remove(tenant, "user", 1);

    expect(await afterDeploy.search(tenant, "keepme", { filterType: "user" })).toEqual([]);
    expect(await stored.getSearchableAttributes()).toEqual(["a", "dropped"]);
    expect(await stored.getFilterableAttributes()).toEqual(
      expect.arrayContaining(["_type", "_weight", "custom", "_entityId", "_chunk"]),
    );
  });
});

describe.skipIf(!MEILI_UP)("meilisearch adapter — dropAllIndexes", () => {
  const dropClient = meiliClient();
  const createdPrefixes: string[] = [];

  function adapterWithFreshPrefix(): { adapter: SearchAdapter; prefix: string } {
    const prefix = `test_drop_${uuid()}_`;
    createdPrefixes.push(prefix);
    return { adapter: meiliAdapter(prefix, ["firstName"]), prefix };
  }

  async function indexUids(prefix: string): Promise<string[]> {
    return (await listIndexUids(dropClient)).filter((uid) => uid.startsWith(prefix));
  }

  afterAll(async () => {
    const leftovers = (await listIndexUids(dropClient)).filter((uid) =>
      createdPrefixes.some((prefix) => uid.startsWith(prefix)),
    );
    await dropClient.tasks.waitForTasks(
      await Promise.all(leftovers.map((uid) => dropClient.deleteIndex(uid))),
    );
  });

  const dropme = doc("user", 1, 1, { firstName: "Dropme" });

  test("drops only this adapter's prefix and returns the count", async () => {
    const { adapter: dropAdapter, prefix } = adapterWithFreshPrefix();
    const { adapter: foreignAdapter, prefix: foreignPrefix } = adapterWithFreshPrefix();
    await dropAdapter.index(uuid(), dropme);
    await dropAdapter.index(uuid(), dropme);
    await foreignAdapter.index(uuid(), dropme);

    expect(await dropAdapter.dropAllIndexes?.()).toBe(2);

    expect(await indexUids(prefix)).toEqual([]);
    expect(await indexUids(foreignPrefix)).toHaveLength(1);
  });

  test("keeps indexes of a longer sibling prefix and non-tenant indexes", async () => {
    const base = `test_nest_${uuid()}_`;
    createdPrefixes.push(base, `${base}x_`);
    const shortAdapter = meiliAdapter(base, ["firstName"]);
    await shortAdapter.index(uuid(), dropme);
    await meiliAdapter(`${base}x_`, ["firstName"]).index(uuid(), dropme);
    await dropClient.createIndex(`${base}notes`).waitTask();

    expect(await shortAdapter.dropAllIndexes?.()).toBe(1);

    const remaining = await indexUids(base);
    expect(remaining).toHaveLength(2);
    expect(remaining.some((uid) => uid.startsWith(`${base}x_t`))).toBe(true);
    expect(remaining).toContain(`${base}notes`);
  });

  test("index and filtered search work again after a drop (configured state is reset)", async () => {
    const { adapter: dropAdapter } = adapterWithFreshPrefix();
    const tenant = uuid();
    await dropAdapter.index(tenant, dropme);
    await dropAdapter.dropAllIndexes?.();

    await dropAdapter.index(tenant, dropme);
    const results = await dropAdapter.search(tenant, "dropme", { filterType: "user" });
    expect(results.map((r) => r.entityId)).toEqual([1]);
  });

  test("refuses an empty prefix", async () => {
    await expect(meiliAdapter("").dropAllIndexes?.()).rejects.toThrow("empty prefix");
  });
});
