// Live==Rebuild equivalence of the implicit projection every r.entity gets: replaying the event log
// must end in exactly the table the executor wrote. Without this, a change to the executor's live
// write that forgets applyEntityEvent stays unnoticed until the first rebuild in production.

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  resetBlindIndexKeyForTests,
  resetPiiSubjectKmsForTests,
} from "@cosmicdrift/kumiko-testing/helpers";
import {
  computeBlindIndex,
  configureBlindIndexKey,
  configurePiiSubjectKms,
  decodeBlindIndexKey,
  decryptPiiFieldValues,
  InMemoryKmsAdapter,
  isPiiCiphertext,
} from "../../crypto/index.ts";
import {
  createBooleanField,
  createEntity,
  createTextField,
  defineFeature,
} from "../../engine/index.ts";
import { createRegistry } from "../../engine/registry.ts";
import { append } from "../../event-store/index.ts";
import { rebuildProjection } from "../../pipeline/index.ts";
import { projectionStateTable } from "../../pipeline/projection-state.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import { generateId } from "../../utils/index.ts";
import { asRawClient } from "../query.ts";
import { tableToMeta } from "../table-push.ts";
import { dbStage, entityStore, plainText, requiredText, written } from "./db-stage.ts";

const userEntity = createEntity({
  name: "user",
  fields: {
    email: requiredText,
    firstName: plainText,
    isEnabled: createBooleanField({ default: true }),
  },
  softDelete: true,
});
const keyholderEntity = createEntity({
  name: "keyholder",
  fields: { email: requiredText, apiKey: createTextField({ personal: "self", find: "exact" }) },
});

const registry = createRegistry([
  defineFeature("implicit", (r) => {
    r.entity(userEntity);
    r.entity(keyholderEntity);
  }),
]);
const stage = dbStage({ entities: [userEntity, keyholderEntity], tables: [projectionStateTable] });
const users = entityStore(stage, userEntity);
const keyholders = entityStore(stage, keyholderEntity);
const { admin } = TestUsers;

const rebuild = (entityName: string) =>
  rebuildProjection(`implicit:projection:${entityName}-entity`, { db: stage.db, registry });

test("four lifecycles rebuild to the rows the live writes left", async () => {
  const byEmail = async () =>
    (await users.rows()).toSorted((a, b) => String(a["email"]).localeCompare(String(b["email"])));

  const updated = await users.add({ email: "a@test.de", firstName: "Alice" });
  await written(users.update({ id: updated, version: 1, changes: { firstName: "Alice Updated" } }));
  const deleted = await users.add({ email: "b@test.de", firstName: "Bob" });
  await written(users.update({ id: deleted, version: 1, changes: { isEnabled: false } }));
  await written(users.delete({ id: deleted }));
  await written(
    users.update(
      { id: deleted, version: 3, changes: { firstName: "Bob Moved" } },
      { includeDeleted: true },
    ),
  );
  const restored = await users.add({ email: "c@test.de", firstName: "Carol" });
  await written(users.delete({ id: restored }));
  await written(users.restore({ id: restored }));
  await users.add({ email: "d@test.de", firstName: "Dave" });

  const live = await byEmail();
  expect(live).toMatchObject([
    { id: updated, firstName: "Alice Updated", version: 2, isDeleted: false },
    { id: deleted, firstName: "Bob Moved", isEnabled: false, version: 4, isDeleted: true },
    { id: restored, firstName: "Carol", version: 3, isDeleted: false },
    { email: "d@test.de", firstName: "Dave", version: 1, isDeleted: false },
  ]);

  // 4 creates + 3 updates + 2 deletes + 1 restore.
  expect((await rebuild("user")).eventsProcessed).toBe(10);
  expect(await byEmail()).toEqual(live);
});

// The deleted event says whether the row went for good, so a rebuild does not depend on today's
// softDelete flag; events from before the flag count as soft deletes.
test("a live soft delete stores hard: false", async () => {
  const id = await users.add({ email: "soft@test.de" });
  await written(users.delete({ id }));

  expect(await users.events({ type: "user.deleted" })).toMatchObject([
    { aggregateId: id, payload: { hard: false } },
  ]);
});

