// All or nothing: createMany/updateMany/appendMany write every record or none, and a single write
// on a pool-bound TenantDb commits its event, the row and the custom projections together.

import { describe, expect, test } from "bun:test";
import {
  createBarrier,
  emptyStackBeforeEachTest,
  setupTestStackForSuite,
} from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { createEntity, defineFeature } from "../../engine/index.ts";
import { appendMany } from "../../event-store/append-many.ts";
import { getStreamVersion, VersionConflictError } from "../../event-store/index.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import { generateId } from "../../utils/index.ts";
import { table as pgTable, text as pgText, uuid as pgUuid } from "../dialect.ts";
import { buildEventMetadata } from "../event-store-executor-context.ts";
import { selectEventsHeadId } from "../queries/event-store.ts";
import { insertOne, selectMany } from "../query.ts";
import { createProjectingTenantDb } from "../tenant-db.ts";
import { entityStore, loserCodes, plainText, refused, requiredText, written } from "./db-stage.ts";

const ledgerEntity = createEntity({
  name: "ledger",
  fields: { title: requiredText, body: plainText },
});
const ledgerLogTable = pgTable("read_poolatomic_ledger_log", {
  ledgerId: pgUuid("ledger_id").primaryKey(),
  tenantId: pgUuid("tenant_id").notNull(),
  title: pgText("title").notNull(),
});

const EXPLODING_TITLE = "projection-explodes";
const ledgerEventPayloadSchema = z.object({
  title: z.string().optional(),
  changes: z.object({ title: z.string().optional() }).optional(),
});

async function projectLedgerEvent(
  event: { readonly tenantId: string; readonly payload: unknown },
  tx: Parameters<typeof insertOne>[0],
): Promise<void> {
  const payload = ledgerEventPayloadSchema.parse(event.payload);
  const title = payload.title ?? payload.changes?.title ?? "";
  if (title === EXPLODING_TITLE) throw new Error("projection failed on purpose");
  await insertOne(tx, ledgerLogTable, {
    ledgerId: crypto.randomUUID(),
    tenantId: event.tenantId,
    title,
  });
}

const ledgerFeature = defineFeature("poolatomic", (r) => {
  r.entity(ledgerEntity);
  r.projection({
    name: "ledger-log",
    source: "ledger",
    table: ledgerLogTable,
    apply: { "ledger.created": projectLedgerEvent, "ledger.updated": projectLedgerEvent },
  });
});

const { admin } = TestUsers;
const stack = setupTestStackForSuite(() => ({ features: [ledgerFeature], dbPoolMax: 10 }));
emptyStackBeforeEachTest(stack);
const ledgers = entityStore(stack, ledgerEntity);

const titles = async () => (await ledgers.rows()).map((row) => row["title"]).sort();

async function addAll(...newTitles: readonly string[]): Promise<readonly string[]> {
  const rows = newTitles.map((title) => ({ title, body: `body of ${title}` }));
  return (await written(ledgers.createMany(rows))).map(({ id }) => id);
}

describe("createMany and updateMany", () => {
  test("createMany writes a row and a created event with its origin per record", async () => {
    const created = await written(
      ledgers.createMany([{ title: "a" }, { title: "b" }, { title: "c" }]),
    );

    expect(created).toMatchObject(
      ["a", "b", "c"].map((title) => ({ isNew: true, data: { title, version: 1 } })),
    );
    expect(await titles()).toEqual(["a", "b", "c"]);
    const origin = { feature: expect.any(String), handler: expect.any(String) };
    expect(await ledgers.events()).toMatchObject(
      created.map(({ id }) => ({
        aggregateId: id,
        type: "ledger.created",
        version: 1,
        metadata: origin,
      })),
    );
  });

  test("updateMany updates every row; previous holds only the changed keys", async () => {
    const ids = await addAll("one", "two");

    const updated = await written(
      ledgers.updateMany(
        ids.map((id, index) => ({ id, version: 1, changes: { title: `renamed-${index}` } })),
      ),
    );

    expect(updated).toMatchObject([
      { data: { title: "renamed-0", version: 2 } },
      { data: { title: "renamed-1", version: 2 } },
    ]);
    const events = await ledgers.events({ type: "ledger.updated" });
    expect(
      events.map(({ aggregateId, version, payload: { changes, previous } }) => ({
        aggregateId,
        version,
        changes,
        previous,
      })),
    ).toEqual([
      {
        aggregateId: String(ids[0]),
        version: 2,
        changes: { title: "renamed-0" },
        previous: { title: "one" },
      },
      {
        aggregateId: String(ids[1]),
        version: 2,
        changes: { title: "renamed-1" },
        previous: { title: "two" },
      },
    ]);
  });

  test("one refused record refuses the whole batch and writes nothing", async () => {
    const [first, second] = await addAll("first", "second");
    const eventsBefore = await ledgers.events();

    const takenId = await refused(
      ledgers.createMany([{ title: "fresh-1" }, { id: first, title: "x" }, { title: "fresh-2" }]),
    );
    expect(takenId.code).toBe("version_conflict");

    const staleVersion = await refused(
      ledgers.updateMany([
        { id: String(first), version: 1, changes: { title: "first-new" } },
        { id: String(second), version: 7, changes: { title: "second-new" } },
      ]),
    );
    expect(staleVersion.code).toBe("version_conflict");
    expect(JSON.stringify(staleVersion)).toContain(String(second));

    await refused(
      ledgers.updateMany([
        { id: String(first), version: 1, changes: { title: "x" } },
        { id: String(first), version: 1, changes: { title: "y" } },
      ]),
    );

    expect(await titles()).toEqual(["first", "second"]);
    expect(await ledgers.events()).toEqual(eventsBefore);
  });
});

