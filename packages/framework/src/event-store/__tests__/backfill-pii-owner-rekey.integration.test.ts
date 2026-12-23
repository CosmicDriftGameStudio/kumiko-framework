// backfillEventPiiEncryption, owner stages on a userOwned field with whenAbsent: "tenant": the
// re-key of tenant-keyed or previous-owner ciphertext, and the owner a slim update had at its event.

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import {
  resetBlindIndexKeyForTests,
  resetPiiSubjectKmsForTests,
  seedRow,
} from "@cosmicdrift/kumiko-testing/helpers";
import {
  createTestDb,
  type TestDb,
  unsafeCreateEntityTable,
} from "@cosmicdrift/kumiko-testing/stack";
import {
  configurePiiSubjectKms,
  decryptPiiFieldValues,
  decryptPiiValueForSubject,
  encryptPiiValueForSubject,
  InMemoryKmsAdapter,
  PII_CIPHERTEXT_PREFIX,
  PII_ERASED_SENTINEL,
} from "../../crypto/index.ts";
import { PII_CIPHERTEXT_PREFIX_JSON } from "../../crypto/pii-ciphertext-format.ts";
import { backfillEventPiiEncryption } from "../../db/queries/backfill-pii.ts";
import { withEsMaintenance } from "../../db/queries/es-maintenance.ts";
import { asRawClient } from "../../db/query.ts";
import { buildEntityTable } from "../../db/table-builder.ts";
import { defineFeature } from "../../engine/define-feature.ts";
import { createEntity, createJsonbField, createTextField } from "../../engine/factories.ts";
import { createRegistry } from "../../engine/registry.ts";
import type { Registry, TenantId } from "../../engine/types/index.ts";
import { generateId } from "../../utils/index.ts";
import { append, loadAggregate } from "../event-store.ts";

const TENANT = "00000000-0000-4000-8000-000000000001" as TenantId;

const memoEntity = createEntity({
  name: "memo",
  fields: {
    ownerId: createTextField({ personal: "ref" }),
    body: createTextField({ personal: { of: "ownerId", whenAbsent: "tenant" }, find: "none" }),
    answers: createJsonbField({ personal: { of: "ownerId", whenAbsent: "tenant" } }),
  },
});
const memoTable = buildEntityTable(memoEntity);

const notesFeature = defineFeature("notes", (r) => {
  r.entity(memoEntity);
});

let testDb: TestDb;
let registry: Registry;
let kms: InMemoryKmsAdapter;

beforeAll(async () => {
  testDb = await createTestDb();
  registry = createRegistry([notesFeature]);
  await unsafeCreateEntityTable(testDb.db, memoEntity, "memo");
});

afterAll(async () => {
  await testDb.cleanup();
});

beforeEach(async () => {
  await withEsMaintenance(testDb.db, (tx) =>
    asRawClient(tx).unsafe(`TRUNCATE "kumiko_events", "${memoTable.tableName}" RESTART IDENTITY`),
  );
  // Plaintext era: NO KMS while the legacy events are appended.
  resetPiiSubjectKmsForTests();
  resetBlindIndexKeyForTests();
});

afterEach(() => {
  resetPiiSubjectKmsForTests();
  resetBlindIndexKeyForTests();
});

// Appends the raw memo.created event; returns the new memo id.
async function appendCreated(
  data: Record<string, unknown>,
  memoId: string = generateId(),
): Promise<string> {
  await append(testDb.db, {
    aggregateId: memoId,
    aggregateType: "memo",
    tenantId: TENANT,
    expectedVersion: 0,
    type: "memo.created",
    payload: { id: memoId, ...data },
    metadata: { userId: "system" },
  });
  return memoId;
}

async function appendUpdated(
  memoId: string,
  expectedVersion: number,
  changes: Record<string, unknown>,
  previous: Record<string, unknown>,
): Promise<void> {
  await append(testDb.db, {
    aggregateId: memoId,
    aggregateType: "memo",
    tenantId: TENANT,
    expectedVersion,
    type: "memo.updated",
    payload: { changes, previous },
    metadata: { userId: "system" },
  });
}

// append() does not project, and the owner stages read the current owner from the projection,
// so the row stands in for the projection state each scenario needs.
async function seedMemoProjection(
  id: string,
  ownerId: string | null,
  { tenantId = TENANT, body = "projection-row-body" as string | null } = {},
): Promise<void> {
  await seedRow(
    testDb.db,
    memoTable,
    { id, tenantId, ownerId, body },
    { projectionOnly: "projection state for events appended raw, which append() does not project" },
  );
}

function armKms(): void {
  kms = new InMemoryKmsAdapter();
  configurePiiSubjectKms(kms);
}

