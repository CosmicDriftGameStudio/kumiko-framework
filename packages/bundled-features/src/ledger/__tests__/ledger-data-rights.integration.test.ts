// Ledger + folders GDPR coverage on the real stack: rows are booked through the HTTP handlers,
// the user-data hooks run against the real tenant db, tenant destroy runs through the real sweep.
// Erasure and destroy go through the event store, so a projection rebuild must not bring rows back.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { buildEntityTable, createTenantDb, selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  EXT_USER_DATA,
  type TenantId,
  type UserDataDeleteHook,
  type UserDataHookCtx,
} from "@cosmicdrift/kumiko-framework/engine";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { rebuildProjection } from "@cosmicdrift/kumiko-framework/pipeline";
import { createTestUser, TestUsers, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { resetTestTables } from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
} from "@cosmicdrift/kumiko-testing/stack";
import {
  createComplianceProfilesFeature,
  tenantComplianceProfileEntity,
} from "../../compliance-profiles/feature.ts";
import { createConfigFeature } from "../../config/index.ts";
import { folderAssignmentEntity, folderEntity } from "../../folders/entity.ts";
import { createFoldersFeature, FoldersHandlers } from "../../folders/index.ts";
import { createTenantFeature } from "../../tenant/index.ts";
import { seedTenantMembership } from "../../tenant/seeding.ts";
import { TenantHandlers } from "../../tenant/web/constants.ts";
import { createTenantLifecycleFeature } from "../../tenant-lifecycle/index.ts";
import {
  driveDestructionToCompletion,
  seedDestroyingTenant,
} from "../../tenant-lifecycle/testing.ts";
import { createUserFeature } from "../../user/index.ts";
import { seedUser } from "../../user/seeding.ts";
import { softDeleteUserViaEventStore } from "../../user/testing.ts";
import { accountEntity, scheduleEntity, transactionEntity } from "../entity.ts";
import { accountTable, scheduleTable, transactionTable } from "../executor.ts";
import { createLedgerFeature } from "../feature.ts";
import {
  accountDeleteHook,
  createLedgerExportHooks,
  scheduleDeleteHook,
  transactionDeleteHook,
} from "../user-data-hooks.ts";
import { DEFAULT_LEDGER_ACCESS, LedgerHandlers } from "../web/constants.ts";

const tenantOne = testTenantId(61);
const tenantTwo = testTenantId(62);
const adminOne = createTestUser({ roles: ["TenantAdmin"], tenantId: tenantOne });
const adminTwo = createTestUser({ roles: ["TenantAdmin"], tenantId: tenantTwo });

const folderTable = buildEntityTable(folderEntity);
const folderAssignmentTable = buildEntityTable(folderAssignmentEntity);

const ACCOUNT_PROJECTION = "ledger:projection:account-entity";
const TRANSACTION_PROJECTION = "ledger:projection:transaction-entity";
const SCHEDULE_PROJECTION = "ledger:projection:schedule-entity";
const FOLDER_PROJECTION = "folders:projection:folder-entity";
const FOLDER_ASSIGNMENT_PROJECTION = "folders:projection:folder-assignment-entity";

let stack: TestStack;

beforeAll(async () => {
  stack = await setupTestStack({
    features: [
      createConfigFeature(),
      createTenantFeature(),
      createUserFeature(),
      createComplianceProfilesFeature(),
      createTenantLifecycleFeature(),
      createLedgerFeature(),
      createFoldersFeature({ parents: ["account"] }),
    ],
    jobs: { consumerLane: "worker" },
  });
  await unsafeCreateEntityTable(stack.db, tenantComplianceProfileEntity);
  await unsafeCreateEntityTable(stack.db, accountEntity);
  await unsafeCreateEntityTable(stack.db, transactionEntity);
  await unsafeCreateEntityTable(stack.db, scheduleEntity);
  await unsafeCreateEntityTable(stack.db, folderEntity);
  await unsafeCreateEntityTable(stack.db, folderAssignmentEntity);
});

afterAll(async () => {
  await stack.cleanup();
});

beforeEach(async () => {
  await resetTestTables(stack.db, [
    eventsTable,
    "read_ledger_accounts",
    "read_ledger_transactions",
    "read_ledger_schedules",
    "read_tenant_memberships",
    "read_folders",
    "read_folder_assignments",
  ]);
});

async function bookRentBook(admin: typeof adminOne): Promise<void> {
  const bank = await stack.http.writeOk<{ id: string }>(
    LedgerHandlers.createAccount,
    { name: "Bank", type: "asset" },
    admin,
  );
  const rent = await stack.http.writeOk<{ id: string }>(
    LedgerHandlers.createAccount,
    { name: "Rent", type: "income" },
    admin,
  );
  await stack.http.writeOk(
    LedgerHandlers.createTransaction,
    {
      date: "2026-01-15",
      description: "Rent January",
      lines: [
        { accountId: bank.id, amount: 50000 },
        { accountId: rent.id, amount: -50000 },
      ],
    },
    admin,
  );
  await stack.http.writeOk(
    LedgerHandlers.createSchedule,
    {
      description: "Rent",
      startDate: "2026-01-01",
      interval: "monthly",
      amount: 50000,
      debitAccountId: bank.id,
      creditAccountId: rent.id,
    },
    admin,
  );
  const folder = await stack.http.writeOk<{ id: string }>(
    FoldersHandlers.createFolder,
    { name: "Loans" },
    admin,
  );
  await stack.http.writeOk(
    FoldersHandlers.setFolder,
    { folderId: folder.id, entityType: "account", entityId: bank.id },
    admin,
  );
}