describe("appendMany", () => {
  const appendUpdates = (...streams: readonly (readonly [string, number])[]) =>
    appendMany(
      stack.db,
      streams.map(([aggregateId, expectedVersion]) => ({
        aggregateId,
        aggregateType: "ledger",
        tenantId: admin.tenantId,
        expectedVersion,
        type: "ledger.updated",
        payload: { changes: { title: "x" }, previous: {} },
        metadata: buildEventMetadata(admin),
      })),
    ).catch((error: unknown) => error);

  test("a stale version conflicts and writes none of the batch", async () => {
    const [stale, fine] = (await addAll("stale", "fine")).map(String);
    if (!stale || !fine) throw new Error("two ledgers expected");
    await written(ledgers.update({ id: stale, version: 1, changes: { title: "stale-v2" } }));

    const error = await appendUpdates([stale, 1], [fine, 1]);

    expect(error).toBeInstanceOf(VersionConflictError);
    expect(error).toMatchObject({ aggregateId: stale, currentVersion: 2 });
    expect(await ledgers.events({ aggregateId: fine })).toHaveLength(1);
  });

  test("an unknown stream conflicts at version 0", async () => {
    const error = await appendUpdates([generateId(), 3]);

    expect(error).toBeInstanceOf(VersionConflictError);
    expect(error).toMatchObject({ currentVersion: 0 });
    expect(await ledgers.events()).toEqual([]);
  });
});

describe("a write on a pool-bound db with a custom projection", () => {
  const onPool = () =>
    ledgers.as(admin, createProjectingTenantDb(stack.db, admin.tenantId, stack.registry));
  const addOnPool = async (title: string) => (await written(onPool().create({ title }))).id;
  const loggedTitles = async () =>
    (await selectMany(stack.db, ledgerLogTable)).map((row) => row["title"]).sort();
  const streamVersion = (id: string) => getStreamVersion(stack.db, id, admin.tenantId);

  test("create and update run the projection", async () => {
    const id = await addOnPool("ok");
    expect(await loggedTitles()).toEqual(["ok"]);

    await written(onPool().update({ id, version: 1, changes: { title: "ok-updated" } }));
    expect(await loggedTitles()).toEqual(["ok", "ok-updated"]);
  });

  test("a throwing projection on create leaves no event and no row", async () => {
    const headBefore = await selectEventsHeadId(stack.db);

    await expect(onPool().create({ title: EXPLODING_TITLE })).rejects.toThrow(
      "projection failed on purpose",
    );

    expect(await selectEventsHeadId(stack.db)).toBe(headBefore);
    expect(await ledgers.rows()).toEqual([]);
    expect(await loggedTitles()).toStrictEqual([]);
  });

  test("a throwing projection on update leaves stream and row unchanged", async () => {
    const id = await addOnPool("before");

    await expect(
      onPool().update({ id, version: 1, changes: { title: EXPLODING_TITLE } }),
    ).rejects.toThrow("projection failed on purpose");

    expect(await streamVersion(id)).toBe(1);
    expect(await titles()).toEqual(["before"]);
  });

  test("of concurrent updates on one version one wins, row and stream agree", async () => {
    const id = await addOnPool("start");
    const barrier = createBarrier({ expected: 4 });
    const waitForTheOthers = {
      preSave: async (changes: Record<string, unknown>) => {
        await barrier.arrive();
        return changes;
      },
    };

    const results = await Promise.all(
      ["w1", "w2", "w3", "w4"].map((title) =>
        onPool().update({ id, version: 1, changes: { title } }, waitForTheOthers),
      ),
    );

    expect(loserCodes(results)).toEqual(Array(3).fill("version_conflict"));
    expect(await ledgers.rows()).toMatchObject([{ version: await streamVersion(id) }]);
  });

  test("even without the optimistic lock, a writer in between is a version_conflict", async () => {
    const id = await addOnPool("start");
    const update = (title: string) => ({ id, version: 1, changes: { title } });

    const outer = onPool().update(update("outer"), {
      skipOptimisticLock: true,
      preSave: async (changes) => {
        await written(onPool().update(update("inner")));
        return changes;
      },
    });

    expect((await refused(outer)).code).toBe("version_conflict");
    expect(await streamVersion(id)).toBe(2);
    expect(await titles()).toEqual(["inner"]);
  });
});
