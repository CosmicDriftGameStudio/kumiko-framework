// crypto-shredding forget-subject — end-to-end over real HTTP dispatch:
//
//   - DPO erases a user subject → DEK gone (getKey throws KeyErased),
//     subject-forgotten audit event appended
//   - tenant subjects shred the same way
//   - repeat forget is a no-op erase but still audited
//   - no KMS configured → 500 with actionable message
//   - Member role → 403 (DPO/SystemAdmin only)

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";

import {
  computeBlindIndex,
  configureBlindIndexKey,
  configurePiiSubjectKms,
  InMemoryKmsAdapter,
} from "@cosmicdrift/kumiko-framework/crypto";
import {
  buildEntityTable,
  createEventStoreExecutor,
  fetchOne,
  insertOne,
  selectMany,
} from "@cosmicdrift/kumiko-framework/db";
import {
  createEntity,
  createTextField,
  defineFeature,
  SYSTEM_TENANT_ID,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import { reindexEntity } from "@cosmicdrift/kumiko-framework/search";
import { createMeilisearchAdapter } from "@cosmicdrift/kumiko-framework/search/meilisearch";
import { TestUsers, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { generateId } from "@cosmicdrift/kumiko-framework/utils";
import {
  resetBlindIndexKeyForTests,
  resetPiiSubjectKmsForTests,
  resetTestTables,
} from "@cosmicdrift/kumiko-testing/helpers";
import {
  drainEventConsumers,
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { createAuthFoundationFeature } from "../../auth-foundation/index.ts";
import { createConfigFeature } from "../../config/index.ts";
import { createPersonalAccessTokensFeature } from "../../personal-access-tokens/feature.ts";
import { apiTokenEntity, apiTokenTable } from "../../personal-access-tokens/schema/api-token.ts";
import { createTenantFeature } from "../../tenant/index.ts";
import { tenantInvitationEntity } from "../../tenant/invitation-table.ts";
import { tenantMembershipsTable } from "../../tenant/membership-table.ts";
import { seedTenantMembership } from "../../tenant/seeding.ts";
import { createUserFeature } from "../../user/feature.ts";
import { USER_STATUS, userEntity, userTable } from "../../user/index.ts";
import { seedUser } from "../../user/seeding.ts";
import {
  SUBJECT_FORGET_DENIED_EVENT_NAME,
  SUBJECT_FORGOTTEN_EVENT_NAME,
  SUBJECT_KEY_ERASER_CONSUMER_NAME,
  TARGET_TENANT_NOT_ADMIN_TENANT,
} from "../constants.ts";
import { createCryptoShreddingFeature } from "../feature.ts";

const FORGET = "crypto-shredding:write:forget-subject";

let stack: TestStack;
let kms: InMemoryKmsAdapter;

const TENANT: TenantId = testTenantId(1);
const TARGET_USER_ID = "aaaaaaaa-aaaa-4aaa-8aaa-000000000001";
const TARGET_TENANT_ID = "aaaaaaaa-aaaa-4aaa-8aaa-0000000000a1";
const REASON = "authority request #42 (Art. 17)";

const dpoUser = {
  id: "aaaaaaaa-aaaa-4aaa-8aaa-0000000000d1",
  tenantId: TENANT,
  roles: ["DataProtectionOfficer"],
};

const memberUser = {
  id: "aaaaaaaa-aaaa-4aaa-8aaa-0000000000e1",
  tenantId: TENANT,
  roles: ["Member"],
};

beforeAll(async () => {
  stack = await setupTestStack({ features: [createCryptoShreddingFeature()] });
});

afterAll(async () => {
  await stack.cleanup();
});

beforeEach(async () => {
  await resetTestTables(stack.db, [eventsTable]);
  kms = new InMemoryKmsAdapter();
  configurePiiSubjectKms(kms);
});

afterEach(() => {
  resetPiiSubjectKmsForTests();
  resetBlindIndexKeyForTests();
});

async function forgottenEvents(): Promise<Array<{ payload: Record<string, unknown> }>> {
  return (await selectMany(stack.db, eventsTable, {
    type: SUBJECT_FORGOTTEN_EVENT_NAME,
  })) as Array<{ payload: Record<string, unknown> }>;
}

// Parameterized (unlike forgottenEvents) because the denial-audit tests
// below run against both this file's top-level stack and the separate
// tenant+user-mounted stack further down — each has its own events table.
async function deniedEvents(
  db: TestStack["db"] = stack.db,
): Promise<Array<{ payload: Record<string, unknown>; tenantId: string; aggregateId: string }>> {
  return (await selectMany(db, eventsTable, {
    type: SUBJECT_FORGET_DENIED_EVENT_NAME,
  })) as Array<{ payload: Record<string, unknown>; tenantId: string; aggregateId: string }>;
}

describe("crypto-shredding :: forget-subject", () => {
  test("DPO forgets a user subject → key erased + audit event", async () => {
    const subject = { kind: "user", userId: TARGET_USER_ID } as const;
    await kms.createKey(subject);

    const result = await stack.http.writeOk<{ subjectKey: string }>(
      FORGET,
      { subject, reason: REASON },
      dpoUser,
    );
    expect(result.subjectKey).toBe(`user:${TARGET_USER_ID}`);

    await drainEventConsumers(stack, [SUBJECT_KEY_ERASER_CONSUMER_NAME]);
    await expect(kms.getKey(subject)).rejects.toThrow("Subject key erased");

    const events = await forgottenEvents();
    expect(events).toHaveLength(1);
    expect(events[0]?.payload).toMatchObject({
      subjectKey: `user:${TARGET_USER_ID}`,
      reason: REASON,
      forgottenBy: dpoUser.id,
    });
  });

  test("tenant subject shreds the same way (DPO's own tenant)", async () => {
    const subject = { kind: "tenant", tenantId: TENANT } as const;
    await kms.createKey({ kind: "tenant", tenantId: TENANT });

    const result = await stack.http.writeOk<{ subjectKey: string }>(
      FORGET,
      { subject, reason: REASON },
      dpoUser,
    );
    expect(result.subjectKey).toBe(`tenant:${TENANT}`);

    await drainEventConsumers(stack, [SUBJECT_KEY_ERASER_CONSUMER_NAME]);
    await expect(kms.getKey({ kind: "tenant", tenantId: TENANT })).rejects.toThrow(
      "Subject key erased",
    );
  });

  // DataProtectionOfficer is tenant-scoped — a DPO who learns a
  // foreign tenant's id (export, support ticket, log line) must not be able
  // to destroy that tenant's subject key.
  test("DPO cannot forget a different tenant's subject → 403", async () => {
    const subject = { kind: "tenant", tenantId: TARGET_TENANT_ID } as const;
    await kms.createKey({ kind: "tenant", tenantId: TARGET_TENANT_ID as TenantId });

    const err = await stack.http.writeErr(FORGET, { subject, reason: REASON }, dpoUser);
    expect(err.httpStatus).toBe(403);

    await expect(
      kms.getKey({ kind: "tenant", tenantId: TARGET_TENANT_ID as TenantId }),
    ).resolves.toBeTruthy();
  });

  // The denial audit event used to be appended via
  // ctx.events.unsafeAppend, inside the same tx the denial then rolled back —
  // the store stayed empty even though a cross-tenant probe was denied.
  test("cross-tenant denial (kind=tenant) still leaves an audit event that survives the rollback", async () => {
    const subject = { kind: "tenant", tenantId: TARGET_TENANT_ID } as const;
    await kms.createKey({ kind: "tenant", tenantId: TARGET_TENANT_ID as TenantId });

    const err = await stack.http.writeErr(FORGET, { subject, reason: REASON }, dpoUser);
    expect(err.httpStatus).toBe(403);

    const denied = await deniedEvents();
    expect(denied).toHaveLength(1);
    expect(denied[0]?.payload).toMatchObject({
      subjectKind: "tenant",
      reason: REASON,
      forgottenBy: dpoUser.id,
      actorTenantId: dpoUser.tenantId,
      denial: TARGET_TENANT_NOT_ADMIN_TENANT,
    });
    // The row itself must land in the actor's tenant, not the probed one: the raw runner
    // bypasses TenantDb scoping, so the payload alone does not prove this.
    expect(denied[0]?.tenantId).toBe(dpoUser.tenantId);
    expect(denied[0]?.tenantId).not.toBe(TARGET_TENANT_ID);
    expect(denied[0]?.aggregateId).not.toBe(dpoUser.id);
  });

  test("SystemAdmin bypasses the tenant-scope guard", async () => {
    const subject = { kind: "tenant", tenantId: TARGET_TENANT_ID } as const;
    await kms.createKey({ kind: "tenant", tenantId: TARGET_TENANT_ID as TenantId });

    const result = await stack.http.writeOk<{ subjectKey: string }>(
      FORGET,
      { subject, reason: REASON },
      TestUsers.systemAdmin,
    );
    expect(result.subjectKey).toBe(`tenant:${TARGET_TENANT_ID}`);
    await drainEventConsumers(stack, [SUBJECT_KEY_ERASER_CONSUMER_NAME]);
    await expect(kms.getKey(subject)).rejects.toThrow("Subject key erased");
  });

  test("repeat forget: erase is a no-op but each attempt is audited", async () => {
    const subject = { kind: "user", userId: TARGET_USER_ID } as const;
    await kms.createKey(subject);

    await stack.http.writeOk(FORGET, { subject, reason: REASON }, dpoUser);
    await stack.http.writeOk(FORGET, { subject, reason: `${REASON} (repeat)` }, dpoUser);

    expect(await forgottenEvents()).toHaveLength(2);
  });

  // resolveTenantScopeDenial's `!features.has("tenant")`
  // branch is a deliberate fail-open for single-/no-tenant apps — this
  // block's stack (top of file) only mounts crypto-shredding, so there is no
  // membership table to check a "user" subject against. Every "user"-kind
  // test above already exercises this path implicitly; this test names and
  // locks the behavior explicitly so a future refactor that tries to add a
  // membership check here doesn't silently start 500ing/denying instead.
  test("fail-open: user subject forget allowed when tenant feature isn't mounted", async () => {
    const subject = { kind: "user", userId: TARGET_USER_ID } as const;
    await kms.createKey(subject);

    const result = await stack.http.writeOk<{ subjectKey: string }>(
      FORGET,
      { subject, reason: REASON },
      dpoUser,
    );
    expect(result.subjectKey).toBe(`user:${TARGET_USER_ID}`);
  });

  test("no KMS configured → 500 with boot hint", async () => {
    resetPiiSubjectKmsForTests();

    const err = await stack.http.writeErr(
      FORGET,
      { subject: { kind: "user", userId: TARGET_USER_ID }, reason: REASON },
      dpoUser,
    );
    expect(err.httpStatus).toBe(500);
  });

  test("Member role → 403", async () => {
    const err = await stack.http.writeErr(
      FORGET,
      { subject: { kind: "user", userId: TARGET_USER_ID }, reason: REASON },
      memberUser,
    );
    expect(err.httpStatus).toBe(403);
  });

  test("reason shorter than 10 chars → schema reject", async () => {
    const err = await stack.http.writeErr(
      FORGET,
      { subject: { kind: "user", userId: TARGET_USER_ID }, reason: "short" },
      dpoUser,
    );
    expect(err.httpStatus).toBe(400);
  });
});

// forget-subject's ctx.services.searchAdapter wiring (forget-subject.write.ts
// → purgeSearchDocumentsForSubject) had zero end-to-end coverage — a broken
// extension registration would silently turn the whole GDPR search purge
// into a no-op. Own stack (own entity feature) so it doesn't perturb the
// scenarios above.
describe("crypto-shredding :: forget-subject purges the derived search index", () => {
  const probeEntity = createEntity({
    name: "forgetSubjectSearchProbe",
    table: "read_forget_subject_search_probe",
    fields: {
      ownerId: createTextField({ required: true, personal: false, reason: "pseudonymous_fk" }),
      userNote: createTextField({
        required: true,
        maxLength: 100,
        personal: { of: "ownerId" },
        find: "fuzzy",
      }),
      tenantNote: createTextField({
        required: true,
        maxLength: 100,
        personal: "tenant",
        find: "fuzzy",
      }),
    },
  });
  const probeTable = buildEntityTable(probeEntity);
  const probeFeature = defineFeature("forget-subject-search-probe", (r) => {
    r.entity({ ...probeEntity, name: "probe" });
  });

  let searchStack: TestStack;
  let searchKms: InMemoryKmsAdapter;
  const admin = TestUsers.admin;

  beforeAll(async () => {
    searchStack = await setupTestStack({
      features: [createCryptoShreddingFeature(), probeFeature],
    });
    await unsafeCreateEntityTable(searchStack.db, probeEntity, "probe");
  });

  afterAll(async () => {
    await searchStack.cleanup();
  });

  beforeEach(() => {
    searchKms = new InMemoryKmsAdapter();
    configurePiiSubjectKms(searchKms);
  });

  afterEach(() => {
    resetPiiSubjectKmsForTests();
  });

  function probeExecutor() {
    return createEventStoreExecutor(probeTable, probeEntity, {
      entityName: "probe",
      searchAdapter: searchStack.search,
    });
  }

  function probeTenantDb() {
    return createTenantDb({
      db: searchStack.db,
      tenantId: admin.tenantId,
      mode: "system",
      reason: "test seeds and inspects subject data across tenants around forget",
    });
  }

  test("forget-subject over HTTP purges userOwned rows from the search index", async () => {
    const ownerId = crypto.randomUUID();
    const userNote = "UniqueUserOwnedNote1611";
    const created = await probeExecutor().create(
      { ownerId, userNote, tenantNote: "irrelevant-tenant-note" },
      admin,
      probeTenantDb(),
    );
    if (!created.isSuccess) throw new Error("create failed");
    const id = String(created.data.id);

    await searchStack.eventDispatcher?.runOnce();
    expect(
      (await searchStack.search.search(admin.tenantId, userNote, { filterType: "probe" })).some(
        (h) => String(h.entityId) === id,
      ),
    ).toBe(true);

    await searchStack.http.writeOk(
      FORGET,
      { subject: { kind: "user", userId: ownerId }, reason: REASON },
      dpoUser,
    );

    const after = await searchStack.search.search(admin.tenantId, userNote, {
      filterType: "probe",
    });
    expect(after.some((h) => String(h.entityId) === id)).toBe(false);
  });

  test("forget-subject over HTTP purges tenantOwned rows from the search index", async () => {
    const tenantNote = "UniqueTenantOwnedNote1611";
    const created = await probeExecutor().create(
      { ownerId: crypto.randomUUID(), userNote: "irrelevant-user-note", tenantNote },
      admin,
      probeTenantDb(),
    );
    if (!created.isSuccess) throw new Error("create failed");
    const id = String(created.data.id);

    await searchStack.eventDispatcher?.runOnce();
    expect(
      (await searchStack.search.search(admin.tenantId, tenantNote, { filterType: "probe" })).some(
        (h) => String(h.entityId) === id,
      ),
    ).toBe(true);

    await searchStack.http.writeOk(
      FORGET,
      { subject: { kind: "tenant", tenantId: admin.tenantId }, reason: REASON },
      dpoUser,
    );

    const after = await searchStack.search.search(admin.tenantId, tenantNote, {
      filterType: "probe",
    });
    expect(after.some((h) => String(h.entityId) === id)).toBe(false);
  });

  test("the key eraser removes a document indexed again between forget and key erase", async () => {
    const ownerId = crypto.randomUUID();
    const userNote = "UniqueWindowNote2012";
    const created = await probeExecutor().create(
      { ownerId, userNote, tenantNote: "irrelevant-window-note" },
      admin,
      probeTenantDb(),
    );
    if (!created.isSuccess) throw new Error("create failed");
    const id = String(created.data.id);

    await searchStack.http.writeOk(
      FORGET,
      { subject: { kind: "user", userId: ownerId }, reason: REASON },
      dpoUser,
    );
    // A write while the key still lives re-indexes the plaintext; simulated by indexing directly.
    await searchStack.search.index(admin.tenantId, {
      entityType: "probe",
      entityId: id,
      weight: 1,
      fields: { userNote },
    });
    expect(
      (await searchStack.search.search(admin.tenantId, userNote, { filterType: "probe" })).some(
        (h) => String(h.entityId) === id,
      ),
    ).toBe(true);

    await drainEventConsumers(searchStack, [SUBJECT_KEY_ERASER_CONSUMER_NAME]);

    const after = await searchStack.search.search(admin.tenantId, userNote, {
      filterType: "probe",
    });
    expect(after.some((h) => String(h.entityId) === id)).toBe(false);
  });
});

// Unreachable Meilisearch: the purge fails with a genuine connection error.
describe("crypto-shredding :: forget-subject when the search purge fails", () => {
  const probeEntity = createEntity({
    name: "forgetSubjectFailingSearchProbe",
    table: "read_forget_subject_failing_search_probe",
    fields: {
      ownerId: createTextField({ required: true, personal: false, reason: "pseudonymous_fk" }),
      userNote: createTextField({
        required: true,
        maxLength: 100,
        personal: { of: "ownerId" },
        find: "fuzzy",
      }),
    },
  });
  const probeTable = buildEntityTable(probeEntity);
  const probeFeature = defineFeature("forget-subject-failing-search-probe", (r) => {
    r.entity({ ...probeEntity, name: "probe" });
  });

  let failingStack: TestStack;

  beforeAll(async () => {
    failingStack = await setupTestStack({
      features: [createCryptoShreddingFeature(), probeFeature],
      extraContext: {
        searchAdapter: createMeilisearchAdapter({ url: "http://127.0.0.1:1", apiKey: "unused" }),
      },
    });
    await unsafeCreateEntityTable(failingStack.db, probeEntity, "probe");
  });

  afterAll(async () => {
    await failingStack.cleanup();
  });

  let kms: InMemoryKmsAdapter;

  beforeEach(() => {
    kms = new InMemoryKmsAdapter();
    configurePiiSubjectKms(kms);
  });

  afterEach(() => {
    resetPiiSubjectKmsForTests();
  });

  test("a failing search purge rolls the whole forget back: no audit event, key still readable", async () => {
    const ownerId = crypto.randomUUID();
    const admin = TestUsers.admin;
    const created = await createEventStoreExecutor(probeTable, probeEntity, {
      entityName: "probe",
    }).create(
      { ownerId, userNote: "SweepFailureNote" },
      admin,
      createTenantDb({
        db: failingStack.db,
        tenantId: admin.tenantId,
        mode: "system",
        reason: "test seeds and inspects subject data across tenants around forget",
      }),
    );
    if (!created.isSuccess) throw new Error("create failed");

    const res = await failingStack.http.write(
      FORGET,
      { subject: { kind: "user", userId: ownerId }, reason: REASON },
      dpoUser,
    );
    expect((await res.json()).isSuccess).toBe(false);

    const events = (
      (await selectMany(failingStack.db, eventsTable, {
        type: SUBJECT_FORGOTTEN_EVENT_NAME,
      })) as Array<{ payload: Record<string, unknown> }>
    ).filter((e) => e.payload["subjectKey"] === `user:${ownerId}`);
    expect(events).toHaveLength(0);

    await drainEventConsumers(failingStack, [SUBJECT_KEY_ERASER_CONSUMER_NAME]);
    await expect(kms.getKey({ kind: "user", userId: ownerId })).resolves.toBeDefined();
  });
});
// A failing sweep makes the handler throw and roll its transaction back, the
// login door (status + PATs) included.
describe("crypto-shredding :: forget-subject with a failing search purge leaves the login door untouched", () => {
  const probeEntity = createEntity({
    name: "forgetSubjectDoorFailingSearchProbe",
    table: "read_forget_subject_door_failing_search_probe",
    fields: {
      ownerId: createTextField({ required: true, personal: false, reason: "pseudonymous_fk" }),
      userNote: createTextField({
        required: true,
        maxLength: 100,
        personal: { of: "ownerId" },
        find: "fuzzy",
      }),
    },
  });
  const probeTable = buildEntityTable(probeEntity);
  const probeFeature = defineFeature("forget-subject-door-failing-search-probe", (r) => {
    r.entity({ ...probeEntity, name: "probe" });
  });

  let doorStack: TestStack;

  beforeAll(async () => {
    doorStack = await setupTestStack({
      features: [
        createCryptoShreddingFeature(),
        createUserFeature(),
        createTenantFeature(),
        createConfigFeature(),
        createAuthFoundationFeature(),
        createPersonalAccessTokensFeature({ scopes: {} }),
        probeFeature,
      ],
      extraContext: {
        searchAdapter: createMeilisearchAdapter({ url: "http://127.0.0.1:1", apiKey: "unused" }),
      },
    });
    await unsafeCreateEntityTable(doorStack.db, userEntity);
    await unsafeCreateEntityTable(doorStack.db, apiTokenEntity);
    await unsafeCreateEntityTable(doorStack.db, tenantInvitationEntity);
    await unsafeCreateEntityTable(doorStack.db, probeEntity, "probe");
    await unsafePushTables(doorStack.db, { tenantMembershipsTable });
  });

  afterAll(async () => {
    await doorStack.cleanup();
  });

  beforeEach(() => {
    configurePiiSubjectKms(new InMemoryKmsAdapter());
  });

  afterEach(() => {
    resetPiiSubjectKmsForTests();
  });

  test("a failing search purge leaves the login door untouched", async () => {
    const { id: userId } = await seedUser(doorStack.db, {
      email: "door-failing-search@example.com",
      displayName: "Door Failing Search",
      emailVerified: true,
    });
    await seedTenantMembership(doorStack.db, { userId, tenantId: TENANT, roles: ["Member"] });
    await insertOne(doorStack.db, apiTokenTable, {
      id: generateId(),
      userId,
      tenantId: TENANT,
      name: "door-pat",
      tokenHash: "b".repeat(64),
      prefix: "ktest",
      scopes: "[]",
      createdAt: Temporal.Now.instant(),
    });
    const admin = TestUsers.admin;
    const created = await createEventStoreExecutor(probeTable, probeEntity, {
      entityName: "probe",
    }).create(
      { ownerId: userId, userNote: "DoorSweepFailureNote" },
      admin,
      createTenantDb({
        db: doorStack.db,
        tenantId: admin.tenantId,
        mode: "system",
        reason: "test seeds and inspects subject data across tenants around forget",
      }),
    );
    if (!created.isSuccess) throw new Error("create failed");

    const res = await doorStack.http.write(
      FORGET,
      { subject: { kind: "user", userId }, reason: REASON },
      dpoUser,
    );
    expect((await res.json()).isSuccess).toBe(false);

    const userRow = await fetchOne<Record<string, unknown>>(doorStack.db, userTable, {
      id: userId,
    });
    expect(userRow?.["status"]).not.toBe(USER_STATUS.Deleted);
    const tokens = await selectMany(doorStack.db, apiTokenTable, { userId });
    expect(tokens).toHaveLength(1);
    expect(tokens[0]?.["revokedAt"]).toBeNull();
  });
});

// The P2 audit finding: forget-subject shredded the DEK but left status +
// PATs untouched — a forgotten user's credentials stayed live (PAT resolver
// checks revokedAt/expiresAt, never user.status). Own stack with user +
// personal-access-tokens mounted (the handler's user-lifecycle + PAT-revoke
// branches guard on those features).
describe("crypto-shredding :: forget-subject closes the login door (user feature mounted)", () => {
  let stack: TestStack;
  let kms: InMemoryKmsAdapter;
  const TENANT_B = testTenantId(3);

  // A "user"-kind subject isn't always a real user — a share-token
  // recipient or email subscriber self-owns its PII the same way
  // (personal: "self", its own row id is the subject) but has no tenant-
  // membership row. The guard must fall back to the subject row's own
  // tenant_id for these.
  const shareLikeEntity = createEntity({
    name: "forgetSubjectShareLikeProbe",
    table: "read_forget_subject_share_like_probe",
    fields: {
      recipientName: createTextField({
        required: true,
        maxLength: 100,
        personal: "self",
        find: "exact",
      }),
    },
  });
  const shareLikeTable = buildEntityTable(shareLikeEntity);
  const shareLikeFeature = defineFeature("forget-subject-share-like-probe", (r) => {
    r.entity({ ...shareLikeEntity, name: "probe" });
  });

  function shareLikeProbeExecutor() {
    return createEventStoreExecutor(shareLikeTable, shareLikeEntity, { entityName: "probe" });
  }

  beforeAll(async () => {
    stack = await setupTestStack({
      features: [
        createCryptoShreddingFeature(),
        createUserFeature(),
        createTenantFeature(),
        createConfigFeature(),
        createAuthFoundationFeature(),
        createPersonalAccessTokensFeature({ scopes: {} }),
        shareLikeFeature,
      ],
    });
    await unsafeCreateEntityTable(stack.db, userEntity);
    await unsafeCreateEntityTable(stack.db, apiTokenEntity);
    // tenant feature's only lookupable entity — the blind-index sweep
    // touches it; without the table the handler 500s on `read_tenant_invitations`.
    await unsafeCreateEntityTable(stack.db, tenantInvitationEntity);
    await unsafeCreateEntityTable(stack.db, shareLikeEntity, "probe");
    await unsafePushTables(stack.db, { tenantMembershipsTable });
  });

  afterAll(async () => {
    await stack.cleanup();
  });

  beforeEach(async () => {
    await resetTestTables(stack.db, [
      userTable,
      apiTokenTable,
      tenantMembershipsTable,
      shareLikeTable,
      eventsTable,
    ]);
    kms = new InMemoryKmsAdapter();
    configurePiiSubjectKms(kms);
  });

  afterEach(() => {
    resetPiiSubjectKmsForTests();
  });

  test("user forget flips status to Deleted and revokes existing PATs", async () => {
    const { id: userId } = await seedUser(stack.db, {
      email: "forgotten@example.com",
      displayName: "Forgotten User",
      emailVerified: true,
    });
    await seedTenantMembership(stack.db, { userId, tenantId: TENANT, roles: ["Member"] });
    // No explicit createKey: seedUser's PII-encrypt (email) already created
    // the subject key implicitly via getOrCreateDek.
    await insertOne(stack.db, apiTokenTable, {
      id: generateId(),
      userId,
      tenantId: TENANT_B,
      name: "legacy-pat",
      tokenHash: "a".repeat(64),
      prefix: "ktest",
      scopes: "[]",
      createdAt: Temporal.Now.instant(),
    });

    await stack.http.writeOk(
      FORGET,
      { subject: { kind: "user", userId }, reason: REASON },
      dpoUser,
    );

    const userRow = await fetchOne<Record<string, unknown>>(stack.db, userTable, { id: userId });
    expect(userRow?.["status"]).toBe(USER_STATUS.Deleted);

    const tokens = await selectMany(stack.db, apiTokenTable, { userId });
    expect(tokens).toHaveLength(1);
    expect(tokens[0]?.["revokedAt"]).not.toBeNull();
  });

  // A DPO must not be able to forget a user who has no membership in
  // their own tenant (e.g. a Tenant-A DPO who learned a Tenant-B user id).
  test("DPO cannot forget a user with no membership in their tenant → 403", async () => {
    const { id: userId } = await seedUser(stack.db, {
      email: "foreign-tenant-user@example.com",
      displayName: "Foreign Tenant User",
      emailVerified: true,
    });
    await seedTenantMembership(stack.db, { userId, tenantId: TENANT_B, roles: ["Member"] });

    const err = await stack.http.writeErr(
      FORGET,
      { subject: { kind: "user", userId }, reason: REASON },
      dpoUser,
    );
    expect(err.httpStatus).toBe(403);

    const userRow = await fetchOne<Record<string, unknown>>(stack.db, userTable, { id: userId });
    expect(userRow?.["status"]).not.toBe(USER_STATUS.Deleted);
  });

  test("DPO cannot forget a user who is also a member of another tenant → 403, key and status intact", async () => {
    const { id: userId } = await seedUser(stack.db, {
      email: "two-tenant-user@example.com",
      displayName: "Two Tenant User",
      emailVerified: true,
    });
    await seedTenantMembership(stack.db, { userId, tenantId: TENANT, roles: ["Member"] });
    await seedTenantMembership(stack.db, { userId, tenantId: TENANT_B, roles: ["Member"] });

    const err = await stack.http.writeErr(
      FORGET,
      { subject: { kind: "user", userId }, reason: REASON },
      dpoUser,
    );
    expect(err.httpStatus).toBe(403);
    expect((err.details as { reason?: string } | undefined)?.reason).toBe(
      "target_user_in_other_tenants",
    );

    const userRow = await fetchOne<Record<string, unknown>>(stack.db, userTable, { id: userId });
    expect(userRow?.["status"]).not.toBe(USER_STATUS.Deleted);
    await expect(kms.getKey({ kind: "user", userId })).resolves.toBeDefined();

    const denied = await deniedEvents(stack.db);
    expect(denied).toHaveLength(1);
    expect(denied[0]?.payload).toMatchObject({
      subjectKind: "user",
      denial: "target_user_in_other_tenants",
    });
  });

  test("an Admin-ranked DPO cannot forget a user who outranks them in their tenant → 403", async () => {
    const { id: userId } = await seedUser(stack.db, {
      email: "higher-rank-user@example.com",
      displayName: "Higher Rank User",
      emailVerified: true,
    });
    await seedTenantMembership(stack.db, { userId, tenantId: TENANT, roles: ["TenantAdmin"] });

    const err = await stack.http.writeErr(
      FORGET,
      { subject: { kind: "user", userId }, reason: REASON },
      { ...dpoUser, roles: ["DataProtectionOfficer", "Admin"] },
    );
    expect(err.httpStatus).toBe(403);
    expect((err.details as { reason?: string } | undefined)?.reason).toBe(
      "target_user_outranks_actor",
    );

    const userRow = await fetchOne<Record<string, unknown>>(stack.db, userTable, { id: userId });
    expect(userRow?.["status"]).not.toBe(USER_STATUS.Deleted);
    await expect(kms.getKey({ kind: "user", userId })).resolves.toBeDefined();
  });

  test("a plain DPO cannot forget a user with a global SystemAdmin role → 403, audited", async () => {
    const { id: userId } = await seedUser(stack.db, {
      email: "global-sysadmin@example.com",
      displayName: "Global SysAdmin",
      emailVerified: true,
      roles: ["SystemAdmin"],
    });
    await seedTenantMembership(stack.db, { userId, tenantId: TENANT, roles: ["Member"] });

    const err = await stack.http.writeErr(
      FORGET,
      { subject: { kind: "user", userId }, reason: REASON },
      dpoUser,
    );
    expect(err.httpStatus).toBe(403);
    expect((err.details as { reason?: string } | undefined)?.reason).toBe(
      "target_user_outranks_actor",
    );

    const userRow = await fetchOne<Record<string, unknown>>(stack.db, userTable, { id: userId });
    expect(userRow?.["status"]).not.toBe(USER_STATUS.Deleted);
    const denied = await deniedEvents(stack.db);
    expect(denied).toHaveLength(1);
    expect(denied[0]?.payload).toMatchObject({ subjectKind: "user", forgottenBy: dpoUser.id });
  });

  test("SystemAdmin can forget a user who is a member of several tenants", async () => {
    const { id: userId } = await seedUser(stack.db, {
      email: "two-tenant-user-sysadmin@example.com",
      displayName: "Two Tenant User",
      emailVerified: true,
    });
    await seedTenantMembership(stack.db, { userId, tenantId: TENANT, roles: ["Member"] });
    await seedTenantMembership(stack.db, { userId, tenantId: TENANT_B, roles: ["Member"] });

    await stack.http.writeOk(
      FORGET,
      { subject: { kind: "user", userId }, reason: REASON },
      { id: generateId(), tenantId: TENANT, roles: ["SystemAdmin"] },
    );
    const userRow = await fetchOne<Record<string, unknown>>(stack.db, userTable, { id: userId });
    expect(userRow?.["status"]).toBe(USER_STATUS.Deleted);
  });

  // Kind=user variant of the top-level "cross-tenant
  // denial ... survives the rollback" test: before the fix, deniedEvents()
  // would come back empty here too.
  test("cross-tenant denial (kind=user) still leaves an audit event that survives the rollback", async () => {
    const { id: userId } = await seedUser(stack.db, {
      email: "foreign-tenant-user-2592@example.com",
      displayName: "Foreign Tenant User 2592",
      emailVerified: true,
    });
    await seedTenantMembership(stack.db, { userId, tenantId: TENANT_B, roles: ["Member"] });

    const err = await stack.http.writeErr(
      FORGET,
      { subject: { kind: "user", userId }, reason: REASON },
      dpoUser,
    );
    expect(err.httpStatus).toBe(403);

    const denied = await deniedEvents(stack.db);
    expect(denied).toHaveLength(1);
    expect(denied[0]?.payload).toMatchObject({
      subjectKind: "user",
      reason: REASON,
      forgottenBy: dpoUser.id,
      actorTenantId: dpoUser.tenantId,
    });
    expect(denied[0]?.tenantId).toBe(dpoUser.tenantId);
    expect(denied[0]?.tenantId).not.toBe(TENANT_B);
    expect(denied[0]?.aggregateId).not.toBe(dpoUser.id);
  });

  // The denial event must carry only a keyed digest, never the foreign user id or a
  // plaintext subject key.
  test("denial payload carries only the keyed digest, never the foreign subject id or a plaintext key", async () => {
    const blindIndexKey = new Uint8Array(32).fill(7);
    configureBlindIndexKey(Buffer.from(blindIndexKey).toString("base64"));
    const { id: userId } = await seedUser(stack.db, {
      email: "foreign-tenant-user-2591@example.com",
      displayName: "Foreign Tenant User 2591",
      emailVerified: true,
    });
    await seedTenantMembership(stack.db, { userId, tenantId: TENANT_B, roles: ["Member"] });

    await stack.http.writeErr(
      FORGET,
      { subject: { kind: "user", userId }, reason: REASON },
      dpoUser,
    );

    const denied = await deniedEvents(stack.db);
    expect(denied).toHaveLength(1);
    const payload = denied[0]?.payload ?? {};
    expect(payload["subjectKeyDigest"]).toBe(computeBlindIndex(blindIndexKey, `user:${userId}`));
    expect(payload["subjectKeyDigest"]).not.toBe(
      createHash("sha256").update(`user:${userId}`, "utf8").digest("base64url"),
    );
    expect(payload["subjectKind"]).toBe("user");
    expect(payload).not.toHaveProperty("subjectKey");
    expect(payload["actorTenantId"]).toBe(dpoUser.tenantId);

    const serialized = JSON.stringify(payload);
    expect(serialized).not.toContain(userId);
    expect(serialized).not.toContain(TENANT_B);
  });

  test("denial payload stores no digest at all when no blind-index key is configured", async () => {
    const { id: userId } = await seedUser(stack.db, {
      email: "foreign-tenant-user-nokey@example.com",
      displayName: "Foreign Tenant User NoKey",
      emailVerified: true,
    });
    await seedTenantMembership(stack.db, { userId, tenantId: TENANT_B, roles: ["Member"] });

    await stack.http.writeErr(
      FORGET,
      { subject: { kind: "user", userId }, reason: REASON },
      dpoUser,
    );

    const denied = await deniedEvents(stack.db);
    expect(denied).toHaveLength(1);
    expect(denied[0]?.payload).not.toHaveProperty("subjectKeyDigest");
  });

  test("SystemAdmin can forget a user with no membership in any tenant", async () => {
    const { id: userId } = await seedUser(stack.db, {
      email: "system-admin-forgets@example.com",
      displayName: "System Admin Forgets",
      emailVerified: true,
    });

    await stack.http.writeOk(
      FORGET,
      { subject: { kind: "user", userId }, reason: REASON },
      TestUsers.systemAdmin,
    );

    const userRow = await fetchOne<Record<string, unknown>>(stack.db, userTable, { id: userId });
    expect(userRow?.["status"]).toBe(USER_STATUS.Deleted);
  });

  test("DPO can forget a self-owned PII subject (share-token-like) in their own tenant", async () => {
    const created = await shareLikeProbeExecutor().create(
      { recipientName: "Tommy Recipient" },
      dpoUser,
      createTenantDb({
        db: stack.db,
        tenantId: TENANT,
        mode: "system",
        reason: "test seeds and inspects subject data across tenants around forget",
      }),
    );
    if (!created.isSuccess) throw new Error("create failed");
    const subjectId = String(created.data.id);

    const result = await stack.http.writeOk<{ subjectKey: string }>(
      FORGET,
      { subject: { kind: "user", userId: subjectId }, reason: REASON },
      dpoUser,
    );
    expect(result.subjectKey).toBe(`user:${subjectId}`);
    await drainEventConsumers(stack, [SUBJECT_KEY_ERASER_CONSUMER_NAME]);
    await expect(kms.getKey({ kind: "user", userId: subjectId })).rejects.toThrow(
      "Subject key erased",
    );
  });

  test("DPO cannot forget another tenant's self-owned PII subject → 403", async () => {
    // create()'s event stream is tenant-scoped to the AUTHOR, not the
    // tenantDb override — an actor whose own tenantId is TENANT_B is
    // required to actually seed the row under the foreign tenant.
    const foreignTenantAuthor = {
      id: "aaaaaaaa-aaaa-4aaa-8aaa-0000000000f2",
      tenantId: TENANT_B,
      roles: ["Member"],
    };
    const created = await shareLikeProbeExecutor().create(
      { recipientName: "Peter Recipient" },
      foreignTenantAuthor,
      createTenantDb({
        db: stack.db,
        tenantId: TENANT_B,
        mode: "system",
        reason: "test seeds and inspects subject data across tenants around forget",
      }),
    );
    if (!created.isSuccess) throw new Error("create failed");
    const subjectId = String(created.data.id);

    const err = await stack.http.writeErr(
      FORGET,
      { subject: { kind: "user", userId: subjectId }, reason: REASON },
      dpoUser,
    );
    expect(err.httpStatus).toBe(403);
  });
});

// subjectRowExistsInTenant prefills via to_regclass and
// skips missing tables (fail-closed deny, not 500). Unexpected query errors
// propagate. Deliberately never creates this stack's probe table so the
// existence probe returns null and that entity is skipped.
describe("crypto-shredding :: forget-subject subjectRowExistsInTenant missing table", () => {
  const missingTableProbeEntity = createEntity({
    name: "probe",
    table: "read_forget_subject_missing_table_probe",
    fields: {
      recipientName: createTextField({
        required: true,
        maxLength: 100,
        personal: "self",
        find: "exact",
      }),
    },
  });
  const missingTableProbeFeature = defineFeature("forget-subject-missing-table-probe", (r) => {
    r.entity(missingTableProbeEntity);
  });

  let missingTableStack: TestStack;
  let missingTableKms: InMemoryKmsAdapter;

  beforeAll(async () => {
    missingTableStack = await setupTestStack({
      features: [
        createCryptoShreddingFeature(),
        createConfigFeature(),
        createTenantFeature(),
        missingTableProbeFeature,
      ],
    });
    await unsafePushTables(missingTableStack.db, { tenantMembershipsTable });
    // No unsafeCreateEntityTable for missingTableProbeEntity — that's the point.
  });

  afterAll(async () => {
    await missingTableStack.cleanup();
  });

  beforeEach(() => {
    missingTableKms = new InMemoryKmsAdapter();
    configurePiiSubjectKms(missingTableKms);
  });

  afterEach(() => {
    resetPiiSubjectKmsForTests();
  });

  test("missing self-PII probe table denies (403), doesn't 500", async () => {
    const err = await missingTableStack.http.writeErr(
      FORGET,
      { subject: { kind: "user", userId: TARGET_USER_ID }, reason: REASON },
      dpoUser,
    );
    expect(err.httpStatus).toBe(403);
  });
});

describe("crypto-shredding :: forget-subject missing table with user feature mounted", () => {
  const probeEntity = createEntity({
    name: "probe",
    table: "read_forget_subject_missing_table_probe_with_user",
    fields: {
      recipientName: createTextField({
        required: true,
        maxLength: 100,
        personal: "self",
        find: "exact",
      }),
    },
  });
  const probeFeature = defineFeature("forget-subject-missing-table-probe-with-user", (r) => {
    r.entity(probeEntity);
  });

  let userStack: TestStack;

  beforeAll(async () => {
    userStack = await setupTestStack({
      features: [
        createCryptoShreddingFeature(),
        createConfigFeature(),
        createTenantFeature(),
        createUserFeature(),
        probeFeature,
      ],
    });
    await unsafePushTables(userStack.db, { tenantMembershipsTable, userTable });
  });

  afterAll(async () => {
    await userStack.cleanup();
  });

  beforeEach(() => {
    configurePiiSubjectKms(new InMemoryKmsAdapter());
  });

  afterEach(() => {
    resetPiiSubjectKmsForTests();
  });

  test("missing self-PII probe table denies (403), doesn't 500", async () => {
    const err = await userStack.http.writeErr(
      FORGET,
      { subject: { kind: "user", userId: TARGET_USER_ID }, reason: REASON },
      dpoUser,
    );
    expect(err.httpStatus).toBe(403);
  });
});

// user.email is `personal: "self"` (→ pii: true) + `searchable: true`,
// so it is decrypted into the derived search index by design (screens.ts:30
// documents that the *stored* column is ciphertext, not that search never
// sees plaintext). The guarantee that actually protects that comment is
// crypto-shredding purging the search doc on erasure — regression-lock it
// against the real production field (not just the framework's synthetic pii
// probe in reindex-entity.integration.test.ts), including across a search
// index rebuild.
describe("crypto-shredding :: forget-subject purges user.email from the search index", () => {
  let emailSearchStack: TestStack;
  let emailSearchKms: InMemoryKmsAdapter;

  beforeAll(async () => {
    emailSearchStack = await setupTestStack({
      features: [createCryptoShreddingFeature(), createUserFeature()],
    });
    await unsafeCreateEntityTable(emailSearchStack.db, userEntity);
  });

  afterAll(async () => {
    await emailSearchStack.cleanup();
  });

  beforeEach(async () => {
    await resetTestTables(emailSearchStack.db, [userTable, eventsTable]);
    emailSearchKms = new InMemoryKmsAdapter();
    configurePiiSubjectKms(emailSearchKms);
  });

  afterEach(() => {
    resetPiiSubjectKmsForTests();
  });

  test("erased email is unfindable, including after a search-index rebuild", async () => {
    const email = "erase-me-1611@example.com";
    const { id: userId } = await seedUser(emailSearchStack.db, {
      email,
      displayName: "Erase Me",
      emailVerified: true,
    });

    // user is systemStream — its events (and the derived search doc) live on
    // SYSTEM_TENANT_ID, not a regular tenant (see screens.ts:30 comment).
    await emailSearchStack.eventDispatcher?.runOnce();
    const before = await emailSearchStack.search.search(SYSTEM_TENANT_ID, email, {
      filterType: "user",
    });
    expect(before.some((h) => String(h.entityId) === userId)).toBe(true);

    await emailSearchStack.http.writeOk(
      FORGET,
      { subject: { kind: "user", userId }, reason: REASON },
      TestUsers.systemAdmin,
    );

    const after = await emailSearchStack.search.search(SYSTEM_TENANT_ID, email, {
      filterType: "user",
    });
    expect(after.some((h) => String(h.entityId) === userId)).toBe(false);

    await drainEventConsumers(emailSearchStack, [SUBJECT_KEY_ERASER_CONSUMER_NAME]);

    // A rebuild must not resurrect the erased subject's email — reindexEntity's
    // hasErasedSearchableSubjectField skip has to hold for this real
    // production field, not only for the framework's synthetic pii probe.
    const rebuild = await reindexEntity(
      emailSearchStack.db,
      emailSearchStack.registry,
      emailSearchStack.search,
      "user",
      SYSTEM_TENANT_ID,
    );
    expect(rebuild.failures).toHaveLength(0);

    const afterRebuild = await emailSearchStack.search.search(SYSTEM_TENANT_ID, email, {
      filterType: "user",
    });
    expect(afterRebuild.some((h) => String(h.entityId) === userId)).toBe(false);
  });
});