function hookCtx(
  admin: typeof adminOne,
  tenantModel?: "single-user" | "multi-user",
): UserDataHookCtx {
  return {
    db: createTenantDb({ db: stack.db, tenantId: admin.tenantId, mode: "tenant" }),
    registry: stack.registry,
    tenantId: admin.tenantId,
    userId: admin.id,
    ...(tenantModel !== undefined && { tenantModel }),
  };
}

async function ledgerRowCounts(tenantId: TenantId): Promise<number[]> {
  return [
    (await selectMany(stack.db, accountTable, { tenantId })).length,
    (await selectMany(stack.db, transactionTable, { tenantId })).length,
    (await selectMany(stack.db, scheduleTable, { tenantId })).length,
  ];
}

async function rebuildAll(): Promise<void> {
  for (const name of [
    ACCOUNT_PROJECTION,
    TRANSACTION_PROJECTION,
    SCHEDULE_PROJECTION,
    FOLDER_PROJECTION,
    FOLDER_ASSIGNMENT_PROJECTION,
  ]) {
    await rebuildProjection(name, { db: stack.db, registry: stack.registry });
  }
}

const {
  account: accountExportHook,
  transaction: transactionExportHook,
  schedule: scheduleExportHook,
} = createLedgerExportHooks(DEFAULT_LEDGER_ACCESS);

let memberCounter = 0;

async function seedMember(
  tenantId: TenantId,
  membershipRoles: string[],
  globalRoles?: string[],
): Promise<typeof adminOne> {
  memberCounter += 1;
  const { id } = await seedUser(stack.db, {
    email: `ledger-export-member-${memberCounter}-${randomUUID()}@example.com`,
    displayName: "Member",
    ...(globalRoles !== undefined && { roles: globalRoles }),
  });
  await seedTenantMembership(stack.db, { userId: id, tenantId, roles: membershipRoles });
  return createTestUser({ id, roles: membershipRoles, tenantId });
}

describe("ledger EXT_USER_DATA export", () => {
  test("exports the tenant's accounts, transactions and schedules, and nothing of other tenants", async () => {
    const member = await seedMember(tenantOne, ["TenantAdmin"]);
    await bookRentBook(adminOne);
    await bookRentBook(adminTwo);

    const accounts = await accountExportHook(hookCtx(member));
    const transactions = await transactionExportHook(hookCtx(member));
    const schedules = await scheduleExportHook(hookCtx(member));

    expect(accounts?.rows).toHaveLength(2);
    expect(transactions?.rows).toHaveLength(1);
    expect(schedules?.rows).toHaveLength(1);
    for (const snippet of [accounts, transactions, schedules]) {
      for (const row of snippet?.rows ?? []) expect(row["tenantId"]).toBe(tenantOne);
    }
  });

  test("returns null for a tenant without ledger rows", async () => {
    const member = await seedMember(tenantOne, ["TenantAdmin"]);
    expect(await accountExportHook(hookCtx(member))).toBeNull();
    expect(await transactionExportHook(hookCtx(member))).toBeNull();
    expect(await scheduleExportHook(hookCtx(member))).toBeNull();
  });

  test("a member with a ledger role gets the rows, one without gets null under a narrower rule", async () => {
    const admin = await seedMember(tenantOne, ["TenantAdmin"]);
    const member = await seedMember(tenantOne, ["TenantMember"]);
    await bookRentBook(adminOne);

    const adminOnly = createLedgerExportHooks({ roles: ["TenantAdmin"] });
    expect((await adminOnly.account(hookCtx(admin)))?.rows).toHaveLength(2);
    expect(await adminOnly.account(hookCtx(member))).toBeNull();
    expect(await adminOnly.transaction(hookCtx(member))).toBeNull();
    expect(await adminOnly.schedule(hookCtx(member))).toBeNull();
    expect((await accountExportHook(hookCtx(member)))?.rows).toHaveLength(2);
  });

  test("export reads roles through the tenant-scoped db: an admin membership in another tenant does not count", async () => {
    const crossMember = await seedMember(tenantTwo, ["TenantAdmin"]);
    await seedTenantMembership(stack.db, {
      userId: crossMember.id,
      tenantId: tenantOne,
      roles: ["TenantMember"],
    });
    await bookRentBook(adminOne);

    const adminOnly = createLedgerExportHooks({ roles: ["TenantAdmin"] });
    expect(await adminOnly.account(hookCtx({ ...crossMember, tenantId: tenantOne }))).toBeNull();
  });

  test("a global role grants access when the ledger rule names it", async () => {
    const auditor = await seedMember(tenantOne, ["TenantMember"], ["LedgerAuditor"]);
    await bookRentBook(adminOne);

    const auditorsOnly = createLedgerExportHooks({ roles: ["LedgerAuditor"] });
    expect((await auditorsOnly.account(hookCtx(auditor)))?.rows).toHaveLength(2);
  });

  test("a soft-deleted user gets null", async () => {
    const member = await seedMember(tenantOne, ["TenantAdmin"]);
    await bookRentBook(adminOne);
    await softDeleteUserViaEventStore(stack.db, member.id);

    expect(await accountExportHook(hookCtx(member))).toBeNull();
  });

  test("a user without a membership in the tenant gets null", async () => {
    await bookRentBook(adminOne);
    const outsider = await seedMember(tenantTwo, ["TenantAdmin"]);
    expect(await accountExportHook(hookCtx({ ...outsider, tenantId: tenantOne }))).toBeNull();
  });
});

