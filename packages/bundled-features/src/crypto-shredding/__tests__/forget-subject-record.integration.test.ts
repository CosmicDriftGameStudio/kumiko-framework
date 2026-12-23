// crypto-shredding forget-subject over a "record" subject:
//
//   - a row-scoped field (personal: { of: "id" } → recordOwned) shreds via
//     forget-subject with { subject: { kind: "record", entity, id } }
//   - the raw kumiko_events ciphertext stays permanently under the
//     record:<entity>:<id> prefix — decrypting it separately proves the
//     erase, not just the projection read path
//   - the record namespace never collides with a "user" subject that
//     happens to share the same uuid

import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import {
  configurePiiSubjectKms,
  decryptPiiFieldValues,
  InMemoryKmsAdapter,
  isPiiCiphertext,
  PII_CIPHERTEXT_PREFIX,
  PII_ERASED_SENTINEL,
} from "@cosmicdrift/kumiko-framework/crypto";
import {
  asRawClient,
  buildEntityTable,
  createEventStoreExecutor,
  selectMany,
} from "@cosmicdrift/kumiko-framework/db";
import {
  createEntity,
  createTextField,
  defineFeature,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { FrameworkReasons } from "@cosmicdrift/kumiko-framework/errors";
import { append, eventsTable, loadAggregate } from "@cosmicdrift/kumiko-framework/event-store";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import { testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import {
  resetPiiSubjectKmsForTests,
  resetTestTables,
  setupTestStackForSuite,
} from "@cosmicdrift/kumiko-testing/helpers";
import { drainEventConsumers, type TestStack } from "@cosmicdrift/kumiko-testing/stack";
import { createConfigFeature } from "../../config/index.ts";
import {
  createDataRetentionFeature,
  tenantRetentionOverrideEntity,
  tenantRetentionOverrideTable,
} from "../../data-retention/index.ts";
import { createTenantFeature } from "../../tenant/index.ts";
import {
  RECORD_ENTITY_NOT_REGISTERED,
  SUBJECT_FORGET_DENIED_EVENT_NAME,
  SUBJECT_FORGOTTEN_EVENT_NAME,
  SUBJECT_KEY_ERASER_CONSUMER_NAME,
  TARGET_RECORD_NOT_ADMIN_TENANT,
  TARGET_RECORD_RETENTION_BLOCK_DELETE,
} from "../constants.ts";
import { createCryptoShreddingFeature } from "../feature.ts";

const FORGET = "crypto-shredding:write:forget-subject";
const RECORD_PROBE_ENTITY_NAME = "recordProbe";
const BLOCK_DELETE_PROBE_ENTITY_NAME = "blockDeleteProbe";
const OVERRIDE_PROBE_ENTITY_NAME = "overrideProbe";
const UPDATE_PROBE = `forget-subject-record-probe:write:record-probe:update`;
const REASON = "authority request #2786 (Art. 17 row-subject)";

// A row-scoped PII field: the row itself is the crypto subject.
const rowBodyField = createTextField({
  required: true,
  maxLength: 200,
  personal: { of: "id" },
  find: "none",
});

const recordProbeEntity = createEntity({
  name: "forgetSubjectRecordProbe",
  table: "read_forget_subject_record_probe",
  fields: { body: rowBodyField },
});
const recordProbeTable = buildEntityTable(recordProbeEntity);
const recordProbeFeature = defineFeature("forget-subject-record-probe", (r) => {
  r.crud(
    { ...recordProbeEntity, name: RECORD_PROBE_ENTITY_NAME },
    {
      verbs: { create: false, delete: false, detail: false, list: false },
      write: { access: { roles: ["DataProtectionOfficer"] } },
    },
  );
});

const blockDeleteProbeEntity = createEntity({
  name: "forgetSubjectBlockDeleteProbe",
  table: "read_forget_subject_blockdelete_probe",
  retention: { keepFor: "10y", strategy: "blockDelete" },
  fields: { body: rowBodyField },
});
const blockDeleteProbeTable = buildEntityTable(blockDeleteProbeEntity);
const blockDeleteProbeFeature = defineFeature("forget-subject-blockdelete-probe", (r) => {
  r.entity({ ...blockDeleteProbeEntity, name: BLOCK_DELETE_PROBE_ENTITY_NAME });
});

// Declares no retention itself; the tenant override below adds the hold.
const overrideProbeEntity = createEntity({
  name: "forgetSubjectOverrideProbe",
  table: "read_forget_subject_override_probe",
  fields: { body: rowBodyField },
});
const overrideProbeTable = buildEntityTable(overrideProbeEntity);
const overrideProbeFeature = defineFeature("forget-subject-override-probe", (r) => {
  r.entity({ ...overrideProbeEntity, name: OVERRIDE_PROBE_ENTITY_NAME });
});

const recordProbeExecutor = (entityName = RECORD_PROBE_ENTITY_NAME) =>
  createEventStoreExecutor(recordProbeTable, recordProbeEntity, { entityName });

const blockDeleteProbeExecutor = () =>
  createEventStoreExecutor(blockDeleteProbeTable, blockDeleteProbeEntity, {
    entityName: BLOCK_DELETE_PROBE_ENTITY_NAME,
  });

const dpoIn = (tenantId: TenantId, idSuffix: number) => ({
  id: `cccccccc-cccc-4ccc-8ccc-00000000000${idSuffix}`,
  tenantId,
  roles: ["DataProtectionOfficer"],
});

const TENANT: TenantId = testTenantId(21);
const dpoUser = dpoIn(TENANT, 1);

function systemDb(on: TestStack, tenantId: TenantId) {
  return createTenantDb({
    db: on.db,
    tenantId,
    mode: "system",
    reason: "test seeds and inspects subject records across tenants around forget",
  });
}

async function createRow(
  executor: ReturnType<typeof recordProbeExecutor>,
  body: string,
  author: typeof dpoUser,
  tenantDb: ReturnType<typeof systemDb>,
) {
  const created = await executor.create({ body }, author, tenantDb);
  if (!created.isSuccess) throw new Error("create failed");
  return String(created.data.id);
}

const recordSubject = (entity: string, id: string) => ({ kind: "record", entity, id }) as const;
type Subject = ReturnType<typeof recordSubject> | { kind: "user"; userId: string };

function forget(on: TestStack, subject: Subject, as: typeof dpoUser) {
  return on.http.writeOk<{ subjectKey: string }>(FORGET, { subject, reason: REASON }, as);
}

function forgetErr(on: TestStack, subject: Subject, as: typeof dpoUser) {
  return on.http.writeErr(FORGET, { subject, reason: REASON }, as);
}

const reasonOf = (err: { details?: unknown }) =>
  (err.details as { reason?: string } | undefined)?.reason;

async function eventsOfType(on: TestStack, type: string) {
  return (await selectMany(on.db, eventsTable, { type })) as Array<{
    payload: Record<string, unknown>;
  }>;
}

let kms: InMemoryKmsAdapter;

const stack = setupTestStackForSuite(() => ({
  features: [createCryptoShreddingFeature(), recordProbeFeature],
}));

// Runs for every describe below, so each test starts with a fresh KMS.
beforeEach(async () => {
  await resetTestTables(stack.db, [recordProbeTable, eventsTable]);
  kms = new InMemoryKmsAdapter();
  configurePiiSubjectKms(kms);
});

afterEach(() => {
  resetPiiSubjectKmsForTests();
});

describe("crypto-shredding :: forget-subject (record subject)", () => {
  const detailBody = async (rowId: string) =>
    (await recordProbeExecutor().detail({ id: rowId }, dpoUser, systemDb(stack, TENANT)))?.["body"];

  test("erases the row's ciphertext under the record namespace, proven via decrypt; a same-uuid user-forget never touches it", async () => {
    const plaintext = "confidential support note";
    const tenantDb = systemDb(stack, TENANT);
    const rowId = await createRow(recordProbeExecutor(), plaintext, dpoUser, tenantDb);
    expect(await detailBody(rowId)).toBe(plaintext);

    // Checked BEFORE the record subject is touched: record:<entity>:<id> and user:<id> are
    // different DEKs even when the uuid is identical.
    await stack.http.writeOk(
      FORGET,
      { subject: { kind: "user", userId: rowId }, reason: REASON },
      dpoUser,
    );
    expect(await detailBody(rowId)).toBe(plaintext);

    const recordSubjectKey = `record:${RECORD_PROBE_ENTITY_NAME}:${rowId}`;
    const result = await forget(stack, recordSubject(RECORD_PROBE_ENTITY_NAME, rowId), dpoUser);
    expect(result.subjectKey).toBe(recordSubjectKey);

    await drainEventConsumers(stack, [SUBJECT_KEY_ERASER_CONSUMER_NAME]);
    expect(await detailBody(rowId)).toBe(PII_ERASED_SENTINEL);

    // The raw event ciphertext stays forever, so decrypting it proves the erase itself.
    const createdEvents = (await selectMany(stack.db, eventsTable, {
      aggregateId: rowId,
      type: `${RECORD_PROBE_ENTITY_NAME}.created`,
    })) as Array<{ payload: Record<string, unknown> }>;
    expect(createdEvents).toHaveLength(1);
    const rawBody = createdEvents[0]?.payload["body"];
    expect(typeof rawBody).toBe("string");
    expect(isPiiCiphertext(rawBody)).toBe(true);
    expect(String(rawBody)).toStartWith(`${PII_CIPHERTEXT_PREFIX}${recordSubjectKey}:`);
    expect(String(rawBody)).not.toContain(plaintext);

    const decrypted = await decryptPiiFieldValues({ body: rawBody }, ["body"], kms, {
      requestId: "test",
    });
    expect(decrypted["body"]).toBe(PII_ERASED_SENTINEL);

    // Audit trail: the bystander user-forget appended its own event under the same rowId,
    // so the record subject's event is looked up by subjectKey.
    const recordForgottenEvent = (await eventsOfType(stack, SUBJECT_FORGOTTEN_EVENT_NAME)).find(
      (e) => e.payload["subjectKey"] === recordSubjectKey,
    );
    expect(recordForgottenEvent?.payload).toMatchObject({
      subjectKey: recordSubjectKey,
      reason: REASON,
      forgottenBy: dpoUser.id,
    });
  });

  // update() encrypts the NEW plaintext and needs a DEK; a tombstoned subject throws
  // KeyErasedError, which must surface as 409 subject_erased, not as an unhandled 500.
  test("update on an already-shredded row answers 409 subject_erased instead of writing a fresh plaintext value", async () => {
    const tenantDb = systemDb(stack, TENANT);
    const rowId = await createRow(recordProbeExecutor(), "pre-shred content", dpoUser, tenantDb);

    await forget(stack, recordSubject(RECORD_PROBE_ENTITY_NAME, rowId), dpoUser);
    await drainEventConsumers(stack, [SUBJECT_KEY_ERASER_CONSUMER_NAME]);

    // The current stream version, so the 409 comes from the erased key, not a stale version.
    const streamEvents = (await selectMany(stack.db, eventsTable, {
      aggregateId: rowId,
    })) as Array<{ version: number }>;
    const streamVersion = Math.max(...streamEvents.map((e) => e.version));

    const err = await stack.http.writeErr(
      UPDATE_PROBE,
      { id: rowId, version: streamVersion, changes: { body: "post-shred content" } },
      dpoUser,
    );
    expect(err.httpStatus).toBe(409);
    expect(reasonOf(err)).toBe(FrameworkReasons.subjectErased);
  });
});

// The record branch fails open without the tenant feature, so denial tests need a stack that
// mounts it.
describe("crypto-shredding :: forget-subject (record subject) tenant gate", () => {
  const GATE_TENANT_A: TenantId = testTenantId(22);
  const GATE_TENANT_B: TenantId = testTenantId(23);
  const dpoTenantA = dpoIn(GATE_TENANT_A, 2);
  const dpoTenantB = dpoIn(GATE_TENANT_B, 3);

  const gateStack = setupTestStackForSuite(() => ({
    features: [
      createCryptoShreddingFeature(),
      createConfigFeature(),
      createTenantFeature(),
      recordProbeFeature,
    ],
  }));

  beforeEach(async () => {
    await resetTestTables(gateStack.db, [recordProbeTable, eventsTable]);
  });

  const createInTenantA = (body: string, entityName?: string) =>
    createRow(
      recordProbeExecutor(entityName),
      body,
      dpoTenantA,
      systemDb(gateStack, GATE_TENANT_A),
    );

  test("DPO from another tenant cannot forget a record subject owned by a foreign tenant → denied, key survives", async () => {
    const plaintext = "tenant A confidential note";
    const rowId = await createInTenantA(plaintext);

    const subject = recordSubject(RECORD_PROBE_ENTITY_NAME, rowId);
    const err = await forgetErr(gateStack, subject, dpoTenantB);
    expect(err.httpStatus).toBe(403);
    expect(reasonOf(err)).toBe(TARGET_RECORD_NOT_ADMIN_TENANT);

    const stillReadable = await recordProbeExecutor().detail(
      { id: rowId },
      dpoTenantA,
      systemDb(gateStack, GATE_TENANT_A),
    );
    expect(stillReadable?.["body"]).toBe(plaintext);
  });

  test("record subject naming an unregistered entity is denied, not resolved into raw SQL", async () => {
    const subject = recordSubject("notARegisteredEntity", crypto.randomUUID());
    const err = await forgetErr(gateStack, subject, dpoTenantA);
    expect(err.httpStatus).toBe(403);
    expect(reasonOf(err)).toBe(RECORD_ENTITY_NOT_REGISTERED);
  });

  test("DPO of the owning tenant may forget a record whose projection row was hard-deleted; a foreign DPO may not", async () => {
    const rowId = await createInTenantA("deleted soon");
    await asRawClient(gateStack.db).unsafe(
      "DELETE FROM read_forget_subject_record_probe WHERE id = $1",
      [rowId],
    );
    const subject = recordSubject(RECORD_PROBE_ENTITY_NAME, rowId);

    const denied = await forgetErr(gateStack, subject, dpoTenantB);
    expect(reasonOf(denied)).toBe(TARGET_RECORD_NOT_ADMIN_TENANT);

    const result = await forget(gateStack, subject, dpoTenantA);
    expect(result.subjectKey).toBe(`record:${RECORD_PROBE_ENTITY_NAME}:${rowId}`);
  });

  test("a custom aggregate without a registered entity is forgettable by the owning tenant's DPO only", async () => {
    const unregistered = "unregisteredSignal";
    const id = await createInTenantA("custom aggregate note", unregistered);
    const subject = recordSubject(unregistered, id);

    const denied = await forgetErr(gateStack, subject, dpoTenantB);
    expect(reasonOf(denied)).toBe(RECORD_ENTITY_NOT_REGISTERED);

    const result = await forget(gateStack, subject, dpoTenantA);
    expect(result.subjectKey).toBe(`record:${unregistered}:${subject.id}`);
  });

  test("an aggregate id with events in two tenants is not provably owned: even the original owner's DPO is denied", async () => {
    const shared = "unregisteredSharedId";
    const subject = recordSubject(shared, await createInTenantA("tenant A note", shared));

    // Tenant B opens its own stream under the same aggregate id (the unique index is per
    // tenant, so nothing stops it).
    const [tenantAEvent] = await loadAggregate(gateStack.db, subject.id, GATE_TENANT_A);
    if (!tenantAEvent) throw new Error("tenant A v1 event missing");
    await append(gateStack.db, {
      tenantId: GATE_TENANT_B,
      aggregateId: tenantAEvent.aggregateId,
      aggregateType: tenantAEvent.aggregateType,
      expectedVersion: 0,
      type: tenantAEvent.type,
      eventVersion: tenantAEvent.eventVersion,
      payload: tenantAEvent.payload,
      metadata: { userId: tenantAEvent.metadata.userId },
    });

    for (const dpo of [dpoTenantB, dpoTenantA]) {
      const denied = await forgetErr(gateStack, subject, dpo);
      expect(denied.httpStatus).toBe(403);
      expect(reasonOf(denied)).toBe(RECORD_ENTITY_NOT_REGISTERED);
    }
    expect(await eventsOfType(gateStack, SUBJECT_FORGOTTEN_EVENT_NAME)).toHaveLength(0);
  });
});

// blockDelete must win over a row shred. No tenant feature here, so the denial is proven
// independent of the tenant gate.
describe("crypto-shredding :: forget-subject (record subject) retention gate", () => {
  const RETENTION_TENANT: TenantId = testTenantId(24);
  const dpoRetentionUser = dpoIn(RETENTION_TENANT, 4);
  // The gate also runs after the SystemAdmin early return of the tenant-scope check.
  const systemAdminUser = { ...dpoIn(RETENTION_TENANT, 5), roles: ["SystemAdmin"] };

  const retentionStack = setupTestStackForSuite(() => ({
    features: [createCryptoShreddingFeature(), blockDeleteProbeFeature],
  }));

  beforeEach(async () => {
    await resetTestTables(retentionStack.db, [blockDeleteProbeTable, eventsTable]);
  });

  // The load-bearing claim: the data survived, not merely that the request returned 403.
  async function expectShredRefused(plaintext: string, actor: typeof dpoUser) {
    const tenantDb = systemDb(retentionStack, RETENTION_TENANT);
    const rowId = await createRow(
      blockDeleteProbeExecutor(),
      plaintext,
      dpoRetentionUser,
      tenantDb,
    );

    const subject = recordSubject(BLOCK_DELETE_PROBE_ENTITY_NAME, rowId);
    const err = await forgetErr(retentionStack, subject, actor);
    expect(err.httpStatus).toBe(403);
    expect(reasonOf(err)).toBe(TARGET_RECORD_RETENTION_BLOCK_DELETE);

    const stillReadable = await blockDeleteProbeExecutor().detail(
      { id: rowId },
      dpoRetentionUser,
      tenantDb,
    );
    expect(stillReadable?.["body"]).toBe(plaintext);
  }

  test("blockDelete entity refuses the shred — key and plaintext survive, denial is audited", async () => {
    await expectShredRefused("ledger entry naming a third party", dpoRetentionUser);

    const denied = await eventsOfType(retentionStack, SUBJECT_FORGET_DENIED_EVENT_NAME);
    expect(denied).toHaveLength(1);
    expect(denied[0]?.payload).toMatchObject({
      subjectKind: "record",
      denial: TARGET_RECORD_RETENTION_BLOCK_DELETE,
      reason: REASON,
      forgottenBy: dpoRetentionUser.id,
    });
  });

  test("blockDelete entity refuses the shred for SystemAdmin too — plaintext stays readable", async () => {
    await expectShredRefused("ledger entry under legal hold", systemAdminUser);
  });
});

// The entity declares no retention, but the owning tenant's data-retention override is
// blockDelete.
describe("crypto-shredding :: forget-subject (record subject) tenant retention policy", () => {
  const POLICY_TENANT: TenantId = testTenantId(25);
  const dpoPolicyUser = dpoIn(POLICY_TENANT, 5);

  const policyStack = setupTestStackForSuite(() => ({
    features: [createCryptoShreddingFeature(), createDataRetentionFeature(), overrideProbeFeature],
  }));

  beforeEach(async () => {
    await resetTestTables(policyStack.db, [
      overrideProbeTable,
      tenantRetentionOverrideTable,
      eventsTable,
    ]);
  });

  const seedProbeRow = () =>
    createRow(
      createEventStoreExecutor(overrideProbeTable, overrideProbeEntity, {
        entityName: OVERRIDE_PROBE_ENTITY_NAME,
      }),
      "invoice text",
      dpoPolicyUser,
      systemDb(policyStack, POLICY_TENANT),
    );

  test("tenant override blockDelete refuses the shred and is audited", async () => {
    const rowId = await seedProbeRow();
    const overrideCreated = await createEventStoreExecutor(
      tenantRetentionOverrideTable,
      tenantRetentionOverrideEntity,
      { entityName: "tenant-retention-override" },
    ).create(
      {
        entityName: OVERRIDE_PROBE_ENTITY_NAME,
        config: JSON.stringify({ keepFor: "10y", strategy: "blockDelete" }),
        reason: "legal hold",
        tenantId: POLICY_TENANT,
      },
      { ...dpoPolicyUser, roles: ["SystemAdmin"] },
      systemDb(policyStack, POLICY_TENANT),
    );
    if (!overrideCreated.isSuccess) throw new Error("override create failed");

    const subject = recordSubject(OVERRIDE_PROBE_ENTITY_NAME, rowId);
    const err = await forgetErr(policyStack, subject, dpoPolicyUser);
    expect(err.httpStatus).toBe(403);
    expect(reasonOf(err)).toBe(TARGET_RECORD_RETENTION_BLOCK_DELETE);
    expect(await eventsOfType(policyStack, SUBJECT_FORGET_DENIED_EVENT_NAME)).toHaveLength(1);
  });

  test("without any blockDelete policy the shred still proceeds", async () => {
    const rowId = await seedProbeRow();
    const res = await policyStack.http.write(
      FORGET,
      { subject: recordSubject(OVERRIDE_PROBE_ENTITY_NAME, rowId), reason: REASON },
      dpoPolicyUser,
    );
    expect(res.status).toBe(200);
  });
});
