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
  tableExists,
} from "@cosmicdrift/kumiko-framework/db";
import {
  createEntity,
  createTextField,
  defineFeature,
  type FeatureDefinition,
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
  setupTestStackForSuite,
} from "@cosmicdrift/kumiko-testing/helpers";
import {
  drainEventConsumers,
  setupTestStack,
  type TestStack,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { identityFeatures } from "../../__tests__/feature-bundles.ts";
import { createAuthFoundationFeature } from "../../auth-foundation/index.ts";
import { createConfigFeature } from "../../config/index.ts";
import { createPersonalAccessTokensFeature } from "../../personal-access-tokens/feature.ts";
import { apiTokenTable } from "../../personal-access-tokens/schema/api-token.ts";
import { createTenantFeature } from "../../tenant/index.ts";
import { tenantMembershipsTable } from "../../tenant/membership-table.ts";
import { seedTenantMembership } from "../../tenant/seeding.ts";
import { createUserFeature } from "../../user/feature.ts";
import { USER_STATUS, userTable } from "../../user/index.ts";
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
const TARGET_TENANT_ID: TenantId = "aaaaaaaa-aaaa-4aaa-8aaa-0000000000a1";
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

const userSubject = (userId: string) => ({ kind: "user", userId }) as const;
const tenantSubject = (tenantId: TenantId) => ({ kind: "tenant", tenantId }) as const;
type Subject = ReturnType<typeof userSubject> | ReturnType<typeof tenantSubject>;

type Actor = Parameters<TestStack["http"]["writeOk"]>[2];

function forget(subject: Subject, as: Actor = dpoUser, on: TestStack = stack) {
  return on.http.writeOk<{ subjectKey: string }>(FORGET, { subject, reason: REASON }, as);
}

function forgetErr(subject: Subject, as: Actor = dpoUser, on: TestStack = stack) {
  return on.http.writeErr(FORGET, { subject, reason: REASON }, as);
}

const eraseKeys = (on: TestStack = stack) =>
  drainEventConsumers(on, [SUBJECT_KEY_ERASER_CONSUMER_NAME]);

type AuditRow = { payload: Record<string, unknown>; tenantId: string; aggregateId: string };

async function auditEvents(type: string, db: TestStack["db"] = stack.db): Promise<AuditRow[]> {
  return (await selectMany(db, eventsTable, { type })) as AuditRow[];
}

const forgottenEvents = () => auditEvents(SUBJECT_FORGOTTEN_EVENT_NAME);
const deniedEvents = () => auditEvents(SUBJECT_FORGET_DENIED_EVENT_NAME);

function systemDb(db: TestStack["db"], tenantId: TenantId) {
  return createTenantDb({
    db,
    tenantId,
    mode: "system",
    reason: "test seeds and inspects subject data across tenants around forget",
  });
}

const ownerIdField = createTextField({
  required: true,
  personal: false,
  reason: "pseudonymous_fk",
});
const userNoteField = createTextField({
  required: true,
  maxLength: 100,
  personal: { of: "ownerId" },
  find: "fuzzy",
});
// Self-owned PII (share-token recipient, subscriber): the row id is the subject.
const selfNameField = createTextField({
  required: true,
  maxLength: 100,
  personal: "self",
  find: "exact",
});

beforeAll(async () => {
  stack = await setupTestStack({ features: [createCryptoShreddingFeature()] });
});

afterAll(async () => {
  await stack.cleanup();
});

// Runs for every describe below, so each test starts with a fresh KMS.
beforeEach(async () => {
  await resetTestTables(stack.db, [eventsTable]);
  kms = new InMemoryKmsAdapter();
  configurePiiSubjectKms(kms);
});

afterEach(() => {
  resetPiiSubjectKmsForTests();
  resetBlindIndexKeyForTests();
});

describe("crypto-shredding :: forget-subject", () => {
  test("DPO forgets a user subject → key erased + audit event", async () => {
    const subject = userSubject(TARGET_USER_ID);
    await kms.createKey(subject);

    const result = await forget(subject);
    expect(result.subjectKey).toBe(`user:${TARGET_USER_ID}`);

    await eraseKeys();
    await expect(kms.getKey(subject)).rejects.toThrow("Subject key erased");

    const events = await forgottenEvents();
    expect(events).toHaveLength(1);
    expect(events[0]?.payload).toMatchObject({
      subjectKey: `user:${TARGET_USER_ID}`,
      reason: REASON,
      forgottenBy: dpoUser.id,
    });
  });

  test.each<[string, TenantId, Actor]>([
    ["DPO's own tenant", TENANT, dpoUser],
    ["SystemAdmin bypasses the tenant-scope guard", TARGET_TENANT_ID, TestUsers.systemAdmin],
  ])("tenant subject shreds the same way (%s)", async (_case, tenantId, actor) => {
    const subject = tenantSubject(tenantId);
    await kms.createKey(subject);

    const result = await forget(subject, actor);
    expect(result.subjectKey).toBe(`tenant:${tenantId}`);

    await eraseKeys();
    await expect(kms.getKey(subject)).rejects.toThrow("Subject key erased");
  });

  // DPO is tenant-scoped: one who learns a foreign tenant id must not destroy its key. The
  // audit event must survive the rollback of the denied transaction.
  test("DPO cannot forget a different tenant's subject → 403, key intact, denial audited", async () => {
    const subject = tenantSubject(TARGET_TENANT_ID);
    await kms.createKey(subject);

    const err = await forgetErr(subject);
    expect(err.httpStatus).toBe(403);
    await expect(kms.getKey(subject)).resolves.toBeTruthy();

    const denied = await deniedEvents();
    expect(denied).toHaveLength(1);
    expect(denied[0]?.payload).toMatchObject({
      subjectKind: "tenant",
      reason: REASON,
      forgottenBy: dpoUser.id,
      actorTenantId: dpoUser.tenantId,
      denial: TARGET_TENANT_NOT_ADMIN_TENANT,
    });
    // The row must land in the actor's tenant, not the probed one: the raw runner bypasses
    // TenantDb scoping, so the payload alone does not prove this.
    expect(denied[0]?.tenantId).toBe(dpoUser.tenantId);
    expect(denied[0]?.tenantId).not.toBe(TARGET_TENANT_ID);
    expect(denied[0]?.aggregateId).not.toBe(dpoUser.id);
  });

  test("repeat forget: erase is a no-op but each attempt is audited", async () => {
    const subject = userSubject(TARGET_USER_ID);
    await kms.createKey(subject);

    await stack.http.writeOk(FORGET, { subject, reason: REASON }, dpoUser);
    await stack.http.writeOk(FORGET, { subject, reason: `${REASON} (repeat)` }, dpoUser);

    expect(await forgottenEvents()).toHaveLength(2);
  });

  // Deliberate fail-open for apps without the tenant feature: no membership table exists to
  // check a "user" subject against, so a membership check here must not start denying.
  test("fail-open: user subject forget allowed when tenant feature isn't mounted", async () => {
    const subject = userSubject(TARGET_USER_ID);
    await kms.createKey(subject);

    const result = await forget(subject);
    expect(result.subjectKey).toBe(`user:${TARGET_USER_ID}`);
  });

  test("no KMS configured → 500 with boot hint", async () => {
    resetPiiSubjectKmsForTests();

    const err = await forgetErr(userSubject(TARGET_USER_ID));
    expect(err.httpStatus).toBe(500);
  });

  test.each<[string, typeof dpoUser, string, number]>([
    ["Member role → 403", memberUser, REASON, 403],
    ["reason shorter than 10 chars → schema reject", dpoUser, "short", 400],
  ])("%s", async (_case, actor, reason, status) => {
    const err = await stack.http.writeErr(
      FORGET,
      { subject: userSubject(TARGET_USER_ID), reason },
      actor,
    );
    expect(err.httpStatus).toBe(status);
  });
});

async function isFindable(
  on: TestStack,
  tenantId: TenantId,
  query: string,
  filterType: string,
  id: string,
) {
  const hits = await on.search.search(tenantId, query, { filterType });
  return hits.some((h) => String(h.entityId) === id);
}

// Without this a broken extension registration would silently turn the GDPR search purge into
// a no-op. Own stack so the probe entity doesn't perturb the scenarios above.
describe("crypto-shredding :: forget-subject purges the derived search index", () => {
  const probeEntity = createEntity({
    name: "forgetSubjectSearchProbe",
    table: "read_forget_subject_search_probe",
    fields: {
      ownerId: ownerIdField,
      userNote: userNoteField,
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
  const admin = TestUsers.admin;

  const searchStack = setupTestStackForSuite(() => ({
    features: [createCryptoShreddingFeature(), probeFeature],
  }));

  async function createProbe(data: { ownerId: string; userNote: string; tenantNote: string }) {
    const created = await createEventStoreExecutor(probeTable, probeEntity, {
      entityName: "probe",
      searchAdapter: searchStack.search,
    }).create(data, admin, systemDb(searchStack.db, admin.tenantId));
    if (!created.isSuccess) throw new Error("create failed");
    return String(created.data.id);
  }

  const findable = (query: string, id: string) =>
    isFindable(searchStack, admin.tenantId, query, "probe", id);

  test.each<[string, "userNote" | "tenantNote", string, (ownerId: string) => Subject]>([
    ["userOwned", "userNote", "UniqueUserOwnedNote1611", (ownerId) => userSubject(ownerId)],
    ["tenantOwned", "tenantNote", "UniqueTenantOwnedNote1611", () => tenantSubject(admin.tenantId)],
  ])(
    "forget-subject over HTTP purges %s rows from the search index",
    async (_owned, field, note, subjectFor) => {
      const ownerId = crypto.randomUUID();
      const id = await createProbe({
        ownerId,
        userNote: "irrelevant-user-note",
        tenantNote: "irrelevant-tenant-note",
        [field]: note,
      });

      await searchStack.eventDispatcher?.runOnce();
      expect(await findable(note, id)).toBe(true);

      await forget(subjectFor(ownerId), dpoUser, searchStack);

      expect(await findable(note, id)).toBe(false);
    },
  );

  test("the key eraser removes a document indexed again between forget and key erase", async () => {
    const ownerId = crypto.randomUUID();
    const userNote = "UniqueWindowNote2012";
    const id = await createProbe({ ownerId, userNote, tenantNote: "irrelevant-window-note" });

    await forget(userSubject(ownerId), dpoUser, searchStack);
    // A write while the key still lives re-indexes the plaintext; simulated by indexing directly.
    await searchStack.search.index(admin.tenantId, {
      entityType: "probe",
      entityId: id,
      weight: 1,
      fields: { userNote },
    });
    expect(await findable(userNote, id)).toBe(true);

    await eraseKeys(searchStack);

    expect(await findable(userNote, id)).toBe(false);
  });
});

// Unreachable Meilisearch: the purge fails with a genuine connection error.
const unreachableSearch = () =>
  createMeilisearchAdapter({ url: "http://127.0.0.1:1", apiKey: "unused" });

describe("crypto-shredding :: forget-subject when the search purge fails", () => {
  const probeEntity = createEntity({
    name: "forgetSubjectFailingSearchProbe",
    table: "read_forget_subject_failing_search_probe",
    fields: { ownerId: ownerIdField, userNote: userNoteField },
  });
  const probeTable = buildEntityTable(probeEntity);
  const probeFeature = defineFeature("forget-subject-failing-search-probe", (r) => {
    r.entity({ ...probeEntity, name: "probe" });
  });

  const failingStack = setupTestStackForSuite(() => ({
    features: [createCryptoShreddingFeature(), probeFeature],
    extraContext: { searchAdapter: unreachableSearch() },
  }));

  test("a failing search purge rolls the whole forget back: no audit event, key still readable", async () => {
    const ownerId = crypto.randomUUID();
    const admin = TestUsers.admin;
    const created = await createEventStoreExecutor(probeTable, probeEntity, {
      entityName: "probe",
    }).create(
      { ownerId, userNote: "SweepFailureNote" },
      admin,
      systemDb(failingStack.db, admin.tenantId),
    );
    if (!created.isSuccess) throw new Error("create failed");

    const res = await failingStack.http.write(
      FORGET,
      { subject: userSubject(ownerId), reason: REASON },
      dpoUser,
    );
    expect((await res.json()).isSuccess).toBe(false);

    const events = (await auditEvents(SUBJECT_FORGOTTEN_EVENT_NAME, failingStack.db)).filter(
      (e) => e.payload["subjectKey"] === `user:${ownerId}`,
    );
    expect(events).toHaveLength(0);

    await eraseKeys(failingStack);
    await expect(kms.getKey(userSubject(ownerId))).resolves.toBeDefined();
  });
});

async function userStatus(db: TestStack["db"], userId: string) {
  const row = await fetchOne<Record<string, unknown>>(db, userTable, { id: userId });
  return row?.["status"];
}

async function insertPat(db: TestStack["db"], userId: string, tenantId: TenantId, hash: string) {
  await insertOne(db, apiTokenTable, {
    id: generateId(),
    userId,
    tenantId,
    name: "test-pat",
    tokenHash: hash.repeat(64),
    prefix: "ktest",
    scopes: "[]",
    createdAt: Temporal.Now.instant(),
  });
}

const loginDoorFeatures = () => [
  createCryptoShreddingFeature(),
  ...identityFeatures(),
  createAuthFoundationFeature(),
  createPersonalAccessTokensFeature({ scopes: {} }),
];

// A failing sweep rolls the handler's transaction back, the login door (status + PATs) included.
describe("crypto-shredding :: forget-subject with a failing search purge leaves the login door untouched", () => {
  const probeEntity = createEntity({
    name: "forgetSubjectDoorFailingSearchProbe",
    table: "read_forget_subject_door_failing_search_probe",
    fields: { ownerId: ownerIdField, userNote: userNoteField },
  });
  const probeTable = buildEntityTable(probeEntity);
  const probeFeature = defineFeature("forget-subject-door-failing-search-probe", (r) => {
    r.entity({ ...probeEntity, name: "probe" });
  });

  const doorStack = setupTestStackForSuite(() => ({
    features: [...loginDoorFeatures(), probeFeature],
    extraContext: { searchAdapter: unreachableSearch() },
  }));

  test("a failing search purge leaves the login door untouched", async () => {
    const { id: userId } = await seedUser(doorStack.db, {
      email: "door-failing-search@example.com",
      displayName: "Door Failing Search",
      emailVerified: true,
    });
    await seedTenantMembership(doorStack.db, { userId, tenantId: TENANT, roles: ["Member"] });
    await insertPat(doorStack.db, userId, TENANT, "b");
    const admin = TestUsers.admin;
    const created = await createEventStoreExecutor(probeTable, probeEntity, {
      entityName: "probe",
    }).create(
      { ownerId: userId, userNote: "DoorSweepFailureNote" },
      admin,
      systemDb(doorStack.db, admin.tenantId),
    );
    if (!created.isSuccess) throw new Error("create failed");

    const res = await doorStack.http.write(
      FORGET,
      { subject: userSubject(userId), reason: REASON },
      dpoUser,
    );
    expect((await res.json()).isSuccess).toBe(false);

    expect(await userStatus(doorStack.db, userId)).not.toBe(USER_STATUS.Deleted);
    const tokens = await selectMany(doorStack.db, apiTokenTable, { userId });
    expect(tokens).toHaveLength(1);
    expect(tokens[0]?.["revokedAt"]).toBeNull();
  });
});

// Shredding only the DEK would leave a forgotten user's credentials live: the PAT resolver
// checks revokedAt/expiresAt, never user.status.
describe("crypto-shredding :: forget-subject closes the login door (user feature mounted)", () => {
  const TENANT_B = testTenantId(3);

  // A "user" subject without any membership row (self-owned PII): the guard must fall back to
  // the subject row's own tenant_id.
  const shareLikeEntity = createEntity({
    name: "forgetSubjectShareLikeProbe",
    table: "read_forget_subject_share_like_probe",
    fields: { recipientName: selfNameField },
  });
  const shareLikeTable = buildEntityTable(shareLikeEntity);
  const shareLikeFeature = defineFeature("forget-subject-share-like-probe", (r) => {
    r.entity({ ...shareLikeEntity, name: "probe" });
  });

  const doorStack = setupTestStackForSuite(() => ({
    features: [...loginDoorFeatures(), shareLikeFeature],
  }));

  beforeEach(async () => {
    await resetTestTables(doorStack.db, [
      userTable,
      apiTokenTable,
      tenantMembershipsTable,
      shareLikeTable,
      eventsTable,
    ]);
  });

  async function seedMember(
    email: string,
    displayName: string,
    tenants: TenantId[],
    membershipRole = "Member",
    globalRoles?: string[],
  ) {
    const { id: userId } = await seedUser(doorStack.db, {
      email,
      displayName,
      emailVerified: true,
      ...(globalRoles && { roles: globalRoles }),
    });
    for (const tenantId of tenants) {
      await seedTenantMembership(doorStack.db, { userId, tenantId, roles: [membershipRole] });
    }
    return userId;
  }

  const status = (userId: string) => userStatus(doorStack.db, userId);
  const denials = () => auditEvents(SUBJECT_FORGET_DENIED_EVENT_NAME, doorStack.db);
  const denialReason = (err: { details?: unknown }) =>
    (err.details as { reason?: string } | undefined)?.reason;

  test("user forget flips status to Deleted and revokes existing PATs", async () => {
    // No explicit createKey: seedUser's PII-encrypt (email) already created the subject key.
    const userId = await seedMember("forgotten@example.com", "Forgotten User", [TENANT]);
    await insertPat(doorStack.db, userId, TENANT_B, "a");

    await forget(userSubject(userId), dpoUser, doorStack);

    expect(await status(userId)).toBe(USER_STATUS.Deleted);
    const tokens = await selectMany(doorStack.db, apiTokenTable, { userId });
    expect(tokens).toHaveLength(1);
    expect(tokens[0]?.["revokedAt"]).not.toBeNull();
  });

  test("DPO cannot forget a user with no membership in their tenant → 403, denial audited", async () => {
    const userId = await seedMember("foreign-tenant-user@example.com", "Foreign Tenant User", [
      TENANT_B,
    ]);

    const err = await forgetErr(userSubject(userId), dpoUser, doorStack);
    expect(err.httpStatus).toBe(403);
    expect(await status(userId)).not.toBe(USER_STATUS.Deleted);

    const denied = await denials();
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

  test("DPO cannot forget a user who is also a member of another tenant → 403, key and status intact", async () => {
    const userId = await seedMember("two-tenant-user@example.com", "Two Tenant User", [
      TENANT,
      TENANT_B,
    ]);

    const err = await forgetErr(userSubject(userId), dpoUser, doorStack);
    expect(err.httpStatus).toBe(403);
    expect(denialReason(err)).toBe("target_user_in_other_tenants");

    expect(await status(userId)).not.toBe(USER_STATUS.Deleted);
    await expect(kms.getKey(userSubject(userId))).resolves.toBeDefined();

    const denied = await denials();
    expect(denied).toHaveLength(1);
    expect(denied[0]?.payload).toMatchObject({
      subjectKind: "user",
      denial: "target_user_in_other_tenants",
    });
  });

  test("an Admin-ranked DPO cannot forget a user who outranks them in their tenant → 403", async () => {
    const userId = await seedMember(
      "higher-rank-user@example.com",
      "Higher Rank User",
      [TENANT],
      "TenantAdmin",
    );
    const adminDpo = { ...dpoUser, roles: ["DataProtectionOfficer", "Admin"] };

    const err = await forgetErr(userSubject(userId), adminDpo, doorStack);
    expect(err.httpStatus).toBe(403);
    expect(denialReason(err)).toBe("target_user_outranks_actor");

    expect(await status(userId)).not.toBe(USER_STATUS.Deleted);
    await expect(kms.getKey(userSubject(userId))).resolves.toBeDefined();
  });

  test("a plain DPO cannot forget a user with a global SystemAdmin role → 403, audited", async () => {
    const userId = await seedMember(
      "global-sysadmin@example.com",
      "Global SysAdmin",
      [TENANT],
      "Member",
      ["SystemAdmin"],
    );

    const err = await forgetErr(userSubject(userId), dpoUser, doorStack);
    expect(err.httpStatus).toBe(403);
    expect(denialReason(err)).toBe("target_user_outranks_actor");

    expect(await status(userId)).not.toBe(USER_STATUS.Deleted);
    const denied = await denials();
    expect(denied).toHaveLength(1);
    expect(denied[0]?.payload).toMatchObject({ subjectKind: "user", forgottenBy: dpoUser.id });
  });

  test.each<[string, string, string, TenantId[], Actor]>([
    [
      "who is a member of several tenants",
      "two-tenant-user-sysadmin@example.com",
      "Two Tenant User",
      [TENANT, TENANT_B],
      { id: generateId(), tenantId: TENANT, roles: ["SystemAdmin"] },
    ],
    [
      "with no membership in any tenant",
      "system-admin-forgets@example.com",
      "System Admin Forgets",
      [],
      TestUsers.systemAdmin,
    ],
  ])("SystemAdmin can forget a user %s", async (_case, email, name, tenants, actor) => {
    const userId = await seedMember(email, name, tenants);

    await forget(userSubject(userId), actor, doorStack);

    expect(await status(userId)).toBe(USER_STATUS.Deleted);
  });

  // The denial event carries only a keyed digest, never the foreign user id or a plaintext key.
  test("denial payload carries only the keyed digest, never the foreign subject id or a plaintext key", async () => {
    const blindIndexKey = new Uint8Array(32).fill(7);
    configureBlindIndexKey(Buffer.from(blindIndexKey).toString("base64"));
    const userId = await seedMember(
      "foreign-tenant-user-2591@example.com",
      "Foreign Tenant User 2591",
      [TENANT_B],
    );

    await forgetErr(userSubject(userId), dpoUser, doorStack);

    const denied = await denials();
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
    const userId = await seedMember(
      "foreign-tenant-user-nokey@example.com",
      "Foreign Tenant User NoKey",
      [TENANT_B],
    );

    await forgetErr(userSubject(userId), dpoUser, doorStack);

    const denied = await denials();
    expect(denied).toHaveLength(1);
    expect(denied[0]?.payload).not.toHaveProperty("subjectKeyDigest");
  });

  async function createRecipient(name: string, author: typeof dpoUser) {
    const created = await createEventStoreExecutor(shareLikeTable, shareLikeEntity, {
      entityName: "probe",
    }).create({ recipientName: name }, author, systemDb(doorStack.db, author.tenantId));
    if (!created.isSuccess) throw new Error("create failed");
    return String(created.data.id);
  }

  test("DPO can forget a self-owned PII subject (share-token-like) in their own tenant", async () => {
    const subject = userSubject(await createRecipient("Tommy Recipient", dpoUser));

    const result = await forget(subject, dpoUser, doorStack);
    expect(result.subjectKey).toBe(`user:${subject.userId}`);
    await eraseKeys(doorStack);
    await expect(kms.getKey(subject)).rejects.toThrow("Subject key erased");
  });

  test("DPO cannot forget another tenant's self-owned PII subject → 403", async () => {
    // create()'s event stream is scoped to the AUTHOR's tenant, not the tenantDb override,
    // so only a TENANT_B actor really seeds the row under the foreign tenant.
    const foreignTenantAuthor = {
      id: "aaaaaaaa-aaaa-4aaa-8aaa-0000000000f2",
      tenantId: TENANT_B,
      roles: ["Member"],
    };
    const subjectId = await createRecipient("Peter Recipient", foreignTenantAuthor);

    const err = await forgetErr(userSubject(subjectId), dpoUser, doorStack);
    expect(err.httpStatus).toBe(403);
  });
});

// The existence probe skips tables that don't exist (fail-closed deny, not 500), so these
// stacks deliberately never create their probe table.
function describeMissingProbeTable(
  title: string,
  featureName: string,
  table: string,
  features: () => FeatureDefinition[],
  pushed: Parameters<typeof unsafePushTables>[1],
) {
  describe(title, () => {
    const probeEntity = createEntity({
      name: "probe",
      table,
      fields: { recipientName: selfNameField },
    });
    const probeFeature = defineFeature(featureName, (r) => {
      r.entity(probeEntity);
    });
    const bareStack = setupTestStackForSuite(() => ({
      features: [...features(), probeFeature],
      entityTables: false,
    }));

    beforeAll(async () => {
      await unsafePushTables(bareStack.db, pushed);
      expect(await tableExists(bareStack.db, table)).toBe(false);
    });

    test("missing self-PII probe table denies (403), doesn't 500", async () => {
      const err = await forgetErr(userSubject(TARGET_USER_ID), dpoUser, bareStack);
      expect(err.httpStatus).toBe(403);
    });
  });
}

describeMissingProbeTable(
  "crypto-shredding :: forget-subject subjectRowExistsInTenant missing table",
  "forget-subject-missing-table-probe",
  "read_forget_subject_missing_table_probe",
  () => [createCryptoShreddingFeature(), createConfigFeature(), createTenantFeature()],
  { tenantMembershipsTable },
);

describeMissingProbeTable(
  "crypto-shredding :: forget-subject missing table with user feature mounted",
  "forget-subject-missing-table-probe-with-user",
  "read_forget_subject_missing_table_probe_with_user",
  () => [createCryptoShreddingFeature(), ...identityFeatures()],
  { tenantMembershipsTable, userTable },
);

// user.email is searchable PII, so it is decrypted into the search index by design. What
// protects it is the purge on erasure, checked on the real field and across a reindex.
describe("crypto-shredding :: forget-subject purges user.email from the search index", () => {
  const emailStack = setupTestStackForSuite(() => ({
    features: [createCryptoShreddingFeature(), createUserFeature()],
  }));

  beforeEach(async () => {
    await resetTestTables(emailStack.db, [userTable, eventsTable]);
  });

  test("erased email is unfindable, including after a search-index rebuild", async () => {
    const email = "erase-me-1611@example.com";
    const { id: userId } = await seedUser(emailStack.db, {
      email,
      displayName: "Erase Me",
      emailVerified: true,
    });
    // user is systemStream: its events and search doc live on SYSTEM_TENANT_ID.
    const findable = () => isFindable(emailStack, SYSTEM_TENANT_ID, email, "user", userId);

    await emailStack.eventDispatcher?.runOnce();
    expect(await findable()).toBe(true);

    await forget(userSubject(userId), TestUsers.systemAdmin, emailStack);
    expect(await findable()).toBe(false);

    await eraseKeys(emailStack);

    // A rebuild must not resurrect the erased subject's email.
    const rebuild = await reindexEntity(
      emailStack.db,
      emailStack.registry,
      emailStack.search,
      "user",
      SYSTEM_TENANT_ID,
    );
    expect(rebuild.failures).toHaveLength(0);
    expect(await findable()).toBe(false);
  });
});