describe("ledger EXT_USER_DATA delete", () => {
  const deleteHookByEntity: Readonly<Record<string, UserDataDeleteHook>> = {
    account: accountDeleteHook,
    transaction: transactionDeleteHook,
    schedule: scheduleDeleteHook,
  };

  // The forget orchestrator runs the hooks in registration order, so accounts go before their postings.
  async function runDeleteHooks(
    ctx: UserDataHookCtx,
    strategy: "delete" | "anonymize",
  ): Promise<void> {
    const registeredEntities = stack.registry
      .getExtensionUsages(EXT_USER_DATA)
      .map((usage) => usage.entityName)
      .filter((entityName) => entityName in deleteHookByEntity);
    expect(registeredEntities).toEqual(["account", "transaction", "schedule"]);
    for (const entityName of registeredEntities) {
      await deleteHookByEntity[entityName]?.(ctx, strategy);
    }
  }

  test("single-user tenant: deletes the rows and a rebuild does not bring them back", async () => {
    await bookRentBook(adminOne);
    await bookRentBook(adminTwo);
    expect(await ledgerRowCounts(tenantOne)).toEqual([2, 1, 1]);

    await runDeleteHooks(hookCtx(adminOne, "single-user"), "delete");
    expect(await ledgerRowCounts(tenantOne)).toEqual([0, 0, 0]);

    await rebuildAll();
    expect(await ledgerRowCounts(tenantOne)).toEqual([0, 0, 0]);
    expect(await ledgerRowCounts(tenantTwo)).toEqual([2, 1, 1]);
  });

  test("multi-user tenant: no-op", async () => {
    await bookRentBook(adminOne);
    await runDeleteHooks(hookCtx(adminOne, "multi-user"), "delete");
    expect(await ledgerRowCounts(tenantOne)).toEqual([2, 1, 1]);
  });

  test("tenant model unset: no-op", async () => {
    await bookRentBook(adminOne);
    await runDeleteHooks(hookCtx(adminOne), "delete");
    expect(await ledgerRowCounts(tenantOne)).toEqual([2, 1, 1]);
  });

  test("anonymize strategy: no-op even for a single-user tenant", async () => {
    await bookRentBook(adminOne);
    await runDeleteHooks(hookCtx(adminOne, "single-user"), "anonymize");
    expect(await ledgerRowCounts(tenantOne)).toEqual([2, 1, 1]);
  });
});

describe("ledger and folders EXT_TENANT_DATA destroy", () => {
  test("destroying a tenant removes its ledger and folder rows, keeps other tenants', and a rebuild does not resurrect them", async () => {
    for (const [key, id] of [
      ["ledger-destroy-one", tenantOne],
      ["ledger-destroy-two", tenantTwo],
    ] as const) {
      await stack.http.writeOk(
        TenantHandlers.create,
        { id, key, name: key },
        TestUsers.systemAdmin,
      );
    }
    await bookRentBook(adminOne);
    await bookRentBook(adminTwo);

    await seedDestroyingTenant(stack, tenantOne);
    expect(await driveDestructionToCompletion(stack, stack.db, tenantOne)).toBe("destroyed");

    const folderCounts = async (tenantId: TenantId) => [
      (await selectMany(stack.db, folderTable, { tenantId })).length,
      (await selectMany(stack.db, folderAssignmentTable, { tenantId })).length,
    ];
    expect(await ledgerRowCounts(tenantOne)).toEqual([0, 0, 0]);
    expect(await folderCounts(tenantOne)).toEqual([0, 0]);

    await rebuildAll();
    expect(await ledgerRowCounts(tenantOne)).toEqual([0, 0, 0]);
    expect(await folderCounts(tenantOne)).toEqual([0, 0]);
    expect(await ledgerRowCounts(tenantTwo)).toEqual([2, 1, 1]);
    expect(await folderCounts(tenantTwo)).toEqual([1, 1]);
  });
});
