// One event whose apply throws must not cost the whole rebuild: with skipApplyErrors it is set
// aside in kumiko_rebuild_dead_letters and can be replayed after the fix. Without it, it fails.

import { beforeEach, describe, expect, test } from "bun:test";
import * as z from "zod";
import { EncryptionUnavailableError } from "../../crypto/index.ts";
import type { DbTx } from "../../db/connection.ts";
import { table as pgTable, text, uuid } from "../../db/dialect.ts";
import { asRawClient, insertOne } from "../../db/query.ts";
import { createEntity, defineApply, defineFeature } from "../../engine/index.ts";
import { appendMany } from "../../event-store/append-many.ts";
import type { StoredEvent } from "../../event-store/index.ts";
import {
  listRebuildDeadLetters,
  replayRebuildDeadLetter,
} from "../../event-store/rebuild-dead-letter.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import { generateId } from "../../utils/index.ts";
import { getProjectionState } from "../projection-progress.ts";
import { pipelineStage, plainText } from "./pipeline-stage.ts";

const POISON_JS = "poison-js";
const POISON_SQL = "poison-sql";
const POISON_KMS = "poison-kms";
let poisonous = true;

const namesTable = (name: string) =>
  pgTable(name, {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    name: text("name").notNull(),
  });
const itemNamesTable = namesTable("read_poison_item_names");
const notedNamesTable = namesTable("read_poison_noted_names");

const insertName =
  (table: typeof itemNamesTable) =>
  async ({ payload, aggregateId: id, tenantId }: StoredEvent, tx: DbTx): Promise<void> => {
    const name = String(payload["name"]);
    if (poisonous && name === POISON_JS) throw new Error("intentional js poison");
    if (poisonous && name === POISON_KMS) throw new EncryptionUnavailableError();
    // A statement that fails: without the savepoint every later apply would fail with it.
    if (poisonous && name === POISON_SQL) await asRawClient(tx).unsafe(`SELECT 'poison'::uuid`);
    await insertOne(tx, table, { id, tenantId, name });
  };

const feature = defineFeature("poisoned", (r) => {
  r.entity(createEntity({ name: "item", table: "read_poison_items", fields: { name: plainText } }));
  r.projection({
    name: "items",
    source: "item",
    table: itemNamesTable,
    apply: {
      "item.created": defineApply(insertName(itemNamesTable)),
      "item.updated": defineApply(async () => {}),
    },
  });
  const noted = r.defineEvent("noted", z.object({ name: z.string() }), { piiFields: "none" });
  r.multiStreamProjection({
    name: "noted",
    table: notedNamesTable,
    errorMode: { rebuild: { skipApplyErrors: true } },
    apply: { [noted.name]: insertName(notedNamesTable) },
  });
});

const ITEMS = "poisoned:projection:items";
const quarantine = { errorPolicy: { skipApplyErrors: true } };

const stage = pipelineStage({ features: [feature] });
const recordItem = (name: string, aggregateId = generateId()) =>
  stage.append("item.created", { aggregateId, payload: { name } });
const namesIn = async (table: typeof itemNamesTable) =>
  (await stage.rows<{ name: string }>(table)).map(({ name }) => name).toSorted();
const letters = (projectionName = ITEMS) => listRebuildDeadLetters(stage.db, { projectionName });
const replay = (id: bigint, options?: { force: true }) =>
  replayRebuildDeadLetter(stage.db, stage.stack.registry, id, options);

async function onlyLetterAfterRebuild() {
  await stage.rebuild(ITEMS, quarantine);
  const [letter, ...others] = await letters();
  if (letter === undefined) throw new Error("no dead letter was recorded");
  expect(others).toEqual([]);
  return letter;
}

beforeEach(async () => {
  poisonous = true;
  await asRawClient(stage.db).unsafe(`DROP TABLE IF EXISTS kumiko_rebuild_dead_letters`);
});

test("without skipApplyErrors a throwing apply fails the rebuild and records nothing", async () => {
  for (const name of ["good-1", POISON_JS, "good-2"]) await recordItem(name);

  await expect(stage.rebuild(ITEMS)).rejects.toThrow("intentional js poison");
  expect((await getProjectionState(stage.db, ITEMS))?.status).toBe("failed");
  const [deadLetters] = await asRawClient(stage.db).unsafe<{ table: string | null }>(
    `SELECT to_regclass('public.kumiko_rebuild_dead_letters') AS "table"`,
  );
  expect(deadLetters?.table).toBeNull();
});

