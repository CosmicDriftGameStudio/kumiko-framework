// Before a rebuild swaps the shadow over the live table it aborts when a live row has NO event in
// the source streams: no replay could bring such a ghost back, the swap would drop it silently.
// The guard asks for the existence of an event only. Live legitimately differs from a replay in
// shipped ways (blind-index erase, archived streams, backfill), and those rows all have an event.

import { expect, test } from "bun:test";
import { seedRow } from "@cosmicdrift/kumiko-testing/helpers";
import { createEntity, defineFeature } from "../../engine/index.ts";
import { createRegistry } from "../../engine/registry.ts";
import { archivedStreamsTable, archiveStream } from "../../event-store/archive.ts";
import { rebuildProjection } from "../../pipeline/index.ts";
import { projectionStateTable } from "../../pipeline/projection-state.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import { asRawClient } from "../query.ts";
import { dbStage, entityStore, plainText, requiredText } from "./db-stage.ts";

const { admin } = TestUsers;
const userEntity = createEntity({
  name: "user",
  table: "read_unreachable_users",
  fields: { email: requiredText, firstName: plainText },
  softDelete: true,
});
const registry = createRegistry([
  defineFeature("unreachable", (r) => {
    r.entity(userEntity);
  }),
]);
const stage = dbStage({
  entities: [userEntity],
  tables: [projectionStateTable, archivedStreamsTable],
});
const users = entityStore(stage, userEntity);
const alice = { email: "a@test.de", firstName: "Alice" };

const rebuild = () =>
  rebuildProjection("unreachable:projection:user-entity", { db: stage.db, registry });
const byEmail = async () =>
  (await users.rows()).toSorted((a, b) => String(a["email"]).localeCompare(String(b["email"])));
const driftFirstNames = () =>
  asRawClient(stage.db).unsafe(`UPDATE read_unreachable_users SET first_name = 'DirectWrite'`);

test("rows of the executor rebuild to themselves", async () => {
  await users.add(alice);
  await users.add({ email: "b@test.de", firstName: "Bob" });
  const before = await byEmail();

  expect(await rebuild()).toMatchObject({ eventsProcessed: 2, columnDriftCount: 0 });
  expect(await byEmail()).toEqual(before);
});

test("a ghost row aborts the rebuild and stays with the live rows", async () => {
  await users.add(alice);
  const [live] = await users.rows();
  await seedRow(
    stage.db,
    users.table,
    { ...live, id: crypto.randomUUID(), email: "ghost@test.de" },
    { projectionOnly: "fixture plants a projection row without its event" },
  );
  const before = await byEmail();
  expect(before).toMatchObject([alice, { email: "ghost@test.de" }]);

  await expect(rebuild()).rejects.toThrow(
    // Exact count below the truncation limit, no misleading "+" suffix.
    /^projection-rebuild ".*": 1 live rows in ".*" have no\s+event in the projection's source streams/,
  );
  expect(await byEmail()).toEqual(before);
});

test("a column written past the events is reported as drift and healed", async () => {
  await users.add(alice);
  await driftFirstNames();

  expect((await rebuild()).columnDriftCount).toBe(1);
  expect(await users.rows()).toMatchObject([alice]);
});

test("the drift count is the true total, not the 20 sampled rows", async () => {
  await Promise.all(Array.from({ length: 21 }, (_, i) => users.add({ email: `u${i}@test.de` })));
  await driftFirstNames();

  expect((await rebuild()).columnDriftCount).toBe(21);
});

test("an archived stream has its event, so its row goes without complaint", async () => {
  const aggregateId = await users.add(alice);
  const { tenantId, id: archivedBy } = admin;
  await archiveStream(stage.db, { tenantId, aggregateId, aggregateType: "user", archivedBy });

  expect((await rebuild()).eventsProcessed).toBe(0);
  expect(await users.rows()).toEqual([]);
});
