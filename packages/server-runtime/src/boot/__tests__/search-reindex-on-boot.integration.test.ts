// Boot reindex: a changed search fingerprint (or a missing marker) reindexes once; two
// processes booting at the same time reindex once; an interrupted run is retried.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { resolveBaseDbAndSearchAdapter } from "@cosmicdrift/kumiko-framework/api";
import { configurePiiSubjectKms, InMemoryKmsAdapter } from "@cosmicdrift/kumiko-framework/crypto";
import { deleteMany } from "@cosmicdrift/kumiko-framework/db";
import {
  createEntity,
  createLongTextField,
  createRegistry,
  createTextField,
  defineEntityCreateHandler,
  defineFeature,
} from "@cosmicdrift/kumiko-framework/engine";
import { createEsOperationsTable, esOperationsTable } from "@cosmicdrift/kumiko-framework/es-ops";
import {
  createInMemorySearchAdapter,
  type SearchAdapter,
} from "@cosmicdrift/kumiko-framework/search";
import { createMeilisearchAdapter } from "@cosmicdrift/kumiko-framework/search/meilisearch";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import {
  liveMeiliConnection,
  meiliAvailable,
  resetPiiSubjectKmsForTests,
  setupTestStackForSuite,
} from "@cosmicdrift/kumiko-testing/helpers";
import {
  runSearchReindexOnBoot,
  SKIP_SEARCH_REINDEX_ENV,
  searchReindexFingerprint,
  startSearchReindexOnBoot,
} from "../search-reindex-on-boot";

const NOT_PERSONAL = { personal: false, reason: "test_fixture" } as const;
const titleField = createTextField({ ...NOT_PERSONAL, required: true, searchable: true });

function noteFeatureWith(noteSearchable: boolean) {
  const entity = createEntity({
    name: "note",
    table: "read_boot_reindex_notes",
    fields: {
      title: titleField,
      note: createTextField({ ...NOT_PERSONAL, searchable: noteSearchable }),
    },
  });
  return defineFeature("bootreindex", (r) => {
    r.entity(entity);
    r.writeHandler(defineEntityCreateHandler("note", entity, { access: { roles: ["Admin"] } }));
  });
}

function memoFeatureWith(bodyFind: "none" | "fuzzy") {
  const entity = createEntity({
    name: "memo",
    table: "read_find_change_memos",
    fields: {
      title: titleField,
      body: createLongTextField({ personal: "tenant", find: bodyFind }),
    },
  });
  return defineFeature("findchange", (r) => {
    r.entity(entity);
    r.writeHandler(defineEntityCreateHandler("memo", entity, { access: { roles: ["Admin"] } }));
  });
}

const notesRegistry = createRegistry([noteFeatureWith(false)]);
const stack = setupTestStackForSuite(() => ({
  features: [noteFeatureWith(false), memoFeatureWith("none")],
}));

beforeAll(async () => {
  for (const title of ["alpha", "beta", "gamma"]) {
    await stack.http.writeOk(
      "bootreindex:write:note:create",
      { title, note: `note ${title}` },
      TestUsers.admin,
    );
  }
  await createEsOperationsTable(stack.db);
});

beforeEach(async () => {
  await deleteMany(stack.db, esOperationsTable, { operationType: "search-reindex" });
});

function spyAdapter(options: { readonly delayMs?: number; readonly failing?: boolean } = {}) {
  const inner = createInMemorySearchAdapter();
  const spy = {
    indexedDocuments: 0,
    adapter: {
      ...inner,
      async indexBatch(tenantId, docs) {
        if (options.delayMs) await new Promise((resolve) => setTimeout(resolve, options.delayMs));
        if (options.failing) throw new Error("search backend down");
        spy.indexedDocuments += docs.length;
        await inner.indexBatch?.(tenantId, docs);
      },
    } satisfies SearchAdapter,
  };
  return spy;
}

const boot = (searchAdapter: SearchAdapter, registry = notesRegistry, signal?: AbortSignal) =>
  runSearchReindexOnBoot({ db: stack.db, registry, searchAdapter, ...(signal && { signal }) });

