import { beforeEach, describe, expect, test } from "bun:test";
import {
  emptyStackBeforeEachTest,
  meiliAvailable,
  setupTestStackForSuite,
  userOfNewTenant,
} from "@cosmicdrift/kumiko-testing/helpers";
import { entityStore, written } from "../../db/__tests__/db-stage.ts";
import { createEntity, defineFeature, type SessionUser } from "../../engine/index.ts";
import type { EntityId, TenantId } from "../../engine/types/identifiers.ts";
import { createEventDispatcher, type EventDispatcher } from "../../pipeline/event-dispatcher.ts";
import { getConsumerState } from "../../pipeline/event-dispatcher-admin.ts";
import {
  type ConsumerStateRow,
  deliverEvents,
  type StoredEventRow,
} from "../../pipeline/event-dispatcher-delivery.ts";
import { createSearchEventConsumer, SEARCH_CONSUMER_NAME } from "../../pipeline/search-consumer.ts";
import { generateId } from "../../utils/index.ts";
import { hitIds, liveMeili, searchableText } from "./search-stage.ts";

const noteEntity = createEntity({
  name: "note",
  table: "read_search_consumer_notes",
  fields: { title: searchableText },
});
const noteFeature = defineFeature("search-consumer-test", (r) => {
  r.entity(noteEntity);
});

// Past the consumer's longest per-tenant retry delay.
const BEYOND_RETRY_DELAY_MS = 120_000;

