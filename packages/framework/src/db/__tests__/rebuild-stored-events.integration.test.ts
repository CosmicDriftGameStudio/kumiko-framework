// A rebuild meets every event ever stored: with fields that are gone, in forms of older releases,
// more precise than the column. It has to end in the row a live write leaves.

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { resetPiiSubjectKmsForTests } from "@cosmicdrift/kumiko-testing/helpers";
import {
  configurePiiSubjectKms,
  encryptPiiValueForSubject,
  InMemoryKmsAdapter,
} from "../../crypto/index.ts";
import {
  createEntity,
  createFileField,
  createMoneyField,
  createTimestampField,
  defineFeature,
} from "../../engine/index.ts";
import { createRegistry } from "../../engine/registry.ts";
import { append } from "../../event-store/index.ts";
import { rebuildProjection } from "../../pipeline/index.ts";
import { projectionStateTable } from "../../pipeline/projection-state.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import { generateId } from "../../utils/index.ts";
import { asRawClient } from "../query.ts";
import { dbStage, entityStore, plainText, requiredText, written } from "./db-stage.ts";

const { admin } = TestUsers;
const note = createEntity({ name: "note", fields: { title: requiredText } });
const document = createEntity({
  name: "document",
  fields: { attachment: createFileField({ personal: "self" }) },
});
const delivery = createEntity({
  name: "delivery",
  table: "read_deliveries",
  fields: { name: plainText, lastDeliveryAt: createTimestampField({}) },
});
const deposit = createEntity({
  name: "deposit",
  fields: { label: plainText, amount: createMoneyField({}) },
});
const entities = [note, document, delivery, deposit];

const registry = createRegistry([
  defineFeature("stored", (r) => {
    for (const entity of entities) r.entity(entity);
  }),
]);
const stage = dbStage({ entities, tables: [projectionStateTable] });

const rebuild = (entityName: string) =>
  rebuildProjection(`stored:projection:${entityName}-entity`, { db: stage.db, registry });

/** Stores a created event and, with `changes`, an updated one, as an older release wrote them. */
async function storeEvents(
  aggregateType: string,
  aggregateId: string,
  created: Record<string, unknown>,
  changes?: Record<string, unknown>,
) {
  const stream = { aggregateId, aggregateType, tenantId: admin.tenantId };
  const metadata = { userId: admin.id };
  await append(stage.db, {
    ...stream,
    expectedVersion: 0,
    type: `${aggregateType}.created`,
    payload: created,
    metadata,
  });
  if (!changes) return;
  await append(stage.db, {
    ...stream,
    expectedVersion: 1,
    type: `${aggregateType}.updated`,
    payload: { changes, previous: created },
    metadata,
  });
}

describe("a field the entity no longer has", () => {
  const notes = entityStore(stage, note);

  test.each([
    ["next to a field that stayed", { title: "new", legacyNote: "gone" }, "new"],
    ["as the only change", { legacyNote: "gone" }, "old"],
  ])("is skipped %s, and the row takes live updates", async (_, changes, title) => {
    const id = generateId();
    await storeEvents("note", id, { title: "old", legacyNote: "legacy" }, changes);

    expect((await rebuild("note")).eventsProcessed).toBe(2);
    expect(await notes.rows()).toMatchObject([{ id, title, version: 2 }]);

    await written(notes.update({ id, version: 2, changes: { title: "live" } }));
    expect(await notes.rows()).toMatchObject([{ id, title: "live", version: 3 }]);
  });
});

// An old backfill encrypted file fields too, but their column is a uuid.
describe("a file field whose event holds ciphertext", () => {
  const FIRST_FILE = "11111111-1111-4111-8111-111111111111";
  const SECOND_FILE = "22222222-2222-4222-8222-222222222222";
  const documents = entityStore(stage, document);
  let kms: InMemoryKmsAdapter;
  beforeEach(() => {
    kms = new InMemoryKmsAdapter();
    configurePiiSubjectKms(kms);
  });
  afterEach(() => resetPiiSubjectKmsForTests());

  const attached = async (userId: string, fileId: string) => ({
    attachment: await encryptPiiValueForSubject(
      kms,
      { kind: "user", userId },
      fileId,
      { requestId: "test" },
      "attachment",
    ),
  });

  test("gets the plain file id back, or null once the key is erased", async () => {
    const [created, updated, erased] = [generateId(), generateId(), generateId()];
    await storeEvents("document", created, await attached(created, FIRST_FILE));
    await storeEvents(
      "document",
      updated,
      await attached(updated, FIRST_FILE),
      await attached(updated, SECOND_FILE),
    );
    await storeEvents("document", erased, await attached(erased, FIRST_FILE));
    await kms.eraseKey({ kind: "user", userId: erased });

    await rebuild("document");

    const files = (await documents.rows()).map(({ id, attachment }) => [id, attachment]);
    expect(Object.fromEntries(files)).toEqual({
      [created]: FIRST_FILE,
      [updated]: SECOND_FILE,
      [erased]: null,
    });
  });

  test("names the missing keys instead of failing on the uuid", async () => {
    const id = generateId();
    await storeEvents("document", id, await attached(id, FIRST_FILE));
    resetPiiSubjectKmsForTests();

    await expect(rebuild("document")).rejects.toThrow(/no subject KMS is configured/);
  });
});

// The event keeps the microseconds of an instant, the live write stores milliseconds.
test("an instant with microseconds rebuilds to the stored milliseconds", async () => {
  const deliveries = entityStore(stage, delivery);
  const storedTimes = () =>
    asRawClient(stage.db).unsafe<{ at: string }>(
      `SELECT last_delivery_at::text AS at FROM read_deliveries`,
    );
  const id = await deliveries.add({ name: "hook" });
  const lastDeliveryAt = Temporal.Instant.from("2026-10-24T17:13:19.104362Z");
  await written(deliveries.update({ id, version: 1, changes: { lastDeliveryAt } }));
  const [live] = await storedTimes();
  expect(live?.at).toContain("17:13:19.104+00");

  expect((await rebuild("delivery")).columnDriftCount).toBe(0);

  expect(await storedTimes()).toEqual([{ at: String(live?.at) }]);
});

// Older releases already converted to minor units and stored the two columns.
test("money in the flat form of older releases is not scaled again", async () => {
  const id = generateId();
  await storeEvents("deposit", id, { label: "Kaution", amount: 45000, amountCurrency: "EUR" });

  expect((await rebuild("deposit")).columnDriftCount).toBe(0);

  expect(await entityStore(stage, deposit).detail({ id })).toMatchObject({
    label: "Kaution",
    amount: { amount: 45000, currency: "EUR" },
  });
});
