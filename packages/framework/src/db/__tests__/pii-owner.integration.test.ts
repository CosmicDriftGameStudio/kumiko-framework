// Personal fields follow the row's current owner, and `whenAbsent` names the key of a row without
// one: a value stored under the wrong key survives the forget of its owner or dies with a stranger.

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import {
  createTestEnvelopeCipher,
  emptyStackBeforeEachTest,
  resetBlindIndexKeyForTests,
  resetPiiSubjectKmsForTests,
  setupTestStackForSuite,
} from "@cosmicdrift/kumiko-testing/helpers";
import {
  configureBlindIndexKey,
  configurePiiSubjectKms,
  isPiiCiphertext,
  subjectIdToKey,
} from "../../crypto/index.ts";
import {
  decryptPiiValueForSubject,
  PII_ERASED_SENTINEL,
  piiCiphertextSubject,
} from "../../crypto/pii-field-encryption.ts";
import { createEntity, createTextField, defineFeature } from "../../engine/index.ts";
import { append } from "../../event-store/index.ts";
import { runPiiEventBackfill } from "../../migrations/pii-event-backfill.ts";
import { rebuildProjection } from "../../pipeline/index.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import { generateId } from "../../utils/index.ts";
import {
  configureEntityFieldEncryption,
  resetEntityFieldEncryptionCacheForTests,
} from "../entity-field-encryption.ts";
import { backfillEventPiiEncryption } from "../queries/backfill-pii.ts";
import { asRawClient } from "../query.ts";
import { CountingKmsAdapter } from "./counting-kms-adapter.ts";
import { entityStore, plainText } from "./db-stage.ts";

const { admin } = TestUsers;
const OWNER = generateId();
const NEXT_OWNER = generateId();

const ownerId = createTextField({ personal: "ref" });
const orTenant = { of: "ownerId", whenAbsent: "tenant" } as const;
const orRecord = { of: "ownerId", whenAbsent: "self" } as const;
const nameOrTenant = createTextField({ personal: orTenant, find: "none" });
const nameOrRecord = createTextField({ personal: orRecord, find: "none" });
const sealedName = createTextField({ personal: orTenant, encrypted: true, find: "none" });

const item = createEntity({
  name: "item",
  fields: { ownerId, name: nameOrTenant, note: plainText },
});
const slip = createEntity({
  name: "slip",
  fields: { ownerId, name: nameOrRecord, note: nameOrTenant },
});
const secret = createEntity({ name: "secret", fields: { ownerId, name: sealedName } });

const feature = defineFeature("owned", (r) => {
  const access = { roles: ["Admin"] };
  for (const entity of [item, slip, secret]) {
    r.entity(entity);
    r.crud(entity, { write: { access }, read: { access } });
  }
});

beforeAll(() => configureEntityFieldEncryption(createTestEnvelopeCipher()));
afterAll(() => resetEntityFieldEncryptionCacheForTests());
const stack = setupTestStackForSuite(() => ({ features: [feature] }));
emptyStackBeforeEachTest(stack);

let kms: CountingKmsAdapter;
beforeEach(() => {
  kms = new CountingKmsAdapter();
  configurePiiSubjectKms(kms);
});
afterEach(() => {
  resetPiiSubjectKmsForTests();
  resetBlindIndexKeyForTests();
});
const forgetOwner = () => kms.eraseKey({ kind: "user", userId: OWNER });

type Values = Record<string, unknown>;
const recordOf = (value: unknown): Values =>
  typeof value === "object" && value !== null ? { ...value } : {};

/** Whose key a stored value is under, "plaintext", or "none" without a value. */
function keyOf(value: unknown): string {
  if (value === undefined || value === null) return "none";
  if (!isPiiCiphertext(value)) return "plaintext";
  const key = subjectIdToKey(piiCiphertextSubject(value));
  const names = new Map([
    [`tenant:${admin.tenantId}`, "tenant"],
    [`user:${OWNER}`, "owner"],
    [`user:${NEXT_OWNER}`, "next owner"],
  ]);
  return names.get(key) ?? key;
}