describe.skipIf(!(await meiliAvailable()))("search consumer (live Meilisearch)", () => {
  const meili = liveMeili();
  const adapter = meili.adapter(["title"]);
  const stack = setupTestStackForSuite(() => ({ features: [noteFeature], systemHooks: [] }));
  const hits = (tenantId: TenantId, term: string) =>
    hitIds(adapter, tenantId, term, { filterType: "note", limit: 20 });

  describe("a batch of events", () => {
    type ConsumerOptions = Parameters<typeof createSearchEventConsumer>[2];
    const consumer = (options?: ConsumerOptions) =>
      createSearchEventConsumer(adapter, stack.registry, options);

    const freshState = (): ConsumerStateRow => ({
      name: "search",
      instanceId: "shared",
      lastProcessedEventId: 0n,
      status: "idle",
      attempts: 0,
      rearmCount: 0,
      pendingGaps: [],
      lastFailedEventId: null,
      lastError: null,
      updatedAt: Temporal.Now.instant(),
    });

    let lastEventId = 0n;
    /** Writes the events of one new tenant. */
    function eventsOfNewTenant() {
      const tenantId = generateId();
      const event = (
        type: "created" | "updated" | "deleted" | "restored",
        payload: Record<string, unknown>,
        aggregateId: string = generateId(),
      ): StoredEventRow => {
        lastEventId += 1n;
        return {
          id: lastEventId,
          aggregateId,
          aggregateType: "note",
          tenantId,
          version: 1,
          type: `note.${type}`,
          eventVersion: 1,
          payload,
          metadata: { userId: "system" },
          createdAt: Temporal.Now.instant(),
          createdBy: "system",
        };
      };
      return {
        tenantId,
        event,
        created: (title: string) => event("created", { title }),
        // Meilisearch caps document ids at 511 bytes. Length is the only way to a refused id: every
        // illegal character is replaced before. Production ids are uuids and never that long.
        poison: (title: string) => event("created", { title }, `${generateId()}${"a".repeat(520)}`),
      };
    }

    function deliver(
      events: readonly StoredEventRow[],
      { to = consumer(), state = freshState() } = {},
    ) {
      const { db, redis, registry } = stack;
      return deliverEvents(to, events, { db, redis: redis.redis, registry }, 10, state);
    }

    async function deliverAll(...events: readonly StoredEventRow[]) {
      const outcome = await deliver(events);
      expect(outcome).toMatchObject({ failed: 0, heldNewIds: [], lastError: null });
    }

    async function documentTasks(tenantId: TenantId) {
      const { results } = await meili.client.tasks.getTasks({
        indexUids: [meili.indexOf(tenantId).uid],
        types: ["documentAdditionOrUpdate", "documentDeletion"],
        limit: 100,
      });
      const written = results.filter(({ type }) => type === "documentAdditionOrUpdate").length;
      return { written, deleted: results.length - written };
    }

    test("5 created events of one tenant are one indexing task and 5 searchable documents", async () => {
      const { tenantId, created } = eventsOfNewTenant();
      const events = [1, 2, 3, 4, 5].map((n) => created(`batchdoc-${n}`));

      await deliverAll(...events);

      expect((await documentTasks(tenantId)).written).toBe(1);
      const ids = events.map(({ aggregateId }) => aggregateId);
      expect((await hits(tenantId, "batchdoc")).toSorted()).toEqual(ids.toSorted());
    });

    test("update-then-delete of the same aggregate in one batch leaves the document absent", async () => {
      const { tenantId, event, created } = eventsOfNewTenant();
      const note = created("collapse");
      await deliverAll(note);
      expect(await hits(tenantId, "collapse")).toEqual([note.aggregateId]);

      const change = { previous: { title: "collapse" }, changes: { title: "collapse updated" } };
      await deliverAll(
        event("updated", change, note.aggregateId),
        event("deleted", {}, note.aggregateId),
      );

      expect(await hits(tenantId, "collapse")).toEqual([]);
    });

    test("delete-then-restore of the same aggregate in one batch indexes the restored state", async () => {
      const { tenantId, event, created } = eventsOfNewTenant();
      const note = created("collapse");
      await deliverAll(note);

      await deliverAll(
        event("deleted", {}, note.aggregateId),
        event("restored", { previous: { title: "broughtback" } }, note.aggregateId),
      );

      expect(await hits(tenantId, "broughtback")).toEqual([note.aggregateId]);
    });

    test("creates and deletes in one batch are one index task and two deletion tasks, not one per row", async () => {
      const { tenantId, event, created } = eventsOfNewTenant();
      const gone = created("mixed gone");
      await deliverAll(gone);
      const before = await documentTasks(tenantId);

      await deliverAll(
        created("mixed one"),
        created("mixed two"),
        event("deleted", {}, gone.aggregateId),
      );

      // One deletion for the removed entity, one for pieces left over from earlier versions of the
      // created ones.
      expect(await documentTasks(tenantId)).toEqual({
        written: before.written + 1,
        deleted: before.deleted + 2,
      });
    });

    test("a poison document holds only its own event; the rest of its tenant lands and nothing is dead-lettered", async () => {
      const { tenantId, created, poison } = eventsOfNewTenant();
      const refused = poison("poisondoc");
      const before = [created("poisondoc"), created("poisondoc")];
      const after = [created("poisondoc"), created("poisondoc")];
      const good = [...before, ...after];
      const to = consumer({ now: () => 0 });

      const first = await deliver([...before, refused, ...after], { to });

      const cursor = after[1]?.id;
      expect(first).toMatchObject({
        cursor,
        heldNewIds: [refused.id],
        failedEventId: refused.id,
        lastError: expect.stringContaining("invalid_document_id"),
        attempts: 0,
        deadLettered: false,
      });
      const landed = good.map(({ aggregateId }) => aggregateId);
      expect((await hits(tenantId, "poisondoc")).toSorted()).toEqual(landed.toSorted());

      const second = await deliver([refused], {
        to,
        state: {
          ...freshState(),
          lastProcessedEventId: first.cursor,
          attempts: first.attempts,
          lastError: first.lastError,
          lastFailedEventId: first.failedEventId,
        },
      });

      expect(second).toMatchObject({
        deadLettered: false,
        cursor,
        failedEventId: refused.id,
        resolvedPendingIds: [],
      });
    });

    test("onIndexed names the landed documents once the index answers with them, not a held poison event", async () => {
      const { tenantId, created, poison } = eventsOfNewTenant();
      const good = created("signaldoc");
      const refused = poison("signaldoc");
      const announced: { tenantId: TenantId; ids: EntityId[]; found: EntityId[] }[] = [];
      const to = consumer({
        now: () => 0,
        onIndexed: async (tenant, ops) => {
          const found = await hits(tenant, "signaldoc");
          announced.push({ tenantId: tenant, ids: ops.map(({ entityId }) => entityId), found });
        },
      });

      const outcome = await deliver([good, refused], { to });

      expect(outcome.heldNewIds).toEqual([refused.id]);
      const landed = [good.aggregateId];
      expect(announced).toEqual([{ tenantId, ids: landed, found: landed }]);
    });

    test("a failing onIndexed is swallowed and does not hold the events", async () => {
      let calls = 0;
      const to = consumer({
        onIndexed: async () => {
          calls += 1;
          throw new Error("broker down");
        },
      });

      const outcome = await deliver([eventsOfNewTenant().created("signalthrow")], { to });

      expect(calls).toBe(1);
      expect(outcome).toMatchObject({ heldNewIds: [], failed: 0 });
    });

    test("a poison document still refused after ten retries names its event and how to skip it", async () => {
      const refused = eventsOfNewTenant().poison("escalate");
      let clockMs = 0;
      const to = consumer({ now: () => clockMs });
      let state = freshState();
      for (let retry = 0; retry < 10; retry += 1) {
        const { lastError, failedEventId } = await deliver([refused], { to, state });
        state = { ...state, lastError, lastFailedEventId: failedEventId };
        clockMs += BEYOND_RETRY_DELAY_MS;
      }

      expect(state.lastError).toContain("10 times in a row");
      expect(state.lastError).toContain(`event ${refused.id}`);
      expect(state.lastError).toContain("skipPoisonEvent");
      expect(state.lastFailedEventId).toBe(refused.id);
    });
  });

  // The consumer runs on one shared, strictly ordered cursor.
  describe("one tenant's index refuses writes", () => {
    const notes = entityStore(stack, noteEntity);
    let broken: SessionUser;
    let healthy: SessionUser;
    let dispatcher: EventDispatcher;
    let clockMs: number;

    // The position of the consumer is shared, so every test starts from an empty event store.
    emptyStackBeforeEachTest(stack);
    beforeEach(async () => {
      broken = userOfNewTenant();
      healthy = userOfNewTenant();
      clockMs = 0;
      const { db, registry } = stack;
      dispatcher = createEventDispatcher({
        db,
        // New per test: its per-tenant retry state lives in process memory.
        consumers: [createSearchEventConsumer(adapter, registry, { now: () => clockMs })],
        context: { db, redis: stack.redis.redis, registry },
        // runOnce() drives every pass; the timer never fires a competing one.
        pollIntervalMs: 60_000,
      });
      await dispatcher.ensureRegistered();
    });

    const brokenIndex = () => meili.indexOf(broken.tenantId);
    const consumerState = () => getConsumerState(stack.db, SEARCH_CONSUMER_NAME);
    // Another writer recreated the index with a foreign primary key, so every document write ends
    // as a failed Meilisearch task.
    const breakIndex = () =>
      meili.client.createIndex(brokenIndex().uid, { primaryKey: "foreignKey" }).waitTask();
    const deleteIndex = () => brokenIndex().delete().waitTask();
    const rename = (id: EntityId, title: string) => {
      const edit = { id, changes: { title } };
      return written(notes.as(broken).update(edit, { skipOptimisticLock: true }));
    };
    async function repairAndRetry() {
      await deleteIndex();
      clockMs += BEYOND_RETRY_DELAY_MS;
      await dispatcher.runOnce();
    }

    test("another tenant is indexed all the same", async () => {
      await breakIndex();
      await notes.add({ title: "isolation broken tenant note" }, broken);
      const healthyId = await notes.add({ title: "isolation healthy tenant note" }, healthy);

      await dispatcher.runOnce();

      expect(await hits(healthy.tenantId, "isolation")).toEqual([healthyId]);
      const state = await consumerState();
      expect(state?.status).toBe("idle");
      expect(state?.lastError).toContain(broken.tenantId);
      expect(state?.lastError).not.toContain("isolation broken tenant note");
    });

    test("a held tenant is not asked again before its retry delay has passed", async () => {
      const failedTasks = async () => {
        const indexUids = [brokenIndex().uid];
        const page = await meili.client.tasks.getTasks({ indexUids, statuses: ["failed"] });
        return page.results.length;
      };
      await breakIndex();
      await notes.add({ title: "backoff" }, broken);

      await dispatcher.runOnce();
      expect(await failedTasks()).toBe(1);

      await dispatcher.runOnce();
      await dispatcher.runOnce();
      expect(await failedTasks()).toBe(1);
    });

    test("its document is indexed once the index accepts writes again", async () => {
      await breakIndex();
      const id = await notes.add({ title: "recovery" }, broken);
      await dispatcher.runOnce();
      expect((await consumerState())?.lastError).toContain(broken.tenantId);

      await repairAndRetry();

      expect(await hits(broken.tenantId, "recovery")).toEqual([id]);
      expect((await consumerState())?.lastError).toBeNull();
    });

    test("a change made while the tenant was held wins over the held one after recovery", async () => {
      await breakIndex();
      const id = await notes.add({ title: "ordering firsttitle" }, broken);
      await dispatcher.runOnce();
      await rename(id, "ordering secondtitle");
      await dispatcher.runOnce();

      await repairAndRetry();

      expect(await hits(broken.tenantId, "secondtitle")).toEqual([id]);
      expect(await hits(broken.tenantId, "firsttitle")).toEqual([]);
    });

    test("a refused stale-piece cleanup is held for the tenant and the retry restores the piece filters", async () => {
      const id = await notes.add({ title: "cleanup firsttitle" }, broken);
      await dispatcher.runOnce();
      // Recreated with the right primary key but factory settings: document writes land while the
      // stale-piece deletion is refused as not filterable.
      await deleteIndex();
      await meili.client.createIndex(brokenIndex().uid, { primaryKey: "_id" }).waitTask();
      await rename(id, "cleanup secondtitle");
      const healthyId = await notes.add({ title: "cleanup healthy tenant note" }, healthy);

      await dispatcher.runOnce();
      const heldState = await consumerState();
      expect(heldState?.status).toBe("idle");
      expect(heldState?.lastError).toContain(broken.tenantId);
      expect(await hits(healthy.tenantId, "cleanup")).toEqual([healthyId]);

      clockMs += BEYOND_RETRY_DELAY_MS;
      await dispatcher.runOnce();

      const { filterableAttributes } = await brokenIndex().getSettings();
      expect(filterableAttributes).toEqual(expect.arrayContaining(["_entityId", "_chunk"]));
      expect(await hits(broken.tenantId, "secondtitle")).toEqual([id]);
      expect((await consumerState())?.lastError).toBeNull();
    });
  });
});
