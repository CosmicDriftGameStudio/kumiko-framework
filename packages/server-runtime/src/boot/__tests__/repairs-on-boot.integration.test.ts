// Boot steps that bring stored data up to date in the background: row versions behind their
// streams, events stored before the keys existed, and a search index with outdated fields.

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { resolveBaseDbAndSearchAdapter } from "@cosmicdrift/kumiko-framework/api";
import {
  configureBlindIndexKey,
  configurePiiSubjectKms,
  InMemoryKmsAdapter,
  isPiiCiphertext,
} from "@cosmicdrift/kumiko-framework/crypto";
import {
  alignLiveRowVersionsWithStreams,
  asRawClient,
  buildEntityTable,
  deleteMany,
  selectMany,
} from "@cosmicdrift/kumiko-framework/db";
import {
  createEntity,
  createLongTextField,
  createRegistry,
  createTextField,
  defineFeature,
  type EntityDefinition,
} from "@cosmicdrift/kumiko-framework/engine";
import { createEsOperationsTable, esOperationsTable } from "@cosmicdrift/kumiko-framework/es-ops";
import { append } from "@cosmicdrift/kumiko-framework/event-store";
import { runPiiEventBackfill } from "@cosmicdrift/kumiko-framework/migrations";
import {
  createInMemorySearchAdapter,
  type SearchAdapter,
} from "@cosmicdrift/kumiko-framework/search";
import { createMeilisearchAdapter } from "@cosmicdrift/kumiko-framework/search/meilisearch";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import {
  emptyStackBeforeEachTest,
  liveMeiliConnection,
  meiliAvailable,
  resetBlindIndexKeyForTests,
  resetPiiSubjectKmsForTests,
  setupTestStackForSuite,
  storedEvents,
} from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import {
  alignEntityRowVersionsOnBoot,
  startEntityRowRepairsOnBoot,
} from "../entity-row-version-align-on-boot.ts";
import { startPiiEventBackfillOnBoot } from "../pii-event-backfill-on-boot.ts";
import {
  runSearchReindexOnBoot,
  SKIP_SEARCH_REINDEX_ENV,
  searchReindexFingerprint,
  startSearchReindexOnBoot,
} from "../search-reindex-on-boot.ts";

const meiliReachable = await meiliAvailable();
const { admin, otherTenant } = TestUsers;
const NOT_PERSONAL = { personal: false, reason: "test_fixture" } as const;
const titleField = createTextField({ ...NOT_PERSONAL, required: true, searchable: true });

const parcelEntity = createEntity({
  name: "parcel",
  table: "read_repair_parcels",
  fields: { label: createTextField({ ...NOT_PERSONAL, required: true }) },
});
const parcelTable = buildEntityTable(parcelEntity);
const contactEntity = createEntity({
  name: "contact",
  table: "read_repair_contacts",
  fields: { email: createTextField({ required: true, personal: "self", find: "exact" }) },
});
const noteEntity = (noteSearchable: boolean) =>
  createEntity({
    name: "note",
    table: "read_repair_notes",
    fields: {
      title: titleField,
      note: createTextField({ ...NOT_PERSONAL, searchable: noteSearchable }),
    },
  });
const memoEntity = (bodyFind: "none" | "fuzzy") =>
  createEntity({
    name: "memo",
    table: "read_repair_memos",
    fields: {
      title: titleField,
      body: createLongTextField({ personal: "tenant", find: bodyFind }),
    },
  });

const access = { roles: ["Admin"] };
const depotFeature = (...entities: readonly EntityDefinition[]) =>
  defineFeature("depot", (r) => {
    for (const entity of entities) r.crud(entity, { write: { access }, read: { access } });
    r.defineEvent("scanned", z.object({ hub: z.string() }), { piiFields: "none" });
  });

const stack = setupTestStackForSuite(() => ({
  features: [depotFeature(parcelEntity, contactEntity, noteEntity(false), memoEntity("none"))],
  systemHooks: [],
}));

async function created(entity: string, payload: Record<string, unknown>): Promise<string> {
  const type = `depot:write:${entity}:create`;
  return (await stack.http.writeOk<{ id: string }>(type, payload, admin)).id;
}

function recordingLifecycle() {
  const hooks: (() => Promise<void>)[] = [];
  return {
    hooks,
    lifecycle: {
      registerShutdownHook: (_name: string, hook: () => Promise<void>) => void hooks.push(hook),
    },
    shutdown: async () => {
      for (const hook of hooks) await hook();
    },
  };
}