/** One entity over HTTP, plus a view of what the database stores for a record of it. */
function recordsOf(entity: typeof item | typeof slip | typeof secret) {
  const kind = String(entity.name);
  const { rows, events } = entityStore(stack, entity);
  const read = (id: string) =>
    stack.http.queryOk<Values>(`owned:query:${kind}:detail`, { id }, admin);
  async function write(verb: string, id: string, changes?: Values) {
    const { version } = await read(id);
    await stack.http.writeOk(`owned:write:${kind}:${verb}`, { id, version, changes }, admin);
  }
  async function stored(id: string) {
    const [row] = await rows({ id });
    const history = await events({ aggregateId: id });
    const last = history.at(-1)?.payload;
    return {
      row: recordOf(row),
      created: recordOf(history[0]?.payload),
      changes: recordOf(last?.["changes"]),
      previous: recordOf(last?.["previous"]),
    };
  }
  return {
    read,
    stored,
    create: async (values: Values) =>
      (await stack.http.writeOk<{ id: string }>(`owned:write:${kind}:create`, values, admin)).id,
    update: (id: string, changes: Values) => write("update", id, changes),
    delete: (id: string) => write("delete", id),
    /** Keys of the name in the created event, the last changes and previous, and the row. */
    keys: async (id: string) => {
      const { created, changes, previous, row } = await stored(id);
      return [created, changes, previous, row].map(({ name }) =>
        keyOf(name).replace(`record:${kind}:${id}`, "record"),
      );
    },
    rebuild: () => {
      const { db, registry } = stack;
      return rebuildProjection(`owned:projection:${kind}-entity`, { db, registry });
    },
  };
}
const items = recordsOf(item);
const slips = recordsOf(slip);
const secrets = recordsOf(secret);

/** A row without an owner that was stored in plaintext, before the subject keys were on. */
async function plaintextEraItem(): Promise<string> {
  resetPiiSubjectKmsForTests();
  const id = await items.create({ name: "plain name" });
  configurePiiSubjectKms(kms);
  return id;
}

describe("a row that gets, changes or loses its owner", () => {
  const owned = { ownerId: OWNER };
  // Keys of the created event, changes, previous and row. Only the created event keeps its first
  // key: it is immutable. Clearing the owner alone leaves the name where it was. The previous
  // carries only what changed or moved to another key.
  test.each([
    {
      move: "an owner is set",
      records: items,
      before: {},
      changes: owned,
      keys: ["tenant", "owner", "owner", "owner"],
      previousFields: ["name", "ownerId"],
      name: "Alice",
      afterForget: PII_ERASED_SENTINEL,
    },
    {
      move: "an owner is set on a row under its own record key",
      records: slips,
      before: {},
      changes: owned,
      keys: ["record", "owner", "owner", "owner"],
      previousFields: ["name", "note", "ownerId"],
      name: "Alice",
      afterForget: PII_ERASED_SENTINEL,
    },
    {
      move: "the owner changes",
      records: items,
      before: owned,
      changes: { ownerId: NEXT_OWNER },
      keys: ["owner", "next owner", "owner", "next owner"],
      previousFields: ["name", "ownerId"],
      name: "Alice",
      afterForget: "Alice",
    },
    {
      move: "the owner is cleared",
      records: items,
      before: owned,
      changes: { ownerId: null },
      keys: ["owner", "none", "none", "owner"],
      previousFields: ["ownerId"],
      name: "Alice",
      afterForget: PII_ERASED_SENTINEL,
    },
    {
      move: "the owner is cleared together with a new name",
      records: items,
      before: owned,
      changes: { ownerId: null, name: "anonymous" },
      keys: ["owner", "tenant", "owner", "tenant"],
      previousFields: ["name", "ownerId"],
      name: "anonymous",
      afterForget: "anonymous",
    },
    {
      move: "only another field changes",
      records: items,
      before: owned,
      changes: { note: "plain" },
      keys: ["owner", "none", "none", "owner"],
      previousFields: ["note"],
      name: "Alice",
      afterForget: PII_ERASED_SENTINEL,
    },
    {
      move: "a row under its own record key is renamed",
      records: slips,
      before: {},
      changes: { name: "renamed" },
      keys: ["record", "record", "record", "record"],
      previousFields: ["name"],
      name: "renamed",
      afterForget: "renamed",
    },
  ])("$move", async ({ records, before, changes, keys, previousFields, name, afterForget }) => {
    const id = await records.create({ name: "Alice", note: "untouched", ...before });
    await records.update(id, changes);

    expect(await records.keys(id)).toEqual([...keys]);
    expect(await records.read(id)).toMatchObject({ name });

    const live = await records.stored(id);
    expect(Object.keys(live.previous).sort()).toEqual([...previousFields]);
    await records.rebuild();
    expect(await records.stored(id)).toEqual(live);

    await forgetOwner();
    expect(await records.read(id)).toMatchObject({ name: afterForget });
  });

  test("after the backfill, forgetting the owner leaves no readable copy", async () => {
    const id = await items.create({ name: "Alice" });
    await items.update(id, { ownerId: OWNER });

    const result = await backfillEventPiiEncryption(stack.db, stack.registry, {
      resolveOwnerFromProjection: true,
      rekeyTenantKeyedOwnerFields: true,
    });
    expect(result.failures).toEqual([]);
    await items.rebuild();
    expect(await items.keys(id)).toEqual(["owner", "owner", "owner", "owner"]);

    await forgetOwner();
    const readable = Object.values(await items.stored(id)).map(({ name }) =>
      decryptPiiValueForSubject(kms, String(name), { requestId: "test" }, "name"),
    );
    expect(await Promise.all(readable)).toEqual(Array(4).fill(PII_ERASED_SENTINEL));
  });

  test("a field that is also encrypted moves in its envelope and reads back", async () => {
    const id = await secrets.create({ name: "s3cret", ownerId: OWNER });
    await secrets.update(id, { ownerId: NEXT_OWNER });

    const { row } = await secrets.stored(id);
    expect(keyOf(row["name"])).toBe("next owner");
    const inside = await decryptPiiValueForSubject(
      kms,
      String(row["name"]),
      { requestId: "test" },
      "name",
    );
    expect(inside).not.toBe("s3cret");
    expect(inside).not.toBe(PII_ERASED_SENTINEL);

    await forgetOwner();
    expect(await secrets.read(id)).toMatchObject({ name: "s3cret" });
  });
});

