// The executor's verbs on plain and on encrypted fields: what the row holds, what the event log
// keeps and what the caller gets back. Subject keys: event-store-executor-pii.

import { describe, expect, test } from "bun:test";
import { createTestEnvelopeCipher } from "@cosmicdrift/kumiko-testing/helpers";
import type { EntityId } from "@cosmicdrift/kumiko-types/identifiers";
import { createBooleanField, createEntity, createTextField } from "../../engine/index.ts";
import { TestUsers, testTenantId } from "../../seeding/seed-users.ts";
import {
  dbStage,
  encryptedText,
  entityStore,
  plainText,
  refused,
  requiredText,
  tenantDbOf,
  written,
} from "./db-stage.ts";

const userEntity = createEntity({
  name: "esExecUser",
  fields: {
    email: requiredText,
    firstName: plainText,
    isEnabled: createBooleanField({ default: true }),
  },
  softDelete: true,
});
const secretText = createTextField({
  personal: false,
  reason: "test_fixture",
  sensitive: true,
  encrypted: true,
});
const sensitiveEntity = createEntity({
  name: "esExecSensitive",
  fields: { email: requiredText, passwordHash: secretText, apiToken: secretText },
  softDelete: true,
});
const noteEntity = createEntity({
  name: "esExecEncrypted",
  fields: { email: requiredText, secretNote: encryptedText },
  softDelete: true,
});

const stage = dbStage({ entities: [userEntity, sensitiveEntity, noteEntity] });
const encryption = createTestEnvelopeCipher();
const users = entityStore(stage, userEntity);
const secrets = entityStore(stage, sensitiveEntity, { encryption });
const notes = entityStore(stage, noteEntity, { encryption });

const { admin } = TestUsers;

/** The only event of that verb, as stored. */
async function storedPayload(store: Pick<typeof users, "events">, type: string) {
  const [event, ...others] = await store.events({ type });
  if (!event || others.length > 0) throw new Error(`expected exactly one ${type} event`);
  return event.payload;
}

describe("plain fields", () => {
  test("create answers with the new row at version 1", async () => {
    const created = await written(users.create({ email: "test@test.de", firstName: "Test" }));

    expect(typeof created.id).toBe("string");
    expect(created).toMatchObject({
      isNew: true,
      data: { email: "test@test.de", tenantId: testTenantId(1), version: 1 },
    });
    expect(await users.rows()).toMatchObject([{ id: created.id, email: "test@test.de" }]);
    expect(await users.events()).toMatchObject([
      { type: "esExecUser.created", aggregateId: created.id, version: 1 },
    ]);
  });

  test("update moves the version and stores old and new of the changed key only", async () => {
    // The long text would bloat every event if unchanged keys went into the stored previous.
    const firstName = "long-unchanged-text ".repeat(200);
    const id = await users.add({ email: "old@test.de", firstName });

    const updated = await written(
      users.update({ id, version: 1, changes: { email: "new@test.de" } }),
    );

    expect(updated.data).toMatchObject({ version: 2, email: "new@test.de" });
    expect(updated.previous["firstName"]).toBe(firstName);
    const { changes, previous } = await storedPayload(users, "esExecUser.updated");
    expect({ changes, previous }).toEqual({
      changes: { email: "new@test.de" },
      previous: { email: "old@test.de" },
    });
  });

  test("a stale version is a version_conflict and changes nothing", async () => {
    const id = await users.add({ email: "v@test.de" });
    await written(users.update({ id, version: 1, changes: { firstName: "First" } }));

    const stale = users.update({ id, version: 1, changes: { firstName: "Stale" } });

    expect((await refused(stale)).code).toBe("version_conflict");
    expect(await users.rows()).toMatchObject([{ firstName: "First", version: 2 }]);
  });

  test("a soft-deleted row is gone from detail and list, includeDeleted lists it", async () => {
    const id = await users.add({ email: "trash@test.de" });
    const kept = await users.add({ email: "kept@test.de" });
    await written(users.delete({ id }));

    expect(await users.detail({ id })).toBeNull();
    expect((await users.list({})).rows).toMatchObject([{ id: kept }]);
    const trash = await users.list({}, { includeDeleted: true });
    expect(trash.rows.find((row) => row.id === id)).toMatchObject({ isDeleted: true });
  });
});

