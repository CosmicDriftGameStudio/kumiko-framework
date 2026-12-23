import { describe, expect, test } from "bun:test";
import { seedRow } from "@cosmicdrift/kumiko-testing/helpers";
import type { EntityDefinition } from "@cosmicdrift/kumiko-types/fields";
import { decryptPiiFieldValues, isPiiCiphertext, PII_ERASED_SENTINEL } from "../../crypto/index.ts";
import { PII_CIPHERTEXT_PREFIX_JSON } from "../../crypto/pii-ciphertext-format.ts";
import { buildEntityTable } from "../../db/table-builder.ts";
import { createEntity, createJsonbField, createTextField } from "../../engine/factories.ts";
import { generateId as uuid } from "../../utils/index.ts";
import {
  type Fields,
  keyedUnder,
  piiBackfillStage,
  REKEY,
  tenantA,
  tenantB,
} from "./event-store-stage.ts";

// A named owner can be absent from an old event's payload; whenAbsent says what happens then.
const noteEntity = createEntity({
  name: "note",
  fields: {
    authorId: createTextField({ personal: false, reason: "test_fixture" }),
    body: createTextField({ personal: { of: "authorId" }, find: "none" }),
  },
});
const memoEntity = createEntity({
  name: "memo",
  fields: {
    ownerId: createTextField({ personal: "ref" }),
    body: createTextField({ personal: { of: "ownerId", whenAbsent: "tenant" }, find: "none" }),
    answers: createJsonbField({ personal: { of: "ownerId", whenAbsent: "tenant" } }),
  },
});
const slipEntity = createEntity({
  name: "slip",
  fields: {
    ownerId: createTextField({ personal: "ref" }),
    body: createTextField({ personal: { of: "ownerId", whenAbsent: "self" }, find: "none" }),
  },
});
// The field is its own owner, like tenant-invitation.invitedBy.
const inviteEntity = createEntity({
  name: "invite",
  fields: {
    label: createTextField({ personal: false, reason: "test_fixture" }),
    invitedBy: createTextField({ personal: { of: "invitedBy" }, find: "none" }),
  },
});

const pii = piiBackfillStage([noteEntity, memoEntity, slipEntity, inviteEntity]);
const { armKms, backfill, created, decrypt, encrypt, erase, fieldOf, payloadOf, updated } = pii;

const FROM_PROJECTION = { resolveOwnerFromProjection: true } as const;
const tenantKey = { kind: "tenant", tenantId: tenantA } as const;
const userKey = (userId: string) => ({ kind: "user", userId }) as const;
const inTenant = keyedUnder.tenant(tenantA);

// append() does not project, so the row stands in for the projection state a scenario needs.
async function project(entity: EntityDefinition, id: string, fields: Fields): Promise<void> {
  await seedRow(
    pii.stage.db,
    buildEntityTable(entity),
    { id, tenantId: tenantA, ...fields },
    { projectionOnly: "projection state for events appended raw, which append() does not project" },
  );
}
const projectNote = (id: string, authorId: string) =>
  project(noteEntity, id, { authorId, body: "projection-row-body" });
const projectMemo = (id: string, ownerId: string | null, fields: Fields = {}) =>
  project(memoEntity, id, { ownerId, body: "projection-row-body", ...fields });

const bodyOf = (id: string) => fieldOf(id, "body");

