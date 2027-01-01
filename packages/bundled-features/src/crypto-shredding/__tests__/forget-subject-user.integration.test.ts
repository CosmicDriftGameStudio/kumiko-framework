// forget-subject for a user of an app with accounts: erasing only the key would leave the
// forgotten user's credentials live, so the forget also closes the login door.

import { beforeEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import {
  computeBlindIndex,
  configureBlindIndexKey,
  configuredPiiSubjectKms,
  configurePiiSubjectKms,
  InMemoryKmsAdapter,
} from "@cosmicdrift/kumiko-framework/crypto";
import { fetchOne, selectMany, tableExists } from "@cosmicdrift/kumiko-framework/db";
import {
  defineFeature,
  EXT_USER_DATA,
  SYSTEM_TENANT_ID,
  type TenantId,
  type UserDataDeleteHook,
} from "@cosmicdrift/kumiko-framework/engine";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { createInMemoryFileProvider } from "@cosmicdrift/kumiko-framework/files";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import { rebuildProjection } from "@cosmicdrift/kumiko-framework/pipeline";
import { reindexEntity } from "@cosmicdrift/kumiko-framework/search";
import { createMeilisearchAdapter } from "@cosmicdrift/kumiko-framework/search/meilisearch";
import {
  deleteRowViaEventStore,
  resetPiiSubjectKmsForTests,
  resetTestTables,
  seedRow,
  seedRowViaEventStore,
  storedEvents,
  subjectKeysForEachTest,
} from "@cosmicdrift/kumiko-testing/helpers";
import { type TestStackOptions, unsafePushTables } from "@cosmicdrift/kumiko-testing/stack";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { type AccountOptions, storedAccount } from "../../__tests__/account-stage.ts";
import { identityFeatures } from "../../__tests__/feature-bundles.ts";
import { createAuthFoundationFeature } from "../../auth-foundation/index.ts";
import { createConfigFeature } from "../../config/index.ts";
import { createPersonalAccessTokensFeature } from "../../personal-access-tokens/feature.ts";
import { apiTokenTable } from "../../personal-access-tokens/schema/api-token.ts";
import { createTenantFeature } from "../../tenant/index.ts";
import { tenantMembershipsTable } from "../../tenant/membership-table.ts";
import { TenantHandlers } from "../../tenant/web/constants.ts";
import { USER_STATUS, userEntity, userTable } from "../../user/index.ts";
import { principalStatusPlugin } from "../../user/principal-status.ts";
import {
  dataRightsSuite,
  newTenantId,
} from "../../user-data-rights/__tests__/data-rights-stage.ts";
import { ownedRows } from "../../user-data-rights/__tests__/owned-rows.ts";
import { updateUserLifecycle } from "../../user-data-rights/index.ts";
import { EXPORT_JOB_STATUS } from "../../user-data-rights/schema/export-job.ts";
import { FORGET_SUBJECT_QUALIFIED_NAME, SUBJECT_FORGOTTEN_EVENT_NAME } from "../constants.ts";
import { createCryptoShreddingFeature } from "../feature.ts";
import {
  denied,
  dpo,
  foreignDpo,
  forgetSuite,
  forgotten,
  systemAdmin,
  userSubject,
} from "./forget-stage.ts";

const EMAIL = "erase-me-1611@example.com";
const HERE = dpo.tenantId;
const ELSEWHERE = foreignDpo.tenantId;

type LoginDoor = { readonly status: string | undefined; readonly tokens: readonly string[] };

/** An app with accounts and access tokens; every user it adds holds one token of another tenant. */
function accountSuite(options: Pick<TestStackOptions, "extraContext"> = {}) {
  const suite = forgetSuite({
    ...options,
    features: [
      ...identityFeatures(),
      createAuthFoundationFeature(),
      createPersonalAccessTokensFeature({ scopes: {} }),
    ],
  });
  const { stack } = suite;

  async function addUser(account: AccountOptions = {}): Promise<string> {
    const defaults = { email: EMAIL, tenants: [HERE], roles: ["Member"] };
    const { id: userId } = await storedAccount(stack, { ...defaults, ...account });
    await seedRow(stack.db, apiTokenTable, {
      id: crypto.randomUUID(),
      userId,
      tenantId: ELSEWHERE,
      name: "test-pat",
      tokenHash: crypto.randomUUID(),
      prefix: "ktest",
      scopes: "[]",
      createdAt: Temporal.Now.instant(),
    });
    return userId;
  }

  // The token resolver checks revokedAt, never the user's status, so both have to close.
  async function loginDoor(userId: string): Promise<LoginDoor> {
    const user = await fetchOne<{ status: string }>(stack.db, userTable, { id: userId });
    const tokens = await selectMany<{ revokedAt: unknown }>(stack.db, apiTokenTable, { userId });
    return {
      status: user?.status,
      tokens: tokens.map(({ revokedAt }) => (revokedAt === null ? "live" : "revoked")),
    };
  }

  return { ...suite, addUser, loginDoor };
}

const OPEN = { status: USER_STATUS.Active, tokens: ["live"] };
const CLOSED = { status: USER_STATUS.Deleted, tokens: ["revoked"] };

describe("forget-subject for a user with an account", () => {
  const suite = accountSuite();
  const { stack, addUser, auditTrail, eraseKeys, forget, keyState, loginDoor, refusal } = suite;

  const storedBeforeKms = async () => {
    resetPiiSubjectKmsForTests();
    const id = await addUser();
    configurePiiSubjectKms(new InMemoryKmsAdapter());
    return id;
  };
  const withoutEvents = async (seeding: Promise<string>) => {
    const id = await seeding;
    await resetTestTables(stack.db, [eventsTable]);
    return id;
  };

  test.each<[string, () => Promise<string>]>([
    ["a member of the DPO's tenant", () => addUser()],
    ["a user stored in plaintext before the KMS", storedBeforeKms],
    ["a user whose events were removed", () => withoutEvents(addUser())],
    ["a plaintext user without events", () => withoutEvents(storedBeforeKms())],
  ])("closes the login door and erases the key of %s, also when repeated", async (_case, seed) => {
    const userId = await seed();
    const subjectKey = `user:${userId}`;

    expect(await forget(userSubject(userId))).toBe(subjectKey);

    expect(await loginDoor(userId)).toEqual(CLOSED);
    await eraseKeys();
    expect(await keyState(userSubject(userId))).toBe("erased");
    const updates = await storedEvents(stack.db, { aggregateId: userId, type: "user.updated" });
    expect(updates.length).toBeGreaterThan(0);
    expect(JSON.stringify(updates.map((event) => event.payload))).not.toContain(EMAIL);

    expect(await forget(userSubject(userId))).toBe(subjectKey);
    expect(await auditTrail()).toEqual([forgotten(subjectKey), forgotten(subjectKey)]);
  });

  test("two users in a row, with a blind-index key configured", async () => {
    configureBlindIndexKey(Buffer.alloc(32, 11).toString("base64"));
    const userIds = [await addUser(), await addUser({ email: "second@example.com" })];

    for (const userId of userIds) {
      await forget(userSubject(userId));
      expect(await loginDoor(userId)).toEqual(CLOSED);
      await eraseKeys();
      expect(await keyState(userSubject(userId))).toBe("erased");
    }
    expect(await auditTrail()).toEqual(userIds.map((userId) => forgotten(`user:${userId}`)));
  });

  const adminDpo = { ...dpo, roles: ["DataProtectionOfficer", "Admin"] };

  test.each<[string, AccountOptions, typeof dpo, string]>([
    ["of another tenant", { tenants: [ELSEWHERE] }, dpo, "target_user_not_in_admin_tenant"],
    ["of two tenants", { tenants: [HERE, ELSEWHERE] }, dpo, "target_user_in_other_tenants"],
    ["above an Admin DPO", { roles: ["TenantAdmin"] }, adminDpo, "target_user_outranks_actor"],
    ["who is SystemAdmin", { globalRoles: ["SystemAdmin"] }, dpo, "target_user_outranks_actor"],
  ])("a DPO may not forget a user %s", async (_case, account, actor, denial) => {
    const userId = await addUser(account);

    expect(await refusal(userSubject(userId), actor)).toBe(`403 ${denial}`);

    expect(await loginDoor(userId)).toEqual(OPEN);
    await eraseKeys();
    expect(await keyState(userSubject(userId))).toBe("usable");
    // Without a blind-index key the event carries no digest of the subject at all.
    expect(await auditTrail()).toEqual([denied("user", denial)]);
  });

  test.each<[string, TenantId[]]>([
    ["of several tenants", [HERE, ELSEWHERE]],
    ["of no tenant", []],
  ])("a SystemAdmin forgets a user %s", async (_case, tenants) => {
    const userId = await addUser({ tenants });

    await forget(userSubject(userId), systemAdmin);

    expect(await loginDoor(userId)).toEqual(CLOSED);
  });

  test("a refusal names the foreign user by keyed digest only", async () => {
    const blindIndexKey = Buffer.alloc(32, 7);
    configureBlindIndexKey(blindIndexKey.toString("base64"));
    const userId = await addUser({ tenants: [ELSEWHERE] });
    const subjectKey = `user:${userId}`;

    await refusal(userSubject(userId));

    const event = denied("user", "target_user_not_in_admin_tenant");
    const subjectKeyDigest = computeBlindIndex(blindIndexKey, subjectKey);
    expect(await auditTrail()).toEqual([
      { ...event, payload: { ...event.payload, subjectKeyDigest } },
    ]);
    // Anyone could recompute an unkeyed hash of a known user id.
    expect(subjectKeyDigest).not.toBe(createHash("sha256").update(subjectKey).digest("base64url"));
  });

  test("a DPO forgets a person who is only a row in their tenant, not one elsewhere", async () => {
    const own = userSubject(await suite.create("recipient", { name: "Tommy Recipient" }));
    const foreign = userSubject(
      await suite.create("recipient", { name: "Peter Recipient" }, foreignDpo),
    );

    expect(await refusal(foreign)).toBe("403 target_user_not_in_admin_tenant");
    expect(await forget(own)).toBe(`user:${own.userId}`);

    await eraseKeys();
    expect([await keyState(own), await keyState(foreign)]).toEqual(["erased", "usable"]);
  });

  test("a row in the DPO's tenant does not open the account of another tenant's user", async () => {
    const userId = await addUser({ tenants: [ELSEWHERE] });
    const row = { id: userId, tenantId: HERE, name: "Also a recipient" };
    await seedRowViaEventStore(stack.db, suite.tableOf("recipient"), row);

    expect(await refusal(userSubject(userId))).toBe("403 target_user_not_in_admin_tenant");

    expect(await loginDoor(userId)).toEqual(OPEN);
  });

  test("a user whose stream is deleted but whose status is active stays blocked", async () => {
    const id = await addUser();
    await deleteRowViaEventStore(
      stack.db,
      { table: userTable, entity: userEntity, entityName: "user" },
      { id },
    );
    const account = async () => ({
      ...(await fetchOne<{ status: string; isDeleted: boolean }>(stack.db, userTable, { id })),
      principal: await principalStatusPlugin.resolveStatus(id, { db: stack.db }),
    });
    expect(await account()).toMatchObject({ status: USER_STATUS.Active, isDeleted: true });

    await forget(userSubject(id));
    await eraseKeys();

    expect(await keyState(userSubject(id))).toBe("erased");
    const blocked = { status: USER_STATUS.Deleted, isDeleted: true, principal: "blocked" };
    expect(await account()).toMatchObject(blocked);
    await rebuildProjection("user:projection:user-entity", {
      db: stack.db,
      registry: stack.registry,
    });
    expect(await account()).toMatchObject(blocked);
  });

  // user.email is searchable: the index holds it decrypted by design, only the purge protects it.
  test("the erased email is unfindable, also after a rebuild of the search index", async () => {
    const userId = await addUser();
    // Users are global: their events and search documents live on the system tenant.
    const findable = () => suite.findable("user", userId, EMAIL, SYSTEM_TENANT_ID);
    await stack.eventDispatcher?.runOnce();
    expect(await findable()).toBe(true);

    await forget(userSubject(userId), systemAdmin);
    expect(await findable()).toBe(false);

    await eraseKeys();
    const { db, registry, search } = stack;
    const rebuild = await reindexEntity(db, registry, search, "user", SYSTEM_TENANT_ID);
    expect(rebuild.failures).toEqual([]);
    expect(await findable()).toBe(false);
  });
});

describe("forget-subject while the search engine is unreachable", () => {
  const suite = accountSuite({
    extraContext: {
      searchAdapter: createMeilisearchAdapter({ url: "http://127.0.0.1:1", apiKey: "unused" }),
    },
  });

  test("rolls back as a whole: login door open, nothing recorded, key usable", async () => {
    const userId = await suite.addUser();
    await suite.create("message", { ownerId: userId, userNote: "SweepFailureNote" });

    expect(await suite.refusal(userSubject(userId))).toBe("500 internal_error");

    expect(await suite.loginDoor(userId)).toEqual(OPEN);
    expect(await suite.auditTrail()).toEqual([]);
    await suite.eraseKeys();
    expect(await suite.keyState(userSubject(userId))).toBe("usable");
  });
});

describe.each([
  [
    "without the user feature",
    () => [createConfigFeature(), createTenantFeature()],
    { tenantMembershipsTable },
  ],
  ["with the user feature", identityFeatures, { tenantMembershipsTable, userTable }],
])("forget-subject before the tables of an app exist, %s", (_case, features, existing) => {
  const { stack, refusal } = forgetSuite({ features: features(), entityTables: false });

  test("refuses the user instead of failing on the missing table", async () => {
    await unsafePushTables(stack.db, existing);
    expect(await tableExists(stack.db, "read_recipients")).toBe(false);

    const refused = await refusal(userSubject(crypto.randomUUID()));

    expect(refused).toBe("403 target_user_not_in_admin_tenant");
  });
});

describe("forget-subject in an app with user-data-rights", () => {
  const diaries = ownedRows("diary");
  let hookBehaviour: "erase" | "throw" | "incomplete" = "erase";
  const erase: UserDataDeleteHook = async (ctx, strategy) => {
    if (hookBehaviour === "throw") throw new Error("diary store down");
    await diaries.erase(ctx, strategy);
    return hookBehaviour === "incomplete"
      ? { status: "incomplete", reason: "provider copy remains" }
      : undefined;
  };
  const probe = defineFeature("forget-account-probe", (r) => {
    r.entity(diaries.entity);
    r.applyExtension({
      name: EXT_USER_DATA,
      entity: diaries.name,
      export: async () => null,
      delete: erase,
    });
  });

  const files = createInMemoryFileProvider();
  const { stack, member, rowOf, requestExport, runExports, jobOf } = dataRightsSuite({
    fileStore: files,
    features: [createCryptoShreddingFeature(), probe],
  });
  subjectKeysForEachTest();
  beforeEach(() => {
    hookBehaviour = "erase";
    files.clear();
  });

  async function userWithData() {
    const user = await member({ tenants: [newTenantId()] });
    const tenantDb = createTenantDb({
      db: stack.db,
      tenantId: user.tenantId,
      mode: "system",
      reason: "test stores a row of the user",
    });
    const stored = await diaries.executor.create({ text: "private" }, user, tenantDb);
    if (!stored.isSuccess) throw new Error(`diary not stored: ${stored.error.code}`);
    const jobId = await requestExport(user);
    await runExports();
    expect(files.keys().filter((key) => key.includes("exports/"))).toHaveLength(1);
    return { user, jobId };
  }

  const forgetAccount = (userId: string) =>
    stack.http.writeOk<{ incomplete: readonly Record<string, unknown>[] }>(
      FORGET_SUBJECT_QUALIFIED_NAME,
      { subject: userSubject(userId), reason: "authority request #42 (Art. 17)" },
      systemAdmin,
    );

  const diaryRows = () => selectMany(stack.db, diaries.table);
  const zips = () => files.keys().filter((key) => key.includes("exports/"));

  async function expectErased(userId: string, jobId: string) {
    expect(await diaryRows()).toEqual([]);
    expect(zips()).toEqual([]);
    expect(await jobOf(jobId)).toMatchObject({
      status: EXPORT_JOB_STATUS.Done,
      downloadStorageKey: null,
    });
    expect(await rowOf({ id: userId })).toMatchObject({
      status: USER_STATUS.Deleted,
      passwordHash: null,
    });
  }

  test("one command runs the delete hooks and removes the export bundle", async () => {
    const { user, jobId } = await userWithData();

    expect((await forgetAccount(user.id)).incomplete).toEqual([]);

    await expectErased(user.id, jobId);
  });

  test("a second call heals an account that is Deleted while its data is still there", async () => {
    const { user, jobId } = await userWithData();
    await updateUserLifecycle(stack.db, user.id, { status: USER_STATUS.Deleted });
    await configuredPiiSubjectKms()?.eraseKey(userSubject(user.id), { requestId: "test" });
    expect(await diaryRows()).toHaveLength(1);

    const { incomplete } = await forgetAccount(user.id);

    expect(incomplete).toEqual([
      { tenantId: user.tenantId, entityName: "user", reason: "email_already_erased" },
    ]);
    await expectErased(user.id, jobId);
  });

  test("a DPO may not forget a former member of another tenant, a SystemAdmin may", async () => {
    const there = newTenantId();
    const user = await member({ tenants: [dpo.tenantId, there] });
    for (const tenantId of [dpo.tenantId, there]) {
      const tenantDb = createTenantDb({
        db: stack.db,
        tenantId,
        mode: "system",
        reason: "test stores a row of the user",
      });
      const stored = await diaries.executor.create(
        { text: "private" },
        { ...user, tenantId },
        tenantDb,
      );
      if (!stored.isSuccess) throw new Error(`diary not stored: ${stored.error.code}`);
    }
    await stack.http.writeOk(
      TenantHandlers.removeMember,
      { userId: user.id, tenantId: there },
      systemAdmin,
    );

    const refused = await stack.http.writeErr(
      FORGET_SUBJECT_QUALIFIED_NAME,
      { subject: userSubject(user.id), reason: "authority request #42 (Art. 17)" },
      dpo,
    );

    expect(refused).toMatchObject({
      httpStatus: 403,
      details: { reason: "target_user_in_other_tenants" },
    });
    expect(await diaryRows()).toHaveLength(2);
    expect((await rowOf(user)).status).toBe(USER_STATUS.Active);
    const key = await configuredPiiSubjectKms()?.getKey(userSubject(user.id), {
      requestId: "test",
    });
    expect(key).toBeDefined();

    expect((await forgetAccount(user.id)).incomplete).toEqual([]);
    expect(await diaryRows()).toEqual([]);
  });

  test("a throwing hook rolls everything back", async () => {
    const { user } = await userWithData();
    hookBehaviour = "throw";

    const response = await stack.http.write(
      FORGET_SUBJECT_QUALIFIED_NAME,
      { subject: userSubject(user.id), reason: "authority request #42 (Art. 17)" },
      systemAdmin,
    );

    expect(response.status).toBe(500);
    expect(await diaryRows()).toHaveLength(1);
    expect(zips()).toHaveLength(1);
    expect((await rowOf(user)).status).toBe(USER_STATUS.Active);
    expect(await storedEvents(stack.db, { type: SUBJECT_FORGOTTEN_EVENT_NAME })).toEqual([]);
    const key = await configuredPiiSubjectKms()?.getKey(userSubject(user.id), {
      requestId: "test",
    });
    expect(key).toBeDefined();
  });

  test("an incomplete hook is named in the answer and the erasure goes on", async () => {
    const { user, jobId } = await userWithData();
    hookBehaviour = "incomplete";

    const { incomplete } = await forgetAccount(user.id);

    expect(incomplete).toEqual([
      { tenantId: user.tenantId, entityName: "diary", reason: "provider copy remains" },
    ]);
    await expectErased(user.id, jobId);
  });
});