// Rows that received domain events before domain events moved `row.version` live keep the version
// of their last lifecycle event. The prod shape is built with the event-store `append`, which
// bypasses the projection pipeline exactly like the old live path did.
describe("row versions behind their stream", () => {
  emptyStackBeforeEachTest(stack);

  const align = (options?: Parameters<typeof alignEntityRowVersionsOnBoot>[2]) =>
    alignEntityRowVersionsOnBoot(stack.db, stack.registry, options);
  const alignedOnly = (alignedRows: number) => ({
    alignedRows,
    failedTables: [],
    lockTimeoutTables: [],
    aborted: false,
  });

  async function storedVersion(id: string) {
    return (await selectMany<{ version: number }>(stack.db, parcelTable, { id }))[0]?.version;
  }

  /** Saves the parcel the way a client does: with the version its detail page showed. */
  async function editWithDetailVersion(id: string) {
    const detail = "depot:query:parcel:detail";
    const { version } = await stack.http.queryOk<{ version: number }>(detail, { id }, admin);
    const payload = { id, version, changes: { label: "Parcel B" } };
    return stack.http.write("depot:write:parcel:update", payload, admin);
  }

  async function parcelWithScansAt(expectedVersions: number[], tenantId = admin.tenantId) {
    const id = await created("parcel", { label: "Parcel A" });
    for (const expectedVersion of expectedVersions) {
      await append(stack.db, {
        aggregateId: id,
        aggregateType: "parcel",
        tenantId,
        expectedVersion,
        type: "depot:event:scanned",
        payload: { hub: "Leipzig" },
        metadata: { userId: admin.id },
      });
    }
    expect(await storedVersion(id)).toBe(1);
    return id;
  }

  /** One lifecycle event and two domain events written by the old live path. */
  const parcelBehindItsStream = () => parcelWithScansAt([1, 2]);

  test("a row behind its stream becomes editable, a second run changes nothing", async () => {
    const id = await parcelBehindItsStream();
    expect((await editWithDetailVersion(id)).status).toBe(409);

    expect(await align()).toEqual(alignedOnly(1));
    expect(await storedVersion(id)).toBe(3);
    expect(await align()).toEqual(alignedOnly(0));
    expect(await storedVersion(id)).toBe(3);

    expect((await editWithDetailVersion(id)).status).toBe(200);
    expect(await storedVersion(id)).toBe(4);
  });

  test("a table larger than one batch is aligned across all batches", async () => {
    const ids: string[] = [];
    for (let count = 0; count < 5; count++) ids.push(await parcelBehindItsStream());

    expect(await align({ batchSize: 2 })).toEqual(alignedOnly(5));
    for (const id of ids) expect(await storedVersion(id)).toBe(3);
  });

  test("an aborted run stops before the table and the next run aligns the rows", async () => {
    const id = await parcelBehindItsStream();
    const signal = AbortSignal.abort();

    expect(await align({ signal })).toMatchObject({ alignedRows: 0, aborted: true });
    const { tableName } = parcelTable;
    const options = { signal, batchSize: 1 };
    expect(
      await alignLiveRowVersionsWithStreams(stack.db, tableName, ["parcel"], false, options),
    ).toEqual({ alignedRows: 0, stoppedBy: "aborted" });
    expect(await storedVersion(id)).toBe(1);

    expect(await align()).toEqual(alignedOnly(1));
    expect(await storedVersion(id)).toBe(3);
  });

  test("another tenant's stream with the same aggregate id leaves the row alone", async () => {
    const id = await parcelWithScansAt([0, 1, 2], otherTenant.tenantId);
    expect(await align()).toEqual(alignedOnly(0));
    expect(await storedVersion(id)).toBe(1);
  });

  test.each([
    ["repairs a row a previous-release pod wrote meanwhile", async () => {}, true, 3],
    ["is cancelled by a shutdown", (shutdown: () => Promise<void>) => shutdown(), false, 1],
  ])("the follow-up run %s", async (_case, beforeDelayRunsOut, followUpRan, version) => {
    const { lifecycle, shutdown } = recordingLifecycle();
    const { db, registry } = stack;
    const { firstRun, settled } = startEntityRowRepairsOnBoot({
      db,
      registry,
      lifecycle,
      followUpDelayMs: 500,
    });
    await firstRun;
    const id = await parcelBehindItsStream();
    await beforeDelayRunsOut(shutdown);

    expect(await settled).toEqual({ followUpRan });
    expect(await storedVersion(id)).toBe(version);
    await shutdown();
  });
});