describe("backfillEventPiiEncryption: owner-resolution chain", () => {
  // Legacy event predating the authorId column: the payload never carried it.
  const ownerlessNote = () => created("note", { body: "old plaintext note" });

  test("payload misses the owner, the projection row has it: encrypts under it", async () => {
    const author = uuid();
    const id = await ownerlessNote();
    await projectNote(id, author);

    armKms();
    expect(await backfill(FROM_PROJECTION)).toMatchObject({
      failures: [],
      encryptedFields: 1,
      ownerFromProjection: 1,
    });
    expect(await bodyOf(id)).toStartWith(keyedUnder.user(author));
  });

  test("same event without the flags stays in failures", async () => {
    const id = await ownerlessNote();
    await projectNote(id, uuid());

    armKms();
    const result = await backfill();
    expect(result.encryptedFields).toBe(0);
    expect(result.failures).toHaveLength(1);
    expect(result.failures[0]?.reason).toContain("resolveOwnerFromProjection");
    expect(result.failures[0]?.reason).toContain("eraseUnresolvableSubjects");
    expect(await bodyOf(id)).toBe("old plaintext note");
  });

  test("owner missing from payload AND projection: eraseUnresolvableSubjects erases", async () => {
    const id = await ownerlessNote();
    armKms();
    expect(await backfill({ ...FROM_PROJECTION, eraseUnresolvableSubjects: true })).toMatchObject({
      failures: [],
      erasedFields: 1,
      erasedUnresolvable: 1,
    });
    expect(await bodyOf(id)).toBe(PII_ERASED_SENTINEL);
  });

  test("ciphertext with an unresolvable owner is left untouched (no data loss)", async () => {
    const seedId = await created("note", { authorId: uuid(), body: "seed" });
    armKms();
    await backfill();
    const ciphertext = await bodyOf(seedId);
    expect(isPiiCiphertext(ciphertext)).toBe(true);
    const id = await created("note", { body: ciphertext });

    expect(await backfill({ ...FROM_PROJECTION, eraseUnresolvableSubjects: true })).toMatchObject({
      failures: [],
      erasedUnresolvable: 0,
      encryptedFields: 0,
      erasedFields: 0,
    });
    expect(await bodyOf(id)).toBe(ciphertext);
  });

  // The payload is the historical truth, the projection only today's state.
  test("payload owner differs from projection owner: the payload wins", async () => {
    const payloadAuthor = uuid();
    const id = await created("note", { authorId: payloadAuthor, body: "old plaintext note" });
    await projectNote(id, uuid());

    armKms();
    expect(await backfill(FROM_PROJECTION)).toMatchObject({
      failures: [],
      encryptedFields: 1,
      ownerFromProjection: 0,
    });
    expect(await bodyOf(id)).toStartWith(keyedUnder.user(payloadAuthor));
  });

  test("absent pii field with an unresolvable owner: skipped, no failure", async () => {
    await created("note", {});
    armKms();
    expect(await backfill()).toMatchObject({ failures: [], updatedEvents: 0 });
  });

  test("dryRun predicts [[erased]] for a subject erased without a *.forgotten event", async () => {
    const authorId = uuid();
    const id = await created("note", { authorId, body: "secret" });
    armKms();
    await erase(userKey(authorId));

    const dry = await backfill({ dryRun: true });
    expect(dry).toMatchObject({ failures: [], erasedFields: 1, encryptedFields: 0 });
    expect(await bodyOf(id)).toBe("secret");
    expect(await backfill()).toEqual(dry);
  });
});

describe('backfillEventPiiEncryption: whenAbsent "tenant"', () => {
  test("previous.owner null, changes.owner set: both go under the user, like live", async () => {
    const user = uuid();
    const id = await created("memo", { ownerId: null });
    await updated(
      id,
      "memo",
      { ownerId: user, body: "new body" },
      { id, ownerId: null, body: "old body" },
    );
    armKms();
    expect((await backfill()).failures).toEqual([]);
    expect(await fieldOf(id, "body", 1, "changes")).toStartWith(keyedUnder.user(user));
    expect(await fieldOf(id, "body", 1, "previous")).toStartWith(keyedUnder.user(user));
  });

  test("owner null everywhere: encrypts under the tenant key", async () => {
    const id = uuid();
    await updated(id, "memo", { body: "new body" }, { id, ownerId: null, body: "old body" }, 0);
    armKms();
    expect((await backfill()).failures).toEqual([]);
    expect(await fieldOf(id, "body", 0, "changes")).toStartWith(inTenant);
    expect(await fieldOf(id, "body", 0, "previous")).toStartWith(inTenant);
  });

  const owner = uuid();
  test.each([
    ["without owner: the projection wins over whenAbsent", {}, 1, keyedUnder.user(owner)],
    ["with an explicit null owner: stays tenant-keyed", { ownerId: null }, 0, inTenant],
  ])("payload %s", async (_name, payloadOwner, ownerFromProjection, prefix) => {
    const id = await created("memo", { ...payloadOwner, body: "old plaintext" });
    await projectMemo(id, owner);
    armKms();
    expect(await backfill(FROM_PROJECTION)).toMatchObject({ failures: [], ownerFromProjection });
    expect(await bodyOf(id)).toStartWith(prefix);
  });
});

