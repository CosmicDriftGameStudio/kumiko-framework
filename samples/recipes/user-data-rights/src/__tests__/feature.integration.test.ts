// User-data-rights recipe — integration test.
//
// Pins that the two hooks from feature.ts do exactly what the recipe README promises:
//   1. The user's notes land in the bundle snippet via the export hook.
//   2. The forget-cleanup cron removes the notes via the delete hook (strategy "delete", default).
//   3. Strategy "anonymize" (HR override) sets authorId=null instead of deleting — the row stays
//      intact for multi-user refs.

import { beforeAll, describe, expect, test } from "bun:test";
import { createAuthFoundationFeature } from "@cosmicdrift/kumiko-bundled-features/auth-foundation";
import { createComplianceProfilesFeature } from "@cosmicdrift/kumiko-bundled-features/compliance-profiles";
import { createDataRetentionFeature } from "@cosmicdrift/kumiko-bundled-features/data-retention";
import { createSessionsFeature } from "@cosmicdrift/kumiko-bundled-features/sessions";
import {
  tenantMembershipEntity,
  tenantMembershipsTable,
} from "@cosmicdrift/kumiko-bundled-features/tenant";
import {
  createUserFeature,
  USER_STATUS,
  userTable,
} from "@cosmicdrift/kumiko-bundled-features/user";
import {
  createUserDataRightsFeature,
  runForgetCleanup,
  runUserExport,
} from "@cosmicdrift/kumiko-bundled-features/user-data-rights";
import { createTenantDb, insertOne, selectMany } from "@cosmicdrift/kumiko-framework/db";
import { EXT_USER_DATA, type UserDataDeleteHook } from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser } from "@cosmicdrift/kumiko-framework/seeding";
import { getTemporal } from "@cosmicdrift/kumiko-framework/time";
import {
  colleagueOf,
  deleteRowViaEventStore,
  seedRowViaEventStore,
  setupTestStackForSuite,
  userOfNewTenant,
} from "@cosmicdrift/kumiko-testing/helpers";
import { unsafeCreateEntityTable } from "@cosmicdrift/kumiko-testing/stack";
import { muteEntity, mutesTable, type NoteRow, notesFeature, notesTable } from "../feature";
import { privacyOpsFeature } from "../operator-screens";

const stack = setupTestStackForSuite(() => ({
  features: [
    createUserFeature(),
    createAuthFoundationFeature(),
    createSessionsFeature(),
    createDataRetentionFeature(),
    createComplianceProfilesFeature(),
    createUserDataRightsFeature(),
    notesFeature,
    privacyOpsFeature,
  ],
}));
beforeAll(() => unsafeCreateEntityTable(stack.db, tenantMembershipEntity));

const inMinutes = (minutes: number) => getTemporal().Now.instant().add({ minutes });
const GRACE_PERIOD_OVER = { status: USER_STATUS.DeletionRequested, gracePeriodEnd: inMinutes(-1) };

/** Alice in a tenant of her own per test, so rows from other tests never show up. */
async function seedAlice(account: Record<string, unknown> = {}) {
  const alice = userOfNewTenant(["Member"]);
  const roles = '["Member"]';
  await seedRowViaEventStore(stack.db, userTable, {
    id: alice.id,
    email: `${alice.id}@recipe.test`,
    passwordHash: "h",
    displayName: "Alice",
    locale: "de",
    emailVerified: true,
    roles,
    status: USER_STATUS.Active,
    gracePeriodEnd: null,
    ...account,
  });
  const membership = { tenantId: alice.tenantId, userId: alice.id, roles };
  await seedRowViaEventStore(stack.db, tenantMembershipsTable, membership);
  return {
    ...alice,
    writeNote: (title: string) =>
      insertOne(stack.db, notesTable, {
        id: crypto.randomUUID(),
        tenantId: alice.tenantId,
        authorId: alice.id,
        title,
        body: `body for ${title}`,
      }),
    notes: () => selectMany<NoteRow>(stack.db, notesTable, { tenantId: alice.tenantId }),
  };
}

const runForgetCron = (now = inMinutes(0)) =>
  runForgetCleanup({ db: stack.db, registry: stack.registry, now });