describe("runSearchReindexOnBoot", () => {
  test("indexes every row once; the next boot does nothing", async () => {
    const spy = spyAdapter();
    expect((await boot(spy.adapter)).reindexedEntities).toEqual(["note"]);
    expect(spy.indexedDocuments).toBe(3);

    expect((await boot(spy.adapter)).reindexedEntities).toEqual([]);
    expect(spy.indexedDocuments).toBe(3);
  });

  test("two processes booting at once reindex once", async () => {
    const spy = spyAdapter({ delayMs: 300 });
    const outcomes = await Promise.all([boot(spy.adapter), boot(spy.adapter)]);
    expect(spy.indexedDocuments).toBe(3);
    expect(outcomes.flatMap((outcome) => outcome.reindexedEntities)).toEqual(["note"]);
    expect(outcomes.some((outcome) => outcome.skippedBecauseLocked)).toBe(true);
  });

  test("a changed set of search fields reindexes again", async () => {
    const spy = spyAdapter();
    await boot(spy.adapter);
    const widened = createRegistry([noteFeatureWith(true)]);
    expect(searchReindexFingerprint(widened, "note")).not.toBe(
      searchReindexFingerprint(notesRegistry, "note"),
    );
    expect((await boot(spy.adapter, widened)).reindexedEntities).toEqual(["note"]);
    expect(spy.indexedDocuments).toBe(6);
  });

  test.each([
    ["an aborted run", {}, AbortSignal.abort(), []],
    ["a failing search backend", { failing: true }, undefined, ["note"]],
  ])("%s leaves no marker, the next boot reindexes", async (_case, options, signal, failed) => {
    const interrupted = spyAdapter(options);
    expect(await boot(interrupted.adapter, notesRegistry, signal)).toMatchObject({
      reindexedEntities: [],
      failedEntities: failed,
    });
    expect(interrupted.indexedDocuments).toBe(0);

    const spy = spyAdapter();
    expect((await boot(spy.adapter)).reindexedEntities).toEqual(["note"]);
    expect(spy.indexedDocuments).toBe(3);
  });
});

describe("startSearchReindexOnBoot", () => {
  function shutdownHooksAfterStart(searchAdapter?: SearchAdapter, envSource = {}) {
    const hooks: Array<() => Promise<void>> = [];
    startSearchReindexOnBoot({
      db: stack.db,
      registry: notesRegistry,
      extraContext: { ...(searchAdapter && { searchAdapter }) },
      lifecycle: { registerShutdownHook: (_name, hook) => void hooks.push(hook) },
      envSource,
    });
    return hooks;
  }

  test("runs in the background and finishes on shutdown", async () => {
    const hooks = shutdownHooksAfterStart(spyAdapter().adapter);
    expect(hooks).toHaveLength(1);
    await hooks[0]?.();
  });

  test("the opt-out env and a missing adapter start nothing", () => {
    const optOut = { [SKIP_SEARCH_REINDEX_ENV]: "1" };
    expect(shutdownHooksAfterStart(spyAdapter().adapter, optOut)).toEqual([]);
    expect(shutdownHooksAfterStart()).toEqual([]);
  });
});

// The field's new find mode changes the fingerprint: the next boot reindexes and widens the
// stored Meilisearch settings.
describe.skipIf(!(await meiliAvailable()))("boot reindex after find none -> fuzzy", () => {
  const { url, masterKey: apiKey } = liveMeiliConnection();
  const indexPrefix = `test_${crypto.randomUUID()}_`;

  beforeAll(() => configurePiiSubjectKms(new InMemoryKmsAdapter()));
  afterAll(async () => {
    await createMeilisearchAdapter({ url, apiKey, indexPrefix }).dropAllIndexes?.();
    resetPiiSubjectKmsForTests();
  });

  // One process start: a fresh adapter gets the registry-derived default config the way
  // startSearchReindexOnBoot hands it over, then the boot reindex runs.
  async function bootWith(bodyFind: "none" | "fuzzy") {
    const registry = createRegistry([memoFeatureWith(bodyFind)]);
    const adapter = createMeilisearchAdapter({ url, apiKey, indexPrefix });
    resolveBaseDbAndSearchAdapter({ searchAdapter: adapter }, registry);
    expect((await boot(adapter, registry)).reindexedEntities).toEqual(["memo"]);
    return async (term: string) => {
      const hits = await adapter.search(TestUsers.admin.tenantId, term, { filterType: "memo" });
      return hits.map((hit) => String(hit.entityId));
    };
  }

  test("an existing row is found by the newly fuzzy field after the restart", async () => {
    const { id } = await stack.http.writeOk<{ id: string }>(
      "findchange:write:memo:create",
      { title: "Quarterly report", body: "The heatingcostnote for the second floor" },
      TestUsers.admin,
    );

    const idsBefore = await bootWith("none");
    expect(await idsBefore("quarterly")).toEqual([id]);
    expect(await idsBefore("heatingcostnote")).toEqual([]);

    const idsAfter = await bootWith("fuzzy");
    expect(await idsAfter("heatingcostnote")).toEqual([id]);
  });
});