describe('backfillEventPiiEncryption: whenAbsent "self"', () => {
  const recordPrefix = (id: string) => keyedUnder.record("slip", id);

  // Written while the field still declared whenAbsent: "tenant".
  async function tenantKeyedSlip(ownerId: string | null = null) {
    armKms();
    const before = await encrypt(tenantKey, "Alice", "body");
    return { id: await created("slip", { ownerId, body: before }), before };
  }

  test("plaintext of an ownerless row is encrypted under the record key", async () => {
    const id = await created("slip", { ownerId: null, body: "Alice" });
    armKms();
    expect((await backfill()).failures).toEqual([]);
    const body = await bodyOf(id);
    expect(body).toStartWith(recordPrefix(id));
    expect(await decrypt(body, "body")).toBe("Alice");
  });

  test("a tenant-keyed ownerless value moves under the record key, once", async () => {
    const { id } = await tenantKeyedSlip();
    expect(await backfill(REKEY)).toMatchObject({ failures: [], rekeyedFields: 1 });
    const body = await bodyOf(id);
    expect(body).toStartWith(recordPrefix(id));
    expect(await decrypt(body, "body")).toBe("Alice");

    expect((await backfill(REKEY)).updatedEvents).toBe(0);
    expect(await bodyOf(id)).toBe(body);
  });

  test("a tenant-keyed value whose event names an owner moves under that user", async () => {
    const user = uuid();
    const { id } = await tenantKeyedSlip(user);
    expect((await backfill(REKEY)).failures).toEqual([]);
    expect(await bodyOf(id)).toStartWith(keyedUnder.user(user));
  });

  test("record already forgotten: the value becomes the erased sentinel", async () => {
    const { id } = await tenantKeyedSlip();
    await erase({ kind: "record", entity: "slip", id });
    expect(await backfill(REKEY)).toMatchObject({ failures: [], erasedFields: 1 });
    expect(await bodyOf(id)).toBe(PII_ERASED_SENTINEL);
  });

  test("dryRun predicts the re-key and writes nothing", async () => {
    const { id, before } = await tenantKeyedSlip();
    expect((await backfill({ ...REKEY, dryRun: true })).rekeyedFields).toBe(1);
    expect(await bodyOf(id)).toBe(before);
  });
});