describe("user-data-rights recipe :: EXT_USER_DATA hooks cover the notes domain", () => {
  test("the export bundle contains the notes via the hook", async () => {
    const alice = await seedAlice();
    await alice.writeNote("first");
    await alice.writeNote("second");

    const bundle = await runUserExport({
      db: stack.db,
      registry: stack.registry,
      userId: alice.id,
      now: inMinutes(0),
    });

    const ownTenant = bundle.tenants.find(({ tenantId }) => tenantId === alice.tenantId);
    const notes = ownTenant?.entities.find(({ entity }) => entity === "note");
    expect(notes?.rows.map((row) => row["title"]).sort()).toEqual(["first", "second"]);
  });

  test("the forget cron with strategy=delete removes the notes (default path)", async () => {
    const alice = await seedAlice(GRACE_PERIOD_OVER);
    await alice.writeNote("to-delete");
    expect((await runForgetCron()).processedUserIds).toContain(alice.id);
    expect(await alice.notes()).toEqual([]);
  });

  test("strategy=anonymize: authorId=null, row remains (HR-Compliance path)", async () => {
    const alice = await seedAlice();
    await alice.writeNote("stays-anonymous");

    const usage = stack.registry
      .getExtensionUsages(EXT_USER_DATA)
      .find(({ entityName }) => entityName === "note");
    const hooks = usage?.options as { delete?: UserDataDeleteHook } | undefined;
    const { tenantId, id: userId } = alice;
    const db = createTenantDb({ db: stack.db, tenantId });
    await hooks?.delete?.({ db, registry: stack.registry, tenantId, userId }, "anonymize");

    const notes = await alice.notes();
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ authorId: null, title: "stays-anonymous" });
  });
});

test("the forget cron erases every mute naming the user once, trashed ones included, and keeps the rest", async () => {
  const alice = await seedAlice(GRACE_PERIOD_OVER);
  const [bob, carol, elsewhere] = [colleagueOf(alice), colleagueOf(alice), userOfNewTenant()];
  const { tenantId } = alice;
  async function mute(userId: string, mutedUserId: string, inTenant = tenantId): Promise<string> {
    const id = crypto.randomUUID();
    const row = { id, tenantId: inTenant, userId, mutedUserId };
    await seedRowViaEventStore(stack.db, mutesTable, row);
    return id;
  }
  await mute(alice.id, bob.id);
  await mute(bob.id, alice.id);
  await mute(alice.id, alice.id);
  const trashed = await mute(alice.id, carol.id);
  const unrelated = await mute(bob.id, carol.id);
  const otherTenant = await mute(alice.id, bob.id, elsewhere.tenantId);
  const mutes = { table: mutesTable, entity: muteEntity, entityName: "mute" };
  await deleteRowViaEventStore(stack.db, mutes, { id: trashed }, { tenantId });

  expect((await runForgetCron()).processedUserIds).toContain(alice.id);

  const mutesLeftIn = async (tenant: { tenantId: string }) =>
    (await selectMany(stack.db, mutesTable, { tenantId: tenant.tenantId })).map(({ id }) => id);
  expect(await mutesLeftIn(alice)).toEqual([unrelated]);
  expect(await mutesLeftIn(elsewhere)).toEqual([otherTenant]);
});

test("a tenant admin arms Alice's deletion; after the grace period the forget cron removes her notes", async () => {
  const alice = await seedAlice();
  await alice.writeNote("first");

  const result = await stack.http.writeOk<{ status: string }>(
    "user-data-rights:write:request-deletion-for-user",
    { userId: alice.id },
    colleagueOf(alice, ["Admin"]),
  );
  expect(result.status).toBe(USER_STATUS.DeletionRequested);
  const [armed] = await selectMany(stack.db, userTable, { id: alice.id });
  expect(armed).toMatchObject({ status: USER_STATUS.DeletionRequested });

  await runForgetCron(inMinutes(91 * 24 * 60));
  expect(await selectMany(stack.db, notesTable, { authorId: alice.id })).toEqual([]);
});

describe("operator screens", () => {
  test("the app nav points at a mounted screen only a SystemAdmin can fill", async () => {
    const nav = stack.registry.getNav("privacy-ops:nav:download-attempts");
    expect(stack.registry.getScreen(nav?.screen ?? "")).toBeDefined();

    const query = "user-data-rights:query:download-attempt:list";
    await stack.http.queryOk(query, {}, createTestUser({ roles: ["SystemAdmin"] }));
    const denied = await stack.http.queryErr(query, {}, createTestUser({ roles: ["Admin"] }));
    expect(denied.code).toBe("access_denied");
  });
});