test.each([
  ["removes the row of a deleted event with hard: true", { hard: true }, []],
  ["keeps a trash row for a deleted event without the flag", {}, [{ isDeleted: true }]],
])("a rebuild %s", async (_, flag, rows) => {
  const aggregateId = generateId();
  const history = [
    { type: "user.created", payload: { email: "gone@test.de" } },
    { type: "user.deleted", payload: { previous: {}, ...flag } },
  ];
  for (const [expectedVersion, event] of history.entries()) {
    await append(stage.db, {
      ...event,
      aggregateId,
      aggregateType: "user",
      tenantId: admin.tenantId,
      expectedVersion,
      metadata: { userId: admin.id },
    });
  }

  await rebuild("user");

  const kept = await users.rows();
  expect(kept).toHaveLength(rows.length);
  expect(kept).toMatchObject(rows);
});

test("the implicit projection applies the automatic verbs, restored only with softDelete", () => {
  const projectionOf = (entityName: string) => {
    const projection = registry.getAllProjections().get(`implicit:projection:${entityName}-entity`);
    return { source: projection?.source, verbs: Object.keys(projection?.apply ?? {}).toSorted() };
  };
  const verbsOf = (entityName: string, verbs: readonly string[]) => ({
    source: entityName,
    verbs: verbs.map((verb) => `${entityName}.${verb}`),
  });

  expect(projectionOf("user")).toEqual(
    verbsOf("user", ["created", "deleted", "forgotten", "restored", "updated"]),
  );
  expect(projectionOf("keyholder")).toEqual(
    verbsOf("keyholder", ["created", "deleted", "forgotten", "updated"]),
  );
});

// The log stores the ciphertext of the table, so equivalence covers sensitive columns and the
// blind index too. The one legitimate divergence is crypto-shredding.
describe("sensitive fields", () => {
  const INDEX_KEY = Buffer.alloc(32, 9).toString("base64");
  const indexOf = (value: string) => computeBlindIndex(decodeBlindIndexKey(INDEX_KEY), value);
  let kms: InMemoryKmsAdapter;
  // Only raw SQL shows the index column, the table object does not declare it.
  const storedRows = async () => [
    ...(await asRawClient(stage.db).unsafe<Record<string, unknown>>(
      `SELECT * FROM ${tableToMeta(keyholders.table).tableName}`,
    )),
  ];

  beforeEach(() => {
    kms = new InMemoryKmsAdapter();
    configurePiiSubjectKms(kms);
    configureBlindIndexKey(INDEX_KEY);
  });
  afterEach(() => {
    resetPiiSubjectKmsForTests();
    resetBlindIndexKeyForTests();
  });

  test("ciphertext and blind index are copied byte for byte from the event", async () => {
    await keyholders.add({ email: "x@test.de", apiKey: "secret-token-abc" });

    const live = await storedRows();
    const apiKey = live[0]?.["api_key"];
    expect(isPiiCiphertext(apiKey)).toBe(true);
    expect(live).toMatchObject([{ email: "x@test.de", api_key_bidx: indexOf("secret-token-abc") }]);
    const [event] = await keyholders.events();
    expect(event?.payload).toMatchObject({ email: "x@test.de", apiKey });
    expect(JSON.stringify(event?.payload)).not.toContain("secret-token-abc");

    await rebuild("keyholder");

    expect(await storedRows()).toEqual(live);
  });

  test("an update keeps the subject's key, so old event ciphertext stays readable", async () => {
    const id = await keyholders.add({ email: "y@test.de", apiKey: "first-secret" });
    await written(keyholders.update({ id, version: 1, changes: { apiKey: "second-secret" } }));

    const [created] = await keyholders.events();
    const stored = { apiKey: created?.payload["apiKey"] };
    expect(isPiiCiphertext(stored.apiKey)).toBe(true);
    expect(await decryptPiiFieldValues(stored, ["apiKey"], kms, { requestId: "test" })).toEqual({
      apiKey: "first-secret",
    });

    // Recomputing the index decrypts both ciphertexts: a rotated key fails here.
    await rebuild("keyholder");
    expect(await storedRows()).toMatchObject([{ api_key_bidx: indexOf("second-secret") }]);
  });

  test("after the key is erased a rebuild drops the index and keeps unreadable bytes", async () => {
    const id = await keyholders.add({ email: "z@test.de", apiKey: "gone-after-forget" });
    const [live] = await storedRows();
    await kms.eraseKey({ kind: "user", userId: id });

    await rebuild("keyholder");

    expect(isPiiCiphertext(live?.["api_key"])).toBe(true);
    expect(await storedRows()).toEqual([{ ...live, api_key_bidx: null }]);
  });
});