const backfill = (options?: Parameters<typeof backfillEventPiiEncryption>[2]) =>
  backfillEventPiiEncryption(testDb.db, registry, options);

async function createdField(memoId: string, field: "body" | "answers"): Promise<unknown> {
  const events = await loadAggregate(testDb.db, memoId, TENANT);
  return (events[0]?.payload as Record<string, unknown> | undefined)?.[field];
}

const createdBody = async (memoId: string): Promise<string> =>
  String(await createdField(memoId, "body"));

const createdAnswers = (memoId: string): Promise<unknown> => createdField(memoId, "answers");

const decryptBody = (value: string) =>
  decryptPiiValueForSubject(kms, value, { requestId: "test" }, "body");

async function decryptedAnswers(stored: unknown): Promise<unknown> {
  const decrypted = await decryptPiiFieldValues({ answers: stored }, ["answers"], kms, {
    requestId: "test",
  });
  return decrypted["answers"];
}

const encryptBody = (subject: Parameters<typeof encryptPiiValueForSubject>[1], value: string) =>
  encryptPiiValueForSubject(kms, subject, value, { requestId: "test" }, "body");

const eraseUser = (userId: string) => kms.eraseKey({ kind: "user", userId });

const userPrefix = (userId: string) => `${PII_CIPHERTEXT_PREFIX}user:${userId}:`;
const userJsonPrefix = (userId: string) => `${PII_CIPHERTEXT_PREFIX_JSON}user:${userId}:`;

