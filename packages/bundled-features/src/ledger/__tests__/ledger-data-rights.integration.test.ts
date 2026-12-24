// Export, erasure and tenant destroy of ledger and folder rows, booked through the HTTP handlers.
// Both kinds of removal go through the event store, so a rebuild must not bring rows back.
import { beforeAll, describe, expect, test } from "bun:test";
import { buildEntityTable, createTenantDb, selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  EXT_USER_DATA,
  type SessionUser,
  type UserDataDeleteHook,
  type UserDataHookCtx,
} from "@cosmicdrift/kumiko-framework/engine";
import { rebuildProjection } from "@cosmicdrift/kumiko-framework/pipeline";
import { setupTestStackForSuite, userOfNewTenant } from "@cosmicdrift/kumiko-testing/helpers";
import { type AccountOptions, storedAccount, storedTenant } from "../../__tests__/account-stage.ts";
import { tenantLifecycleFeatures } from "../../__tests__/feature-bundles.ts";
import { folderAssignmentEntity, folderEntity } from "../../folders/entity.ts";
import { createFoldersFeature, FoldersHandlers } from "../../folders/index.ts";
import { seedTenantMembership } from "../../tenant/seeding.ts";
import {
  driveDestructionToCompletion,
  seedDestroyingTenant,
} from "../../tenant-lifecycle/testing.ts";
import { createUserFeature } from "../../user/index.ts";
import { softDeleteUserViaEventStore } from "../../user/testing.ts";
import { accountTable, scheduleTable, transactionTable } from "../executor.ts";
import { createLedgerFeature } from "../feature.ts";
import {
  accountDeleteHook,
  createLedgerExportHooks,
  scheduleDeleteHook,
  transactionDeleteHook,
} from "../user-data-hooks.ts";
import { DEFAULT_LEDGER_ACCESS } from "../web/constants.ts";
import { rentLedger } from "./ledger-stage.ts";

const TABLES = [
  accountTable,
  transactionTable,
  scheduleTable,
  buildEntityTable(folderEntity),
  buildEntityTable(folderAssignmentEntity),
];
const PROJECTIONS = [
  "ledger:projection:account-entity",
  "ledger:projection:transaction-entity",
  "ledger:projection:schedule-entity",
  "folders:projection:folder-entity",
  "folders:projection:folder-assignment-entity",
];
// What `bookedTenant` leaves in each of the tables.
const BOOKED = [2, 1, 1, 1, 1];
const LEDGER_ERASED = [0, 0, 0, 1, 1];
const NOTHING = [0, 0, 0, 0, 0];

const stack = setupTestStackForSuite(() => ({
  features: [
    ...tenantLifecycleFeatures(),
    createUserFeature(),
    createLedgerFeature(),
    createFoldersFeature({ parents: ["account"] }),
  ],
  jobs: { consumerLane: "worker" },
}));

/** The admin of a tenant with an entry, a schedule and a bank account in a folder. */
async function bookedTenant(): Promise<SessionUser> {
  const admin = { ...userOfNewTenant(), tenantId: await storedTenant(stack) };
  const { bank, book, createSchedule, write } = await rentLedger(stack, admin);
  await book(50000);
  await createSchedule();
  const folder = await write(FoldersHandlers.createFolder, { name: "Loans" });
  const assignment = { folderId: folder.id, entityType: "account", entityId: bank };
  await write(FoldersHandlers.setFolder, assignment);
  return admin;
}

const rowCounts = ({ tenantId }: SessionUser) =>
  Promise.all(
    TABLES.map(async (table) => (await selectMany(stack.db, table, { tenantId })).length),
  );

async function rowCountsAfterRebuild(user: SessionUser) {
  for (const name of PROJECTIONS) {
    await rebuildProjection(name, { db: stack.db, registry: stack.registry });
  }
  return rowCounts(user);
}

const hookCtx = (
  { id: userId, tenantId }: SessionUser,
  tenantModel?: UserDataHookCtx["tenantModel"],
): UserDataHookCtx => ({
  db: createTenantDb({ db: stack.db, tenantId, mode: "tenant" }),
  registry: stack.registry,
  tenantId,
  userId,
  ...(tenantModel !== undefined && { tenantModel }),
});