// The log carries the table ciphertext, so a replay reproduces the row byte for byte; the event the
// caller gets back drops sensitive fields entirely.
describe("sensitive fields", () => {
  const addSecret = async () =>
    written(
      secrets.create({ email: "s@test.de", passwordHash: "pw-hash-123", apiToken: "tok-abc" }),
    );

  test("create stores the table ciphertext in the event and hides it from the caller", async () => {
    const created = await addSecret();

    expect(created.data).toMatchObject({ passwordHash: "pw-hash-123", apiToken: "tok-abc" });
    const [row] = await secrets.rows();
    expect(row?.["passwordHash"]).toEqual(expect.any(String));
    expect(row?.["passwordHash"]).not.toBe("pw-hash-123");
    const { email, passwordHash } = await storedPayload(secrets, "esExecSensitive.created");
    expect({ email, passwordHash }).toEqual({
      email: "s@test.de",
      passwordHash: row?.["passwordHash"],
    });
    expect(created.event?.payload).toMatchObject({ email: "s@test.de" });
    expect(created.event?.payload).not.toHaveProperty("passwordHash");
    expect(created.event?.payload).not.toHaveProperty("apiToken");
  });

  test("update keeps the replaced secret out of previous", async () => {
    const { id } = await addSecret();
    const changes = { passwordHash: "new-hash", email: "s2@test.de" };

    const updated = await written(secrets.update({ id, version: 1, changes }));

    const [row] = await secrets.rows();
    const stored = await storedPayload(secrets, "esExecSensitive.updated");
    expect(row?.["passwordHash"]).toEqual(expect.any(String));
    expect(row?.["passwordHash"]).not.toBe("new-hash");
    expect(stored["changes"]).toEqual({ email: "s2@test.de", passwordHash: row?.["passwordHash"] });
    expect(stored["previous"]).toEqual({ email: "s@test.de" });
    expect(updated.event?.payload).toMatchObject({ changes: { email: "s2@test.de" } });
    const answered = JSON.stringify(updated.event?.payload);
    expect(answered).not.toContain("passwordHash");
    expect(answered).not.toContain("apiToken");
  });

  test("delete and restore events keep the row in previous without its secrets", async () => {
    const { id } = await addSecret();
    await written(secrets.delete({ id }));
    await written(secrets.restore({ id }));

    for (const verb of ["deleted", "restored"]) {
      const { previous } = await storedPayload(secrets, `esExecSensitive.${verb}`);
      expect(previous).toMatchObject({ id, email: "s@test.de" });
      expect(previous).not.toHaveProperty("passwordHash");
      expect(previous).not.toHaveProperty("apiToken");
    }
  });
});