describe("backfillEventPiiEncryption: self-owned personal field", () => {
  const INVITER = "inviter-user-id";
  const inviterPrefix = keyedUnder.user(INVITER);
  const invitedByOf = (id: string) => fieldOf(id, "invitedBy");
  const encryptInviter = (subject: Parameters<typeof encrypt>[0]) =>
    encrypt(subject, INVITER, "invitedBy");

  async function invite(invitedBy: string): Promise<string> {
    const id = await created("invite", { invitedBy });
    await project(inviteEntity, id, { invitedBy });
    return id;
  }
  async function tenantKeyedInvite(tenantId = tenantA) {
    armKms();
    const value = await encryptInviter({ kind: "tenant", tenantId });
    return { id: await invite(value), value };
  }

  test("a tenant-keyed value moves under the user it names; a second run keeps it", async () => {
    const { id } = await tenantKeyedInvite();
    expect((await backfill(REKEY)).failures).toEqual([]);
    const afterFirst = await invitedByOf(id);
    expect(afterFirst).toStartWith(inviterPrefix);

    expect((await backfill(REKEY)).failures).toEqual([]);
    const afterSecond = await invitedByOf(id);
    expect(afterSecond).toHaveLength(afterFirst.length);
    expect(await decrypt(afterSecond, "invitedBy")).toBe(INVITER);
  });

  test("a value keyed under a ciphertext subject is repaired, also in previous", async () => {
    armKms();
    const garbageUserId = await encrypt(tenantKey, "some other value", "label");
    const invitedBy = await encryptInviter(userKey(garbageUserId));
    const id = await invite(invitedBy);
    await updated(id, "invite", { label: "accepted" }, { id, label: "new", invitedBy });

    expect((await backfill(REKEY)).failures).toEqual([]);
    const repaired = [await invitedByOf(id), await fieldOf(id, "invitedBy", 1, "previous")];
    for (const value of repaired) {
      expect(value).toStartWith(inviterPrefix);
      expect(await decrypt(value, "invitedBy")).toBe(INVITER);
    }
  });

  test("a value the live path keyed correctly stays byte-identical over two runs", async () => {
    armKms();
    const liveKeyed = await encryptInviter(userKey(INVITER));
    const id = await invite(liveKeyed);
    for (const run of [1, 2]) {
      expect((await backfill(REKEY)).failures, `run ${run}`).toEqual([]);
      expect(await invitedByOf(id)).toBe(liveKeyed);
    }
  });

  test("owner already forgotten: the value becomes the erased sentinel", async () => {
    const { id } = await tenantKeyedInvite();
    await erase(userKey(INVITER));
    expect((await backfill(REKEY)).failures).toEqual([]);
    expect(await invitedByOf(id)).toBe(PII_ERASED_SENTINEL);
  });

  test.each([
    ["dryRun leaves the payload unchanged", tenantA, { dryRun: true }, 1],
    ["ciphertext keyed under another tenant is untouched", tenantB, {}, 0],
  ])("%s", async (_name, tenantId, options, rekeyedFields) => {
    const { id, value } = await tenantKeyedInvite(tenantId);
    expect((await backfill({ ...REKEY, ...options })).rekeyedFields).toBe(rekeyedFields);
    expect(await invitedByOf(id)).toBe(value);
  });
});