describe("the export of a user", () => {
  const ADMINS_ONLY = { roles: ["TenantAdmin"] };
  const REFUSED = [undefined, undefined, undefined];
  let booked: SessionUser;

  beforeAll(async () => {
    booked = await bookedTenant();
    await bookedTenant();
  });

  /** The tenants of the exported accounts, transactions and schedules. */
  async function exportedTenants(user: SessionUser, rule = DEFAULT_LEDGER_ACCESS) {
    const { account, transaction, schedule } = createLedgerExportHooks(rule);
    const ctx = hookCtx(user);
    const snippets = [await account(ctx), await transaction(ctx), await schedule(ctx)];
    return snippets.map((snippet) => snippet?.rows.map((row) => row["tenantId"]));
  }
  const memberOfBooked = (options: AccountOptions) =>
    storedAccount(stack, { tenants: [booked.tenantId], ...options });
  const allRows = () => {
    const { tenantId } = booked;
    return [[tenantId, tenantId], [tenantId], [tenantId]];
  };

  test("has the rows of the tenant, or nothing where there are none", async () => {
    expect(await exportedTenants(await memberOfBooked({ roles: ["TenantAdmin"] }))).toEqual(
      allRows(),
    );
    expect(await exportedTenants(await memberOfBooked({ roles: ["TenantMember"] }))).toEqual(
      allRows(),
    );
    const elsewhere = await storedAccount(stack, { roles: ["TenantAdmin"] });
    expect(await exportedTenants(elsewhere)).toEqual(REFUSED);
  });

  test("follows a narrower ledger rule, by role in the tenant or global role", async () => {
    const admin = await memberOfBooked({ roles: ["TenantAdmin"] });
    const member = await memberOfBooked({ roles: ["TenantMember"] });
    expect(await exportedTenants(admin, ADMINS_ONLY)).toEqual(allRows());
    expect(await exportedTenants(member, ADMINS_ONLY)).toEqual(REFUSED);

    const auditorsOnly = { roles: ["LedgerAuditor"] };
    const auditor = await memberOfBooked({
      roles: ["TenantMember"],
      globalRoles: ["LedgerAuditor"],
    });
    expect(await exportedTenants(auditor, auditorsOnly)).toEqual(allRows());
    expect(await exportedTenants(member, auditorsOnly)).toEqual(REFUSED);
  });

  test("does not count a role in another tenant", async () => {
    const outsider = await storedAccount(stack, { roles: ["TenantAdmin"] });
    const { tenantId } = booked;
    expect(await exportedTenants({ ...outsider, tenantId })).toEqual(REFUSED);

    const crossMember = await storedAccount(stack, { roles: ["TenantAdmin"] });
    const roles = ["TenantMember"];
    await seedTenantMembership(stack.db, { userId: crossMember.id, tenantId, roles });
    expect(await exportedTenants({ ...crossMember, tenantId })).toEqual(allRows());
    expect(await exportedTenants({ ...crossMember, tenantId }, ADMINS_ONLY)).toEqual(REFUSED);
  });

  test("is empty once the user is deleted", async () => {
    const member = await memberOfBooked({ roles: ["TenantAdmin"] });
    expect(await exportedTenants(member)).toEqual(allRows());
    await softDeleteUserViaEventStore(stack.db, member.id);
    expect(await exportedTenants(member)).toEqual(REFUSED);
  });
});

describe("the erasure of a user", () => {
  const deleteHookByEntity: Readonly<Record<string, UserDataDeleteHook>> = {
    account: accountDeleteHook,
    transaction: transactionDeleteHook,
    schedule: scheduleDeleteHook,
  };

  // The forget orchestrator runs the hooks in registration order: accounts before their postings.
  async function erase(ctx: UserDataHookCtx, strategy: "delete" | "anonymize") {
    const registered = stack.registry
      .getExtensionUsages(EXT_USER_DATA)
      .map(({ entityName }) => entityName)
      .filter((entityName) => entityName in deleteHookByEntity);
    expect(registered).toEqual(["account", "transaction", "schedule"]);
    for (const entityName of registered) await deleteHookByEntity[entityName]?.(ctx, strategy);
  }

  test("removes the ledger of a single-user tenant for good", async () => {
    const [admin, other] = [await bookedTenant(), await bookedTenant()];
    expect(await rowCounts(admin)).toEqual(BOOKED);
    await erase(hookCtx(admin, "single-user"), "delete");
    expect(await rowCounts(admin)).toEqual(LEDGER_ERASED);
    expect(await rowCountsAfterRebuild(admin)).toEqual(LEDGER_ERASED);
    expect(await rowCounts(other)).toEqual(BOOKED);
  });

  test.each([
    ["multi-user", "delete"],
    [undefined, "delete"],
    ["single-user", "anonymize"],
  ] as const)("keeps the rows in a tenant model %s with strategy %s", async (model, strategy) => {
    const admin = await bookedTenant();
    await erase(hookCtx(admin, model), strategy);
    expect(await rowCounts(admin)).toEqual(BOOKED);
  });
});

test("destroying a tenant removes its ledger and folder rows for good, only its own", async () => {
  const [destroyed, other] = [await bookedTenant(), await bookedTenant()];
  expect(await rowCounts(destroyed)).toEqual(BOOKED);
  await seedDestroyingTenant(stack, destroyed.tenantId);
  const end = await driveDestructionToCompletion(stack, stack.db, destroyed.tenantId);
  expect(end).toBe("destroyed");
  expect(await rowCounts(destroyed)).toEqual(NOTHING);
  expect(await rowCountsAfterRebuild(destroyed)).toEqual(NOTHING);
  expect(await rowCounts(other)).toEqual(BOOKED);
});