describe("backfillEventPiiEncryption: owner re-key", () => {
  const REKEY = { resolveOwnerFromProjection: true, rekeyTenantKeyedOwnerFields: true } as const;
  const OTHER_TENANT = "00000000-0000-4000-8000-0000000000aa" as TenantId;
  const answers = { question: "Alice?", nested: { yes: true, n: [1, 2] } };

  // The state this stage exists for: created while ownerless (tenant key), owner known later.
  async function seedTenantKeyedMemo(
    projectionOwner: string | null,
    projectionTenant: TenantId = TENANT,
  ): Promise<string> {
    const memoId = await appendCreated({ body: "Alice" });
    armKms();
    const first = await backfill();
    expect(first.failures).toEqual([]);
    expect(await createdBody(memoId)).toContain(`tenant:${TENANT}`);
    await seedMemoProjection(memoId, projectionOwner, { tenantId: projectionTenant });
    return memoId;
  }

  test("tenant-keyed value moves under the projection owner and still decrypts", async () => {
    const user = generateId();
    const memoId = await seedTenantKeyedMemo(user);

    const result = await backfill(REKEY);

    expect(result.failures).toEqual([]);
    expect(result.rekeyedFields).toBe(1);
    expect(result.updatedEvents).toBe(1);
    const body = await createdBody(memoId);
    expect(body).toStartWith(userPrefix(user));
    expect(await decryptBody(body)).toBe("Alice");
  });

  test("tenant-keyed jsonb value moves under the projection owner and still decrypts to the same object", async () => {
    const user = generateId();
    const memoId = await appendCreated({ answers });
    armKms();
    expect((await backfill()).failures).toEqual([]);
    await seedMemoProjection(memoId, user);

    const result = await backfill(REKEY);

    expect(result.failures).toEqual([]);
    expect(result.rekeyedFields).toBe(1);
    const stored = await createdAnswers(memoId);
    expect(stored).toStartWith(userJsonPrefix(user));
    expect(await decryptedAnswers(stored)).toEqual(answers);
  });

  test("projection owner null: the value stays tenant-keyed", async () => {
    const memoId = await seedTenantKeyedMemo(null);

    const result = await backfill(REKEY);

    expect(result.rekeyedFields).toBe(0);
    expect(await createdBody(memoId)).toContain(`tenant:${TENANT}`);
  });

  test("a projection row of another tenant with the same id names no owner", async () => {
    const memoId = await seedTenantKeyedMemo(generateId(), OTHER_TENANT);

    const result = await backfill(REKEY);

    expect(result.rekeyedFields).toBe(0);
    expect(await createdBody(memoId)).toContain(`tenant:${TENANT}`);
  });

  test("ciphertext keyed under another tenant is untouched", async () => {
    armKms();
    const foreign = await encryptBody({ kind: "tenant", tenantId: OTHER_TENANT }, "Alice");
    const memoId = await appendCreated({ body: foreign });
    await seedMemoProjection(memoId, generateId());

    const result = await backfill(REKEY);

    expect(result.rekeyedFields).toBe(0);
    expect(await createdBody(memoId)).toBe(foreign);
  });

  test("owner forgotten: the value becomes the erased sentinel", async () => {
    const user = generateId();
    const memoId = await seedTenantKeyedMemo(user);
    await kms.createKey({ kind: "user", userId: user });
    await eraseUser(user);

    const result = await backfill(REKEY);

    expect(result.failures).toEqual([]);
    expect(result.rekeyedFields).toBe(0);
    expect(result.erasedFields).toBe(1);
    expect(await createdBody(memoId)).toBe(PII_ERASED_SENTINEL);
  });

  test("dryRun predicts the re-key and writes nothing", async () => {
    const memoId = await seedTenantKeyedMemo(generateId());
    const before = await createdBody(memoId);

    const result = await backfill({ ...REKEY, dryRun: true });

    expect(result.rekeyedFields).toBe(1);
    expect(await createdBody(memoId)).toBe(before);
  });

  test("without the option the tenant-keyed value is untouched", async () => {
    const memoId = await seedTenantKeyedMemo(generateId());
    const before = await createdBody(memoId);

    const result = await backfill({ resolveOwnerFromProjection: true });

    expect(result.rekeyedFields).toBe(0);
    expect(result.updatedEvents).toBe(0);
    expect(await createdBody(memoId)).toBe(before);
  });

  test("a second run changes nothing", async () => {
    const memoId = await seedTenantKeyedMemo(generateId());
    await backfill(REKEY);
    const afterFirst = await createdBody(memoId);

    const second = await backfill(REKEY);

    expect(second.updatedEvents).toBe(0);
    expect(second.rekeyedFields).toBe(0);
    expect(await createdBody(memoId)).toBe(afterFirst);
  });

  test("owner changed X to Y before owner transitions re-keyed: the value moves under Y, Y's forget erases it", async () => {
    const userX = generateId();
    const userY = generateId();
    const memoId = await appendCreated({ ownerId: userX, body: "Alice" });
    await appendUpdated(memoId, 1, { ownerId: userY }, { id: memoId, ownerId: userX });
    await seedMemoProjection(memoId, userY);
    armKms();
    const first = await backfill({ resolveOwnerFromProjection: true });
    expect(first.failures).toEqual([]);
    expect(await createdBody(memoId)).toStartWith(userPrefix(userX));

    const result = await backfill(REKEY);

    expect(result.failures).toEqual([]);
    expect(result.rekeyedFields).toBe(1);
    const body = await createdBody(memoId);
    expect(body).toStartWith(userPrefix(userY));
    expect(await decryptBody(body)).toBe("Alice");
    await eraseUser(userY);
    expect(await decryptBody(body)).toBe(PII_ERASED_SENTINEL);
  });

  test("owner changed X to Y by the live path (newer event holds a Y copy): the older X value stays X-keyed, X's forget erases it", async () => {
    const userX = generateId();
    const userY = generateId();
    const memoId = await appendCreated({ ownerId: userX, body: "Alice" });
    armKms();
    await backfill();
    const copyUnderY = await encryptBody({ kind: "user", userId: userY }, "Alice");
    await appendUpdated(
      memoId,
      1,
      { ownerId: userY, body: copyUnderY },
      { id: memoId, ownerId: userX },
    );
    await seedMemoProjection(memoId, userY);

    const result = await backfill(REKEY);

    expect(result.failures).toEqual([]);
    expect(result.rekeyedFields).toBe(0);
    const body = await createdBody(memoId);
    expect(body).toStartWith(userPrefix(userX));
    await eraseUser(userX);
    expect(await decryptBody(body)).toBe(PII_ERASED_SENTINEL);
  });

  test("owner changed X to Y and a newer event cleared the field to null: the older X value is not re-keyed onto Y", async () => {
    const userX = generateId();
    const userY = generateId();
    const memoId = await appendCreated({ ownerId: userX, body: "Alice" });
    armKms();
    await backfill();
    await appendUpdated(memoId, 1, { ownerId: userY, body: null }, { id: memoId, ownerId: userX });
    await seedMemoProjection(memoId, userY, { body: null });

    const result = await backfill(REKEY);

    expect(result.failures).toEqual([]);
    expect(result.rekeyedFields).toBe(0);
    expect(await createdBody(memoId)).toStartWith(userPrefix(userX));
  });

  test("user-keyed jsonb value moves under the new projection owner and still decrypts to the same object", async () => {
    const userA = generateId();
    const userB = generateId();
    const memoId = await appendCreated({ ownerId: userA, answers });
    armKms();
    expect((await backfill()).failures).toEqual([]);
    expect(await createdAnswers(memoId)).toStartWith(userJsonPrefix(userA));
    await seedMemoProjection(memoId, userB);

    const result = await backfill(REKEY);

    expect(result.failures).toEqual([]);
    expect(result.rekeyedFields).toBe(1);
    const stored = await createdAnswers(memoId);
    expect(stored).toStartWith(userJsonPrefix(userB));
    expect(await decryptedAnswers(stored)).toEqual(answers);
  });

  test("user-keyed jsonb value of superseded history stays under its old owner unchanged", async () => {
    const userA = generateId();
    const userB = generateId();
    const memoId = await appendCreated({ ownerId: userA, answers });
    armKms();
    await backfill();
    const before = await createdAnswers(memoId);
    await appendUpdated(
      memoId,
      1,
      { ownerId: userB, answers: null },
      { id: memoId, ownerId: userA },
    );
    await seedMemoProjection(memoId, userB);

    const result = await backfill(REKEY);

    expect(result.failures).toEqual([]);
    expect(result.rekeyedFields).toBe(0);
    const stored = await createdAnswers(memoId);
    expect(stored).toBe(before);
    expect(await decryptedAnswers(stored)).toEqual(answers);
  });

  test("user-keyed value whose key is already erased becomes the erased sentinel", async () => {
    const userX = generateId();
    const memoId = await appendCreated({ ownerId: userX, body: "Alice" });
    await seedMemoProjection(memoId, generateId());
    armKms();
    await backfill();
    await eraseUser(userX);

    const result = await backfill(REKEY);

    expect(result.failures).toEqual([]);
    expect(result.rekeyedFields).toBe(0);
    expect(result.erasedFields).toBe(1);
    expect(await createdBody(memoId)).toBe(PII_ERASED_SENTINEL);
  });

  test("ownerless, then owned, then ownerless again: stays tenant-keyed (the live path would keep the last owner)", async () => {
    const userX = generateId();
    const memoId = await appendCreated({ body: "Alice" });
    await appendUpdated(memoId, 1, { ownerId: userX }, { id: memoId });
    await appendUpdated(memoId, 2, { ownerId: null }, { id: memoId, ownerId: userX });
    await seedMemoProjection(memoId, null);
    armKms();

    const result = await backfill(REKEY);

    expect(result.failures).toEqual([]);
    expect(result.rekeyedFields).toBe(0);
    expect(await createdBody(memoId)).toContain(`tenant:${TENANT}`);
  });

  test("follow-ups that omit the owner key (ownerless, owned, ownerless): the created value stays tenant-keyed", async () => {
    const userX = generateId();
    const memoId = await appendCreated({ body: "Alice" });
    await appendUpdated(memoId, 1, { body: "Bob" }, { id: memoId, body: "Alice" });
    await appendUpdated(memoId, 2, { ownerId: userX }, { id: memoId, body: "Bob" });
    await appendUpdated(memoId, 3, { body: "Carol" }, { id: memoId, body: "Bob", ownerId: userX });
    await seedMemoProjection(memoId, null);
    armKms();

    const result = await backfill(REKEY);

    expect(result.failures).toEqual([]);
    expect(result.rekeyedFields).toBe(0);
    // Documented rebuild-vs-live deviation: a rebuild keeps the value tenant-keyed, the live path
    // would have re-keyed it under X when the owner arrived.
    expect(await createdBody(memoId)).toContain(`tenant:${TENANT}`);
  });
});