describe("backfillEventPiiEncryption: owner re-key", () => {
  const answers = { question: "Alice?", nested: { yes: true, n: [1, 2] } };
  const answersOf = async (id: string) => (await payloadOf(id))["answers"];
  const decryptAnswers = (stored: unknown) =>
    decryptPiiFieldValues({ answers: stored }, ["answers"], pii.kms, { requestId: "test" });

  // Created while ownerless (tenant key), owner known later.
  async function tenantKeyedMemo(owner: string | null, projectionTenant = tenantA) {
    const id = await created("memo", { body: "Alice" });
    armKms();
    expect((await backfill()).failures).toEqual([]);
    const before = await bodyOf(id);
    expect(before).toStartWith(inTenant);
    await projectMemo(id, owner, { tenantId: projectionTenant });
    return { id, before };
  }

  // Created and encrypted under user X.
  async function userKeyedMemo(ownerId: string, fields: Fields = { body: "Alice" }) {
    const id = await created("memo", { ownerId, ...fields });
    armKms();
    expect((await backfill()).failures).toEqual([]);
    return id;
  }

  test("a tenant-keyed value moves under the projection owner and decrypts", async () => {
    const user = uuid();
    const { id } = await tenantKeyedMemo(user);
    expect(await backfill(REKEY)).toMatchObject({
      failures: [],
      rekeyedFields: 1,
      updatedEvents: 1,
    });
    const body = await bodyOf(id);
    expect(body).toStartWith(keyedUnder.user(user));
    expect(await decrypt(body, "body")).toBe("Alice");
  });

  test("a second run changes nothing", async () => {
    const { id } = await tenantKeyedMemo(uuid());
    await backfill(REKEY);
    const afterFirst = await bodyOf(id);
    expect(await backfill(REKEY)).toMatchObject({ updatedEvents: 0, rekeyedFields: 0 });
    expect(await bodyOf(id)).toBe(afterFirst);
  });

  test.each([
    ["the projection owner is null", null, tenantA, REKEY, 0],
    ["the projection row belongs to another tenant", uuid(), tenantB, REKEY, 0],
    ["the re-key option is off", uuid(), tenantA, FROM_PROJECTION, 0],
    ["dryRun only predicts the re-key", uuid(), tenantA, { ...REKEY, dryRun: true }, 1],
  ])("the tenant-keyed value stays: %s", async (_name, owner, tenantId, options, rekeyed) => {
    const { id, before } = await tenantKeyedMemo(owner, tenantId);
    expect(await backfill(options)).toMatchObject({
      rekeyedFields: rekeyed,
      updatedEvents: rekeyed,
    });
    expect(await bodyOf(id)).toBe(before);
  });

  test("ciphertext keyed under another tenant is untouched", async () => {
    armKms();
    const foreign = await encrypt({ kind: "tenant", tenantId: tenantB }, "Alice", "body");
    const id = await created("memo", { body: foreign });
    await projectMemo(id, uuid());
    expect((await backfill(REKEY)).rekeyedFields).toBe(0);
    expect(await bodyOf(id)).toBe(foreign);
  });

  const erased = { failures: [], rekeyedFields: 0, erasedFields: 1 };

  test("owner forgotten: the value becomes the erased sentinel", async () => {
    const user = uuid();
    const { id } = await tenantKeyedMemo(user);
    await erase(userKey(user));
    expect(await backfill(REKEY)).toMatchObject(erased);
    expect(await bodyOf(id)).toBe(PII_ERASED_SENTINEL);
  });

  test("a user-keyed value whose key is already erased becomes the erased sentinel", async () => {
    const userX = uuid();
    const id = await userKeyedMemo(userX);
    await projectMemo(id, uuid());
    await erase(userKey(userX));
    expect(await backfill(REKEY)).toMatchObject(erased);
    expect(await bodyOf(id)).toBe(PII_ERASED_SENTINEL);
  });

  test("owner X to Y before transitions re-keyed: now Y's, Y's forget erases it", async () => {
    const [userX, userY] = [uuid(), uuid()];
    const id = await created("memo", { ownerId: userX, body: "Alice" });
    await updated(id, "memo", { ownerId: userY }, { id, ownerId: userX });
    await projectMemo(id, userY);
    armKms();
    expect((await backfill(FROM_PROJECTION)).failures).toEqual([]);
    expect(await bodyOf(id)).toStartWith(keyedUnder.user(userX));

    expect(await backfill(REKEY)).toMatchObject({ failures: [], rekeyedFields: 1 });
    const body = await bodyOf(id);
    expect(body).toStartWith(keyedUnder.user(userY));
    expect(await decrypt(body, "body")).toBe("Alice");
    await erase(userKey(userY));
    expect(await decrypt(body, "body")).toBe(PII_ERASED_SENTINEL);
  });

  // Superseded history: a newer event already holds Y's copy or cleared the field.
  test("owner X to Y live: the older value stays X's, X's forget erases it", async () => {
    const [userX, userY] = [uuid(), uuid()];
    const id = await userKeyedMemo(userX);
    const copyUnderY = await encrypt(userKey(userY), "Alice", "body");
    await updated(id, "memo", { ownerId: userY, body: copyUnderY }, { id, ownerId: userX });
    await projectMemo(id, userY);

    expect(await backfill(REKEY)).toMatchObject({ failures: [], rekeyedFields: 0 });
    const body = await bodyOf(id);
    expect(body).toStartWith(keyedUnder.user(userX));
    await erase(userKey(userX));
    expect(await decrypt(body, "body")).toBe(PII_ERASED_SENTINEL);
  });

  test("owner X to Y and the field cleared to null: the older value is not re-keyed", async () => {
    const [userX, userY] = [uuid(), uuid()];
    const id = await userKeyedMemo(userX);
    await updated(id, "memo", { ownerId: userY, body: null }, { id, ownerId: userX });
    await projectMemo(id, userY, { body: null });
    expect(await backfill(REKEY)).toMatchObject({ failures: [], rekeyedFields: 0 });
    expect(await bodyOf(id)).toStartWith(keyedUnder.user(userX));
  });

  const userA = uuid();
  test.each([
    ["tenant-keyed", {}, `tenant:${tenantA}:`],
    ["user-keyed", { ownerId: userA }, `user:${userA}:`],
  ])("a %s jsonb value moves under the projection owner, intact", async (_name, owner, subject) => {
    const userB = uuid();
    const id = await created("memo", { ...owner, answers });
    armKms();
    expect((await backfill()).failures).toEqual([]);
    expect(await answersOf(id)).toStartWith(`${PII_CIPHERTEXT_PREFIX_JSON}${subject}`);
    await projectMemo(id, userB);

    expect(await backfill(REKEY)).toMatchObject({ failures: [], rekeyedFields: 1 });
    const stored = await answersOf(id);
    expect(stored).toStartWith(`${PII_CIPHERTEXT_PREFIX_JSON}user:${userB}:`);
    expect(await decryptAnswers(stored)).toEqual({ answers });
  });

  test("a user-keyed jsonb value of superseded history stays under its old owner", async () => {
    const [userX, userY] = [uuid(), uuid()];
    const id = await userKeyedMemo(userX, { answers });
    const before = await answersOf(id);
    await updated(id, "memo", { ownerId: userY, answers: null }, { id, ownerId: userX });
    await projectMemo(id, userY);
    expect(await backfill(REKEY)).toMatchObject({ failures: [], rekeyedFields: 0 });
    expect(await answersOf(id)).toBe(before);
    expect(await decryptAnswers(before)).toEqual({ answers });
  });

  // Documented rebuild-vs-live deviation: the live path would keep the last owner.
  const userX = uuid();
  test.each<[string, [changes: Fields, previous: Fields][]]>([
    [
      "owner null, X, null",
      [
        [{ ownerId: userX }, {}],
        [{ ownerId: null }, { ownerId: userX }],
      ],
    ],
    [
      "follow-ups that omit the owner key",
      [
        [{ body: "Bob" }, { body: "Alice" }],
        [{ ownerId: userX }, { body: "Bob" }],
        [{ body: "Carol" }, { body: "Bob", ownerId: userX }],
      ],
    ],
  ])("ownerless again, the created value stays tenant-keyed: %s", async (_name, updates) => {
    const id = await created("memo", { body: "Alice" });
    for (const [index, [changes, previous]] of updates.entries()) {
      await updated(id, "memo", changes, { id, ...previous }, index + 1);
    }
    await projectMemo(id, null);
    armKms();
    expect(await backfill(REKEY)).toMatchObject({ failures: [], rekeyedFields: 0 });
    expect(await bodyOf(id)).toStartWith(inTenant);
  });

  // An update of body alone names no owner: it is the one the stream had then, not today's.
  test("slim updates written under owner A stay under A after the owner moved to B", async () => {
    const [ownerA, ownerB] = [uuid(), uuid()];
    const id = await created("memo", { ownerId: ownerA, body: null });
    await updated(id, "memo", { body: "first note" }, { body: null }, 1);
    await updated(id, "memo", { body: "second note" }, { body: "first note" }, 2);
    await updated(id, "memo", { ownerId: ownerB }, { ownerId: ownerA }, 3);
    await projectMemo(id, ownerB);
    armKms();
    expect(await backfill(FROM_PROJECTION)).toMatchObject({ failures: [], ownerFromProjection: 0 });

    const first = await fieldOf(id, "body", 1, "changes");
    const second = await fieldOf(id, "body", 2, "changes");
    const values = [first, second, await fieldOf(id, "body", 2, "previous")];
    for (const value of values) expect(value).toStartWith(keyedUnder.user(ownerA));
    await erase(userKey(ownerB));
    expect(await decrypt(first, "body")).toBe("first note");
    await erase(userKey(ownerA));
    for (const value of values) expect(await decrypt(value, "body")).toBe(PII_ERASED_SENTINEL);
  });
});