test("fields of one row without an owner go under the record and the tenant key", async () => {
  const id = await slips.create({ name: "slip name", note: "slip note" });

  const { created } = await slips.stored(id);
  expect(keyOf(created["name"])).toBe(`record:slip:${id}`);
  expect(keyOf(created["note"])).toBe("tenant");
  expect(await slips.read(id)).toMatchObject({ name: "slip name", note: "slip note" });
});

test("a row created with an owner is under the owner's key, not its own", async () => {
  const id = await slips.create({ ownerId: OWNER, name: "owned name" });

  const { created } = await slips.stored(id);
  expect(keyOf(created["name"])).toBe("owner");
});

describe("a row without an owner from before the subject keys", () => {
  test.each([
    ["the tenant's key", { name: "new name" }, ["name"], "tenant"],
    [
      "the key of its new owner",
      { ownerId: OWNER, name: "new name" },
      ["name", "ownerId"],
      "owner",
    ],
  ])("an update stores old and new name under %s", async (_, changes, previousFields, key) => {
    const id = await plaintextEraItem();
    await items.rebuild();
    await items.update(id, changes);

    expect(await items.keys(id)).toEqual(["plaintext", key, key, key]);
    const live = await items.stored(id);
    expect(Object.keys(live.previous).sort()).toEqual([...previousFields]);

    await items.rebuild();
    expect(await items.stored(id)).toEqual(live);
    expect(await items.read(id)).toMatchObject({ name: "new name" });
  });

  test("a delete keeps the name out of the event", async () => {
    const id = await plaintextEraItem();
    await items.rebuild();
    await items.delete(id);

    const { previous } = await items.stored(id);
    expect(previous).toMatchObject({ id });
    expect(previous).not.toHaveProperty("name");
  });

  // Old releases wrote personal fields in plaintext into the previous of a delete event.
  test("the backfill encrypts the name in a legacy delete event for the tenant", async () => {
    const id = await plaintextEraItem();
    await append(stack.db, {
      aggregateId: id,
      aggregateType: "item",
      tenantId: admin.tenantId,
      expectedVersion: 1,
      type: "item.deleted",
      payload: { previous: { id, name: "plain name" } },
      metadata: { userId: admin.id },
    });
    const keyInPrevious = async () => keyOf((await items.stored(id)).previous["name"]);
    expect(await keyInPrevious()).toBe("plaintext");

    // The stack starts with the backfill marked as done.
    await asRawClient(stack.db).unsafe(
      `DROP TABLE IF EXISTS "kumiko_pii_backfill_state", "kumiko_pending_rebuilds"`,
    );
    resetBlindIndexKeyForTests();
    configureBlindIndexKey(Buffer.alloc(32, 7).toString("base64"));
    expect(await runPiiEventBackfill(stack.db, stack.registry)).toMatchObject({
      status: "ran",
      failures: [],
    });

    expect(await keyInPrevious()).toBe("tenant");
  });
});

test("a list looks up each subject's key once, and again on the next list", async () => {
  const listedNames = async () => {
    const page = await stack.http.queryOk<{ rows: Values[] }>("owned:query:item:list", {}, admin);
    return page.rows.map(({ name }) => name).sort();
  };
  for (const name of ["a", "b", "c"]) await items.create({ name });
  await items.create({ name: "owned", ownerId: OWNER });
  kms.keyLookups = 0;

  expect(await listedNames()).toEqual(["a", "b", "c", "owned"]);
  expect(kms.keyLookups).toBe(2);

  // A key kept from the first list would still show the name.
  await forgetOwner();
  expect(await listedNames()).toEqual([PII_ERASED_SENTINEL, "a", "b", "c"].sort());
  expect(kms.keyLookups).toBe(4);
});