// Updates carry only the changed keys in previous, so an update of body alone names no owner.
// The owner of that value is the one the stream had then, not the owner the row has today.
describe("backfillEventPiiEncryption: owner of a slim update is the stream's owner at that event", () => {
  test("values written under owner A stay under A after the owner moved to B", async () => {
    const ownerA = generateId();
    const ownerB = generateId();
    const memoId = await appendCreated({ ownerId: ownerA, body: null });
    await appendUpdated(memoId, 1, { body: "first note" }, { body: null });
    await appendUpdated(memoId, 2, { body: "second note" }, { body: "first note" });
    await appendUpdated(memoId, 3, { ownerId: ownerB }, { ownerId: ownerA });
    await seedMemoProjection(memoId, ownerB);
    armKms();

    const result = await backfill({ resolveOwnerFromProjection: true });

    expect(result.failures).toEqual([]);
    expect(result.ownerFromProjection).toBe(0);
    const events = await loadAggregate(testDb.db, memoId, TENANT);
    const bodyOf = (version: number, section: "changes" | "previous"): string => {
      const payload = events.find((event) => event.version === version)?.payload as
        | Record<string, Record<string, unknown>>
        | undefined;
      return String(payload?.[section]?.["body"]);
    };
    const values = [bodyOf(2, "changes"), bodyOf(3, "changes"), bodyOf(3, "previous")];
    for (const value of values) {
      expect(value).toStartWith(userPrefix(ownerA));
    }
    await eraseUser(ownerB);
    expect(await decryptBody(values[0] ?? "")).toBe("first note");
    await eraseUser(ownerA);
    for (const value of values) {
      expect(await decryptBody(value)).toBe(PII_ERASED_SENTINEL);
    }
  });
});
