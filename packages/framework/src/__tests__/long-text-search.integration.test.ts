// longText `find: "fuzzy"`: the decrypted body goes into the search index; list search then runs
// under the same tenant, ownership and soft-delete rules as any other list.

import { afterAll, describe, expect, test } from "bun:test";
import {
  colleagueOf,
  liveMeiliConnection,
  meiliAvailable,
  setupTestStackForSuite,
  subjectKeysForEachTest,
} from "@cosmicdrift/kumiko-testing/helpers";
import { Meilisearch } from "meilisearch";
import { entityStore, requiredText, written } from "../db/__tests__/db-stage.ts";
import { createTenantDb } from "../db/tenant-db.ts";
import { createEntity, createLongTextField, defineFeature, from } from "../engine/index.ts";
import type { SessionUser } from "../engine/types/index.ts";
import { loadEventsAfterVersion } from "../event-store/event-store.ts";
import { createSearchEventConsumer } from "../pipeline/search-consumer.ts";
import { createMeilisearchAdapter, listIndexUids } from "../search/meilisearch-adapter.ts";
import { meilisearchTenantIndex } from "../search/meilisearch-adapter-internals.ts";
import { TestUsers } from "../seeding/seed-users.ts";
import { deliverEvents, entityOverHttp } from "./framework-stage.ts";

const ownership = { Admin: "all", Member: from("user:id", "ownerId") } as const;
const memoEntity = createEntity({
  name: "memo",
  table: "longtext_search_memos",
  softDelete: true,
  fields: {
    ownerId: requiredText,
    body: createLongTextField({ personal: "tenant", find: "fuzzy", required: true }),
  },
  access: { read: ownership, write: ownership },
});
const access = { roles: ["Admin", "Member"] };
const feature = defineFeature("ltsearch", (r) => {
  r.crud(memoEntity, { write: { access }, read: { access } });
});

const { admin } = TestUsers;
const { tenantId } = admin;
const stack = setupTestStackForSuite(() => ({ features: [feature] }));
subjectKeysForEachTest();
const memos = entityOverHttp(stack, "ltsearch", "memo");
const store = entityStore(stack, memoEntity);

const createMemo = async (body: string, owner: SessionUser = admin) =>
  (await memos.create({ ownerId: owner.id, body })).id;

async function search(term: string, user: SessionUser = admin) {
  await deliverEvents(stack);
  return (await memos.list(user, { search: term })).rows.map(({ id }) => id);
}

/** What the retention job does with deleted rows past their grace period. */
async function purge(id: string): Promise<void> {
  const db = createTenantDb({
    db: stack.db,
    tenantId,
    mode: "system",
    reason: "test purges an expired soft-deleted row like soft-delete-cleanup",
  });
  await written(store.as(admin, db).forget({ id }));
  expect(await store.rows({ id })).toEqual([]);
}

test("the field is searchable, up to the last word of a long text", async () => {
  expect(stack.registry.getSearchableFields("memo")).toEqual(["body"]);
  const id = await createMemo(`${"filler ".repeat(40_000)}needleinhaystack`);
  expect(await search("needleinhaystack")).toEqual([id]);
});

test("a search finds only the rows its user may read", async () => {
  const [alice, bob] = [colleagueOf(admin, ["Member"]), colleagueOf(admin, ["Member"])];
  const aliceId = await createMemo("ownershipword from alice", alice);
  const bobId = await createMemo("ownershipword from bob", bob);
  expect(await search("ownershipword", alice)).toEqual([aliceId]);
  expect(await search("ownershipword", bob)).toEqual([bobId]);
  expect((await search("ownershipword")).sort()).toEqual([aliceId, bobId].sort());
});

test("the search follows a row through delete, restore and purge", async () => {
  const id = await createMemo("lifecycleword");
  expect(await search("lifecycleword")).toEqual([id]);
  await memos.delete(id);
  expect(await search("lifecycleword")).toStrictEqual([]);
  await memos.restore(id);
  expect(await search("lifecycleword")).toEqual([id]);
  await memos.delete(id);
  await purge(id);
  expect(await search("lifecycleword")).toStrictEqual([]);
  expect(await stack.search.search(tenantId, "lifecycleword", { filterType: "memo" })).toEqual([]);
});

const { url, masterKey: apiKey } = liveMeiliConnection();
const MEILI_UP = await meiliAvailable();

// The stack searches in memory, so the real search consumer replays the stored events of one memo
// against a live Meilisearch index.
describe.skipIf(!MEILI_UP)("in Meilisearch", () => {
  const indexPrefix = `test_${crypto.randomUUID()}_`;
  const client = new Meilisearch({ host: url, apiKey });
  const index = client.index(meilisearchTenantIndex(indexPrefix, tenantId));

  afterAll(async () => {
    for (const uid of await listIndexUids(client)) {
      if (uid.startsWith(indexPrefix)) await client.index(uid).delete().waitTask();
    }
  });

  test("no piece of a long text outlives the memo", async () => {
    const adapter = createMeilisearchAdapter({ url, apiKey, indexPrefix });
    await adapter.configure(tenantId, { searchableFields: ["body"] });
    const consumer = createSearchEventConsumer(adapter, stack.registry);
    const id = await createMemo(`${"pieceword ".repeat(2_500)}tailmarker`);

    let replayedVersion = 0;
    async function piecesAfterReplay(): Promise<number> {
      const events = await loadEventsAfterVersion(stack.db, id, tenantId, replayedVersion);
      expect(events.length).toBeGreaterThan(0);
      await consumer.batchHandler?.(events, stack.context, {
        holdForRetry: (_eventIds, reason) => {
          throw new Error(`search write held: ${reason}`);
        },
      });
      replayedVersion = Math.max(...events.map((event) => event.version));
      return (await index.getDocuments({ filter: `_entityId = "${id}"`, limit: 1 })).total;
    }

    expect(await piecesAfterReplay()).toBeGreaterThanOrEqual(3);
    await memos.delete(id);
    expect(await piecesAfterReplay()).toBe(0);
    await memos.restore(id);
    expect(await piecesAfterReplay()).toBeGreaterThanOrEqual(3);
    const hits = await adapter.search(tenantId, "tailmarker");
    expect(hits.map(({ entityId }) => entityId)).toEqual([id]);
    await memos.delete(id);
    await purge(id);
    expect(await piecesAfterReplay()).toBe(0);
  });
});