describe("with skipApplyErrors", () => {
  test.each([
    {
      projection: "single-stream, set for the run",
      name: ITEMS,
      type: "item.created",
      options: quarantine,
      table: itemNamesTable,
      stateOf: () => getProjectionState(stage.db, ITEMS),
    },
    {
      projection: "multi-stream, set in its definition",
      name: "poisoned:projection:noted",
      type: "poisoned:event:noted",
      options: {},
      table: notedNamesTable,
      stateOf: () => stage.stateOf({ name: "poisoned:projection:noted" }),
    },
  ])("poisoned events are set aside, the others replayed: $projection", async (row) => {
    for (const name of ["good-1", POISON_JS, POISON_SQL, "good-2"]) {
      await stage.append(row.type, { payload: { name } });
    }

    const result = await stage.rebuild(row.name, row.options);
    expect(result).toMatchObject({ eventsSkipped: 2, eventsProcessed: 4 });
    expect(await namesIn(row.table)).toEqual(["good-1", "good-2"]);
    const { lastProcessedEventId } = result;
    expect(await row.stateOf()).toMatchObject({ status: "idle", lastProcessedEventId });

    const recorded = (await letters(row.name)).toSorted((a, b) =>
      a.errorMessage.localeCompare(b.errorMessage),
    );
    const aggregateType = row.type.replace(/[.:].*/, "");
    expect(recorded).toMatchObject([
      { eventType: row.type, aggregateType, errorMessage: "intentional js poison" },
      {
        eventType: row.type,
        aggregateType,
        errorMessage: expect.stringContaining('invalid input syntax for type uuid: "poison"'),
      },
    ]);
  });

  test("a run without poison skips nothing and records nothing", async () => {
    await recordItem("good-1");
    await recordItem("good-2");
    expect((await stage.rebuild(ITEMS, quarantine)).eventsSkipped).toBe(0);
    expect(await namesIn(itemNamesTable)).toEqual(["good-1", "good-2"]);
    expect(await letters()).toEqual([]);
  });

  test("an outage of the key store still fails the rebuild", async () => {
    await recordItem("good-1");
    await recordItem(POISON_KMS);

    await expect(stage.rebuild(ITEMS, quarantine)).rejects.toThrow(
      "the PII key store is unavailable",
    );
    expect((await getProjectionState(stage.db, ITEMS))?.status).toBe("failed");
    expect(await letters()).toEqual([]);
  });

  test("thousands of poisoned events are recorded in full", async () => {
    const poisonCount = 2500;
    const { tenantId, id: userId } = TestUsers.admin;
    await appendMany(
      stage.db,
      Array.from({ length: poisonCount }, () => ({
        aggregateId: generateId(),
        aggregateType: "item",
        tenantId,
        expectedVersion: 0,
        type: "item.created",
        payload: { name: POISON_JS },
        metadata: { userId },
      })),
    );

    expect((await stage.rebuild(ITEMS, quarantine)).eventsSkipped).toBe(poisonCount);
    const options = { projectionName: ITEMS, limit: poisonCount + 1 };
    expect(await listRebuildDeadLetters(stage.db, options)).toHaveLength(poisonCount);
  });
});

describe("replaying a dead letter", () => {
  test("keeps it while the apply still throws and removes it after the fix", async () => {
    await recordItem("good-1");
    await recordItem(POISON_JS);
    const { id } = await onlyLetterAfterRebuild();
    expect(await namesIn(itemNamesTable)).toEqual(["good-1"]);

    expect(await replay(id)).toEqual({ ok: false, error: "intentional js poison" });
    expect(await letters()).toHaveLength(1);

    poisonous = false;
    expect(await replay(id)).toEqual({ ok: true });
    expect(await letters()).toEqual([]);
    expect(await namesIn(itemNamesTable)).toEqual(["good-1", POISON_JS]);
    expect(await replay(id)).toMatchObject({ ok: false });
  });

  test("is refused while the projection has later events of it, unless forced", async () => {
    const { aggregateId } = await recordItem(POISON_JS);
    await stage.append("item.updated", { aggregateId, expectedVersion: 1 });
    const { id } = await onlyLetterAfterRebuild();
    poisonous = false;

    const { ok, ...reason } = await replay(id);
    expect(ok).toBe(false);
    expect(Bun.inspect(reason)).toContain("Full rebuild needed");
    expect(Bun.inspect(reason)).toContain(ITEMS);
    expect(await letters()).toHaveLength(1);

    expect(await replay(id, { force: true })).toEqual({ ok: true });
    expect(await letters()).toEqual([]);
  });
});
