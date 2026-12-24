import { beforeAll, describe, expect, test } from "bun:test";
import { meiliAvailable } from "@cosmicdrift/kumiko-testing/helpers";
import type { EntityId, TenantId } from "../../engine/types/identifiers.ts";
import { generateId } from "../../utils/index.ts";
import { meilisearchDocId } from "../meilisearch-adapter-internals.ts";
import { CHUNK_MAX_CHARS } from "../meilisearch-chunking.ts";
import { hitIds, liveMeili } from "./search-stage.ts";

type Fields = Record<string, string>;

const doc = (entityType: string, entityId: EntityId, fields: Fields, weight = 1) => ({
  entityType,
  entityId,
  weight,
  fields,
});
const user = (fields: Fields) => doc("user", 1, fields);

describe.skipIf(!(await meiliAvailable()))("meilisearch adapter (live)", () => {
  const meili = liveMeili();

  /** The index of a new tenant as an older deploy left it. */
  async function storedIndex(searchable: string[], filterable: string[]) {
    const tenant = generateId();
    const index = meili.indexOf(tenant);
    await meili.client.createIndex(index.uid, { primaryKey: "_id" }).waitTask();
    await index.updateSearchableAttributes(searchable).waitTask();
    await index.updateFilterableAttributes(filterable).waitTask();
    await index.updateSortableAttributes(["_weight"]).waitTask();
    return { tenant, index };
  }

  describe("a tenant with people, roles and a department", () => {
    const tenant = generateId();
    const adapter = meili.adapter();
    const person = (firstName: string, lastName: string, email: string, notes: string) => ({
      email,
      firstName,
      lastName,
      notes,
    });
    const marc = person("Marc", "Weber", "marc.weber@company.de", "Senior developer");

    beforeAll(async () => {
      const searchable = ["email", "firstName", "lastName", "notes", "_roles"];
      await adapter.configure(tenant, { searchableFields: searchable, rankingFields: searchable });
      await adapter.indexBatch?.(tenant, [
        doc("user", 1, { ...marc, _roles: "Admin, Developer" }, 10),
        doc("user", 2, person("Anna", "Schmidt", "anna.schmidt@company.de", "Manager"), 10),
        doc("user", 3, person("Admin", "User", "admin@company.de", "Administrator"), 10),
        doc("role", 1, { firstName: "Admin" }),
        doc("role", 2, { firstName: "Developer" }),
        doc("department", 1, { firstName: "Engineering" }, 5),
      ]);
    });

    test.each([
      ["by name", "anna", 2],
      ["by the start of a word", "mar", 1],
      ["despite a typo", "schmit", 2],
      ["by the name of a role in _roles", "developer", 1],
    ])("finds a user %s", async (_how, term, entityId) => {
      expect(await adapter.search(tenant, term)).toContainEqual(
        expect.objectContaining({ entityType: "user", entityId }),
      );
    });

    test("returns empty for no match", async () => {
      expect(await adapter.search(tenant, "zzzznonexistent99999")).toEqual([]);
    });

    // Both match "admin"; the user weighs 10, the role 1.
    test.each([
      ["filterType user returns only users", "user", ["user"]],
      ["filterType role returns only roles", "role", ["role"]],
      ["without a filter the heavier users come first", undefined, ["user", "role"]],
    ])("%s", async (_name, filterType, expectedTypes) => {
      const results = await adapter.search(tenant, "admin", { filterType });

      expect([...new Set(results.map(({ entityType }) => entityType))]).toEqual(expectedTypes);
    });

    test("a removed document is not found", async () => {
      await adapter.index(tenant, doc("temp", 999, { firstName: "DeleteMe" }));
      expect(await hitIds(adapter, tenant, "deleteme")).toEqual([999]);

      await adapter.remove(tenant, "temp", 999);
      expect(await hitIds(adapter, tenant, "deleteme")).toEqual([]);
    });

    test("remove and removeBatch tolerate a missing document and an index that was never created", async () => {
      for (const target of [tenant, generateId()]) {
        await expect(adapter.remove(target, "user", 424242)).resolves.toBeUndefined();
        const missing = [424242, 424243].map((entityId) => ({ entityType: "user", entityId }));
        await expect(adapter.removeBatch?.(target, missing)).resolves.toBeUndefined();
      }
    });

    test("indexBatch adds and removeBatch removes several documents", async () => {
      const ids = [1000, 1001, 1002, 1003, 1004];
      const batchHits = () =>
        hitIds(adapter, tenant, "batchtoken", { limit: 20, filterType: "batch" });
      const docs = ids.map((id) =>
        doc("batch", id, { firstName: `Bulk${id}`, notes: "batchtoken" }),
      );

      await adapter.indexBatch?.(tenant, docs);
      expect((await batchHits()).toSorted()).toEqual(ids);

      await adapter.removeBatch?.(tenant, docs);
      expect(await batchHits()).toEqual([]);
    });

    test("indexBatch of nothing sends nothing to Meilisearch", async () => {
      const index = meili.indexOf(tenant);
      const { numberOfDocuments } = await index.getStats();

      await expect(adapter.indexBatch?.(tenant, [])).resolves.toBeUndefined();

      expect(await index.getStats()).toMatchObject({ numberOfDocuments, isIndexing: false });
    });

    test("indexBatch rejects when Meilisearch refuses one of its documents", async () => {
      // Meilisearch caps document ids at 511 bytes.
      const oversizedId = `${generateId()}${"a".repeat(520)}`;
      const docs = [generateId(), oversizedId].map((id) => doc("note", id, { notes: "poison" }));

      await expect(adapter.indexBatch?.(tenant, docs)).rejects.toThrow(/invalid_document_id/);
    });
  });

  test("a search never returns more than maxTotalHits (1000), however high the limit is asked", async () => {
    const tenant = generateId();
    const adapter = meili.adapter(["firstName"]);
    const docs = Array.from({ length: 1001 }, (_, id) => doc("cap", id, { firstName: "widget" }));
    await adapter.indexBatch?.(tenant, docs);

    const results = await adapter.search(tenant, "widget", { filterType: "cap", limit: 1001 });

    expect(results).toHaveLength(1000);
  });

  // No configure() call from the app: setDefaultConfig() applies on the first access.
  describe("lazy default configuration", () => {
    test("the first index() configures the tenant's index", async () => {
      const tenant = generateId();
      const adapter = meili.adapter(["firstName"]);

      await adapter.index(tenant, user({ firstName: "Lazy" }));

      // Read before the search below, which would configure the index itself and hide the defect.
      const { filterableAttributes, searchableAttributes } = await meili
        .indexOf(tenant)
        .getSettings();
      expect(filterableAttributes).toEqual(expect.arrayContaining(["_type", "_weight"]));
      expect(searchableAttributes).toEqual(["firstName"]);
      expect(await hitIds(adapter, tenant, "lazy", { filterType: "user" })).toEqual([1]);
    });

    test("a new tenant's default config is one settings task, so its first write waits for three tasks instead of six", async () => {
      const tenant = generateId();
      const index = meili.indexOf(tenant);

      await meili.adapter(["firstName"]).indexBatch?.(tenant, [user({ firstName: "Single" })]);

      const settingsTasks = await meili.client.tasks.getTasks({
        indexUids: [index.uid],
        types: ["settingsUpdate"],
      });
      expect(settingsTasks.results).toHaveLength(1);
      const { filterableAttributes, ...settings } = await index.getSettings();
      expect(settings).toMatchObject({
        searchableAttributes: ["firstName"],
        sortableAttributes: ["_weight"],
        distinctAttribute: "_entityId",
      });
      expect(filterableAttributes).toEqual(
        expect.arrayContaining(["_type", "_weight", "_entityId", "_chunk"]),
      );
    });

    test("a filtered search on a never-written tenant returns empty, not an error", async () => {
      const adapter = meili.adapter(["firstName"]);
      expect(await adapter.search(generateId(), "anything", { filterType: "user" })).toEqual([]);
    });

    test("remove and removeBatch on a never-indexed tenant do not create an index", async () => {
      const tenant = generateId();
      const adapter = meili.adapter(["firstName"]);

      await adapter.remove(tenant, "user", 1);
      await adapter.removeBatch?.(tenant, [{ entityType: "user", entityId: 2 }]);

      await expect(meili.client.getIndex(meili.indexOf(tenant).uid)).rejects.toMatchObject({
        cause: { code: "index_not_found" },
      });
    });

    test("explicit configure() wins over a later setDefaultConfig()", async () => {
      const tenant = generateId();
      const adapter = meili.adapter();

      await adapter.configure(tenant, { searchableFields: ["a"] });
      adapter.setDefaultConfig?.({ searchableFields: ["b"] });
      await adapter.index(tenant, user({ a: "value" }));

      expect(await meili.indexOf(tenant).getSearchableAttributes()).toEqual(["a"]);
    });

    test.each([
      ["does not overwrite a stored explicit configure()", ["a"], ["b"]],
      ["does not widen a stored subset of it", ["a"], ["a", "b"]],
      ["leaves an index with an attribute outside of it alone", ["a", "x"], ["a", "b"]],
    ])("after a restart the default %s", async (_name, stored, laterDefault) => {
      const tenant = generateId();
      await meili.adapter().configure(tenant, { searchableFields: stored });

      await meili.adapter(laterDefault).index(tenant, user({ a: "value", b: "other" }));

      expect(await meili.indexOf(tenant).getSearchableAttributes()).toEqual(stored);
    });

    test("an index holding an older default gains the fields a later default added", async () => {
      const tenant = generateId();
      await meili.adapter(["a"]).index(tenant, user({ a: "value" }));

      await meili.adapter(["a", "b"]).index(tenant, user({ a: "value", b: "other" }));

      expect(await meili.indexOf(tenant).getSearchableAttributes()).toEqual(["a", "b"]);
    });

    test("a kept index without the delete attributes gains them, so remove still works", async () => {
      // A field that has since lost find: "fuzzy" keeps the searchable list foreign, and the
      // filterable list predates _entityId and _chunk.
      const filterable = ["_type", "_weight", "custom"];
      const { tenant, index } = await storedIndex(["a", "dropped"], filterable);
      const adapter = meili.adapter(["a"]);
      const found = () => hitIds(adapter, tenant, "keepme", { filterType: "user" });

      await adapter.index(tenant, user({ a: "keepme" }));
      expect(await found()).toEqual([1]);
      await adapter.remove(tenant, "user", 1);

      expect(await found()).toEqual([]);
      expect(await index.getSearchableAttributes()).toEqual(["a", "dropped"]);
      expect(await index.getFilterableAttributes()).toEqual(
        expect.arrayContaining([...filterable, "_entityId", "_chunk"]),
      );
    });

    test("an index from before chunking gets distinct and the new filterables", async () => {
      const { tenant, index } = await storedIndex(["body"], ["_type", "_weight"]);

      await meili.adapter(["body"]).index(tenant, doc("note", generateId(), { body: "upgraded" }));

      const { distinctAttribute, filterableAttributes } = await index.getSettings();
      expect(distinctAttribute).toBe("_entityId");
      expect(filterableAttributes).toEqual(
        expect.arrayContaining(["_type", "_weight", "_entityId", "_chunk"]),
      );
    });
  });

  describe("long texts are stored in pieces", () => {
    const adapter = meili.adapter();
    const filler = (words: number) =>
      Array.from({ length: words }, (_, i) => `filler${i % 50}`).join(" ");
    // "straddleword" lies across the first piece boundary, "finalword" at the very end.
    const untilBoundary = filler(1_300).slice(0, CHUNK_MAX_CHARS - 4);
    const longBody = `${untilBoundary} straddleword ${filler(40_000)} finalword`;

    async function newTenant() {
      const tenant = generateId();
      await adapter.configure(tenant, { searchableFields: ["body", "title"] });
      return tenant;
    }
    const pieceCount = async (tenant: TenantId) =>
      (await meili.indexOf(tenant).getStats()).numberOfDocuments;

    test("a 300k character body is found once, and a shorter text removes the surplus pieces", async () => {
      const tenant = await newTenant();
      const id = generateId();
      expect(longBody.length).toBeGreaterThan(300_000);

      await adapter.index(tenant, doc("note", id, { title: "Meeting", body: longBody }));

      expect(await pieceCount(tenant)).toBeGreaterThan(30);
      // "filler7" is in every piece.
      for (const term of ["finalword", "straddleword", "filler7"]) {
        expect(await hitIds(adapter, tenant, term, { filterType: "note" })).toEqual([id]);
      }

      await adapter.index(tenant, doc("note", id, { title: "Meeting", body: "short body" }));

      expect(await pieceCount(tenant)).toBe(1);
      expect(await hitIds(adapter, tenant, "finalword")).toEqual([]);
      expect(await hitIds(adapter, tenant, "meeting")).toEqual([id]);
    });

    test("a document from before chunking is overwritten; remove deletes every piece", async () => {
      const tenant = await newTenant();
      const legacyId = generateId();
      const otherId = generateId();
      const legacy = {
        _id: meilisearchDocId("note", legacyId),
        _type: "note",
        _weight: 1,
        _entityId: legacyId,
        body: "legacyonlyword",
      };
      await meili.indexOf(tenant).addDocuments([legacy], { primaryKey: "_id" }).waitTask();
      expect(await hitIds(adapter, tenant, "legacyonlyword")).toEqual([legacyId]);

      await adapter.index(tenant, doc("note", legacyId, { body: `replaced ${filler(5_000)}` }));
      await adapter.index(tenant, doc("note", otherId, { body: "other" }));
      expect(await hitIds(adapter, tenant, "legacyonlyword")).toEqual([]);
      expect(await hitIds(adapter, tenant, "replaced")).toEqual([legacyId]);
      expect(await pieceCount(tenant)).toBeGreaterThan(2);

      await adapter.remove(tenant, "note", legacyId);
      expect(await pieceCount(tenant)).toBe(1);
      await adapter.remove(tenant, "note", otherId);
      expect(await pieceCount(tenant)).toBe(0);
    });

    test("removeBatch removes several entities with all their pieces", async () => {
      const tenant = await newTenant();
      const docs = [1, 2].map(() => doc("note", generateId(), { body: filler(5_000) }));
      await adapter.indexBatch?.(tenant, docs);
      expect(await pieceCount(tenant)).toBeGreaterThan(2);

      await adapter.removeBatch?.(tenant, docs);

      expect(await pieceCount(tenant)).toBe(0);
    });
  });

  describe("dropAllIndexes", () => {
    const dropme = user({ firstName: "Dropme" });
    /** An adapter with a prefix of its own below the suite's. */
    function ownPrefix(name: string) {
      const prefix = `${meili.prefix}${name}_`;
      return { prefix, adapter: meili.adapter(["firstName"], prefix) };
    }

    test("drops only this adapter's prefix and returns the count", async () => {
      const own = ownPrefix("own");
      const foreign = ownPrefix("foreign");
      await own.adapter.index(generateId(), dropme);
      await own.adapter.index(generateId(), dropme);
      await foreign.adapter.index(generateId(), dropme);

      expect(await own.adapter.dropAllIndexes?.()).toBe(2);

      expect(await meili.indexUids(own.prefix)).toEqual([]);
      expect(await meili.indexUids(foreign.prefix)).toHaveLength(1);
    });

    test("keeps indexes of a longer sibling prefix and non-tenant indexes", async () => {
      const short = ownPrefix("nest");
      const longer = ownPrefix("nest_x");
      const siblingTenant = generateId();
      await short.adapter.index(generateId(), dropme);
      await longer.adapter.index(siblingTenant, dropme);
      await meili.client.createIndex(`${short.prefix}notes`).waitTask();

      expect(await short.adapter.dropAllIndexes?.()).toBe(1);

      const kept = [`${short.prefix}notes`, `${longer.prefix}t${siblingTenant}`];
      expect((await meili.indexUids(short.prefix)).toSorted()).toEqual(kept);
    });

    test("index and filtered search work again after a drop", async () => {
      const { adapter } = ownPrefix("again");
      const tenant = generateId();
      await adapter.index(tenant, dropme);
      expect(await adapter.dropAllIndexes?.()).toBe(1);

      await adapter.index(tenant, dropme);

      expect(await hitIds(adapter, tenant, "dropme", { filterType: "user" })).toEqual([1]);
    });

    test("refuses an empty prefix", async () => {
      await expect(meili.adapter([], "").dropAllIndexes?.()).rejects.toThrow("empty prefix");
    });
  });
});