describe("encrypted fields", () => {
  const storedNote = async () => (await notes.rows())[0]?.["secretNote"];

  test("the row holds ciphertext, create, detail and list answer in plaintext", async () => {
    const plain = { email: "enc@test.de", secretNote: "super-secret-note" };
    const { id, data } = await written(notes.create(plain));

    expect(await storedNote()).toEqual(expect.any(String));
    expect(await storedNote()).not.toBe(plain.secretNote);
    expect(data).toMatchObject(plain);
    expect(await notes.detail({ id })).toMatchObject(plain);
    // list once decrypted before the snake_case keys were camelCased and leaked the ciphertext.
    expect((await notes.list({})).rows).toMatchObject([plain]);
  });

  test("update answers in plaintext and stores the replaced value as ciphertext", async () => {
    const id = await notes.add({ email: "enc@test.de", secretNote: "old-note" });
    const before = await storedNote();
    expect(before).toEqual(expect.any(String));

    const updated = await written(
      notes.update({ id, version: 1, changes: { secretNote: "new-note" } }),
    );

    expect(updated.data["secretNote"]).toBe("new-note");
    const payload = await storedPayload(notes, "esExecEncrypted.updated");
    expect(payload["previous"]).toEqual({ secretNote: expect.any(String) });
    expect(JSON.stringify(payload)).not.toContain("old-note");
    expect(JSON.stringify(payload)).not.toContain("new-note");
  });

  // auth-mfa's KEK rotation and the user-data-rights backfill resubmit the current value on purpose
  // to land an event with fresh ciphertext; a blanket value diff would silently break both.
  test("an unchanged value is encrypted anew", async () => {
    const id = await notes.add({ email: "enc@test.de", secretNote: "same-note" });
    const before = await storedNote();

    await written(notes.update({ id, version: 1, changes: { secretNote: "same-note" } }));

    expect(await storedNote()).toEqual(expect.any(String));
    expect(await storedNote()).not.toBe(before);
  });

  test.each([
    ["with skipUnchanged and the same value", { secretNote: "same-note" }, { skipUnchanged: true }],
    ["when it is not in the changes", {}, {}],
  ])("%s the column and the event stay untouched", async (_, resubmitted, options) => {
    const id = await notes.add({ email: "enc@test.de", secretNote: "same-note" });
    const before = await storedNote();

    const changes = { email: "enc2@test.de", ...resubmitted };
    await written(notes.update({ id, version: 1, changes }, options));

    expect(await notes.rows()).toMatchObject([{ email: "enc2@test.de", secretNote: before }]);
    const stored = await storedPayload(notes, "esExecEncrypted.updated");
    expect(stored["changes"]).toEqual({ email: "enc2@test.de" });
    expect(stored["previous"]).toEqual({ email: "enc@test.de" });
  });

  test("delete keeps it out of the event, restore answers in plaintext", async () => {
    const plain = { email: "enc@test.de", secretNote: "restored-note" };
    const id = await notes.add(plain);
    await written(notes.delete({ id }));

    const deleted = await storedPayload(notes, "esExecEncrypted.deleted");
    expect(deleted["previous"]).toMatchObject({ email: "enc@test.de" });
    expect(deleted["previous"]).not.toHaveProperty("secretNote");
    expect(JSON.stringify(deleted)).not.toContain("restored-note");

    const restored = await written(notes.restore({ id }));
    expect(restored.data).toMatchObject(plain);
    expect(restored.previous).toMatchObject(plain);
  });
});

// A reads a row, B commits an update right after A's statement. A version read by a second
// statement would pair the old row with the new version and let A overwrite B unnoticed.
describe("detail and list read row and version in one statement", () => {
  /** The store as A sees it: `next` runs once, right after the next SQL statement. */
  function readerRacedBy(next: () => Promise<unknown>) {
    let pending: typeof next | undefined = next;
    const db = new Proxy(stage.unscopedDb, {
      get(target, prop) {
        const value = Reflect.get(target, prop, target);
        if (typeof value !== "function") return value;
        if (prop !== "unsafe") return value.bind(target);
        return async (...args: unknown[]) => {
          const result = await value.apply(target, args);
          const race = pending;
          pending = undefined;
          await race?.();
          return result;
        };
      },
    });
    return {
      reader: users.as(admin, tenantDbOf(db, admin)),
      hasRaced: () => pending === undefined,
    };
  }
  const updateAsB = async (id: EntityId) =>
    written(users.update({ id, version: 1, changes: { firstName: "B" } }));

  test("A's update on the version from detail conflicts, B's write survives", async () => {
    const id = await users.add({ email: "race@test.de", firstName: "orig" });
    const { reader, hasRaced } = readerRacedBy(() => updateAsB(id));

    const seen = await reader.detail({ id });
    expect(hasRaced()).toBe(true);
    expect(seen).toMatchObject({ firstName: "orig", version: 1 });

    const update = users.update({ id, version: seen?.version, changes: { firstName: "A" } });
    expect((await refused(update)).code).toBe("version_conflict");
    expect(await users.detail({ id })).toMatchObject({ firstName: "B", version: 2 });
  });

  test("list answers with row and version of the same moment", async () => {
    const id = await users.add({ email: "race@test.de", firstName: "orig" });
    const { reader, hasRaced } = readerRacedBy(() => updateAsB(id));

    const { rows } = await reader.list({ limit: 10 });

    expect(hasRaced()).toBe(true);
    expect(rows.map((row) => [row.firstName, row.version])).toEqual([["orig", 1]]);
  });
});