describe("personal data in events stored before the keys existed", () => {
  emptyStackBeforeEachTest(stack);

  function resetKeys(): void {
    resetPiiSubjectKmsForTests();
    resetBlindIndexKeyForTests();
  }
  afterEach(resetKeys);

  const storedEmailsAreCiphertext = async () =>
    (await storedEvents(stack.db, {})).map(({ payload }) => isPiiCiphertext(payload["email"]));

  beforeEach(async () => {
    await asRawClient(stack.db).unsafe(
      `DROP TABLE IF EXISTS "kumiko_pii_backfill_state", "kumiko_pending_rebuilds"`,
    );
    resetKeys();
    for (const name of ["alice", "bob", "carol"]) {
      await created("contact", { email: `${name}@example.com` });
    }
    expect(await storedEmailsAreCiphertext()).toEqual([false, false, false]);
    configureBlindIndexKey(Buffer.alloc(32, 7).toString("base64"));
    configurePiiSubjectKms(new InMemoryKmsAdapter());
  });

  test("a shutdown aborts the running backfill and waits for it: no event is changed", async () => {
    const { hooks, lifecycle, shutdown } = recordingLifecycle();
    const { db, registry } = stack;
    startPiiEventBackfillOnBoot({ db, registry, lifecycle, envSource: {} });
    expect(hooks).toHaveLength(1);
    await shutdown();
    expect(await storedEmailsAreCiphertext()).toEqual([false, false, false]);
  });

  test("control: the same data is rewritten when the run is not aborted", async () => {
    await runPiiEventBackfill(stack.db, stack.registry);
    expect(await storedEmailsAreCiphertext()).toEqual([true, true, true]);
  });
});

// A changed search fingerprint (or a missing marker) reindexes once; two processes booting at the
// same time reindex once; an interrupted run is retried.
describe("search index with outdated fields", () => {
  const notesRegistry = createRegistry([depotFeature(noteEntity(false))]);

  beforeAll(async () => {
    for (const title of ["alpha", "beta", "gamma"]) {
      await created("note", { title, note: `note ${title}` });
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
    const widened = createRegistry([depotFeature(noteEntity(true))]);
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

  function startInBackground(searchAdapter?: SearchAdapter, envSource = {}) {
    const recording = recordingLifecycle();
    startSearchReindexOnBoot({
      db: stack.db,
      registry: notesRegistry,
      extraContext: { ...(searchAdapter && { searchAdapter }) },
      lifecycle: recording.lifecycle,
      envSource,
    });
    return recording;
  }

  test("runs in the background and finishes on shutdown", async () => {
    const { hooks, shutdown } = startInBackground(spyAdapter().adapter);
    expect(hooks).toHaveLength(1);
    await shutdown();
  });

  test("the opt-out env and a missing adapter start nothing", () => {
    const optOut = { [SKIP_SEARCH_REINDEX_ENV]: "1" };
    expect(startInBackground(spyAdapter().adapter, optOut).hooks).toEqual([]);
    expect(startInBackground().hooks).toEqual([]);
  });

  // The field's new find mode changes the fingerprint: the next boot reindexes and widens the
  // stored Meilisearch settings.
  describe.skipIf(!meiliReachable)("in Meilisearch after find none -> fuzzy", () => {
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
      const registry = createRegistry([depotFeature(memoEntity(bodyFind))]);
      const adapter = createMeilisearchAdapter({ url, apiKey, indexPrefix });
      resolveBaseDbAndSearchAdapter({ searchAdapter: adapter }, registry);
      expect((await boot(adapter, registry)).reindexedEntities).toEqual(["memo"]);
      return async (term: string) => {
        const hits = await adapter.search(admin.tenantId, term, { filterType: "memo" });
        return hits.map((hit) => String(hit.entityId));
      };
    }

    test("an existing row is found by the newly fuzzy field after the restart", async () => {
      const body = "The heatingcostnote for the second floor";
      const id = await created("memo", { title: "Quarterly report", body });

      const idsBefore = await bootWith("none");
      expect(await idsBefore("quarterly")).toEqual([id]);
      expect(await idsBefore("heatingcostnote")).toEqual([]);

      const idsAfter = await bootWith("fuzzy");
      expect(await idsAfter("heatingcostnote")).toEqual([id]);
    });
  });
});
