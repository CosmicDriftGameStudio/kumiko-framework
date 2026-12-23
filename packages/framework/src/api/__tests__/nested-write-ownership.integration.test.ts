// Nested-write parent-row ownership check. A custom (non-executor)
// `:create` handler can hand back an EXISTING row instead of inserting a
// fresh one (find-or-create, or a bug) — the framework must refuse to attach
// nested children to a parent row the caller does not own, both across
// tenants (role-only entity, no ownership field) and within a tenant (an
// ownership-bound field pointing at a different owner). Modelled on
// nested-write.integration.test.ts's project/task fixture. Real HTTP via
// setupTestStack + stack.http.write — never createTestDispatcher.

import { beforeEach, describe, expect, test } from "bun:test";
import { resetTestTables, setupTestStackForSuite } from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { createEventStoreExecutor } from "../../db/event-store-executor.ts";
import { executeRawQuery } from "../../db/queries/raw-sql.ts";
import { selectMany } from "../../db/query.ts";
import { buildEntityTable } from "../../db/table-builder.ts";
import {
  createEntity,
  createTextField,
  defineFeature,
  from,
  SYSTEM_TENANT_ID,
} from "../../engine/index.ts";
import { eventsTable } from "../../event-store/index.ts";
import { createTestUser, testTenantId } from "../../seeding/seed-users.ts";

const requiredText = () =>
  createTextField({ personal: false, reason: "test_fixture", required: true });

// project2/task2: same-tenant ownership scenario (b/c). ownerId is an
// ownership-bound field — checkWriteFieldOwnership evaluates it.
const project2Entity = createEntity({
  name: "project2",
  table: "nested_own_projects2",
  fields: {
    name: requiredText(),
    ownerId: createTextField({
      personal: false,
      reason: "test_fixture",
      required: true,
      access: { write: { User: from("user:id", "ownerId") } },
    }),
  },
});
const project2Table = buildEntityTable(project2Entity);

// project3/task3: cross-tenant scenario (a). Role-only entity, no ownership
// field — checkWriteFieldOwnership is a no-op here; only the tenant check
// can catch it.
const project3Entity = createEntity({
  name: "project3",
  table: "nested_own_projects3",
  fields: { name: requiredText() },
});
const project3Table = buildEntityTable(project3Entity);

const taskEntity = (name: string, table: string) =>
  createEntity({ name, table, fields: { projectId: requiredText(), title: requiredText() } });
const task2Entity = taskEntity("task2", "nested_own_tasks2");
const task2Table = buildEntityTable(task2Entity);
const task3Entity = taskEntity("task3", "nested_own_tasks3");
const task3Table = buildEntityTable(task3Entity);

const access = { roles: ["Admin", "User"] };

const tasksRelation = (entity: string, target: string) => ({
  entity,
  name: "tasks",
  type: "hasMany" as const,
  target,
  foreignKey: "projectId",
  nestedWrite: true,
});

const nestedOwnershipFeature = defineFeature("nested-own", (r) => {
  r.entity(project2Entity);
  r.entity(task2Entity);
  r.relation(tasksRelation("project2", "task2"));

  r.entity(project3Entity);
  r.entity(task3Entity);
  r.relation(tasksRelation("project3", "task3"));

  // Custom (non-executor-entry) find-or-create: same-tenant only (tenant-
  // scoped fetchOne), simulating a handler that doesn't strictly insert a
  // fresh row every time — only the "found" branch skips the executor.
  // No escapeHatch needed — the lookup stays within the caller's own tenant.
  r.writeHandler({
    name: "project2:create",
    schema: z.object({
      name: z.string().min(1),
      ownerId: z.string().uuid().optional(),
      returnPartialRow: z.boolean().optional(),
    }),
    handler: async (event, ctx) => {
      const existing = await ctx.db.fetchOne(project2Table, { name: event.payload.name });
      if (existing) {
        // A projection without the ownership-bound field.
        return {
          isSuccess: true as const,
          data: event.payload.returnPartialRow
            ? { id: existing["id"], name: existing["name"] }
            : existing,
        };
      }
      const crud = createEventStoreExecutor(project2Table, project2Entity, {
        entityName: "project2",
      });
      return crud.create(
        { name: event.payload.name, ownerId: event.payload.ownerId ?? event.user.id },
        event.user,
        ctx.db,
      );
    },
    access,
  });

  // Custom find-or-create for the cross-tenant scenario: an unfiltered raw
  // lookup by name (declared escapeHatch) simulates a handler bug that finds
  // a same-named row belonging to a DIFFERENT tenant and hands it back
  // instead of inserting a fresh, tenant-scoped row.
  r.writeHandler({
    name: "project3:create",
    schema: z.object({ name: z.string().min(1), omitTenantId: z.boolean().optional() }),
    handler: async (event, ctx) => {
      const runner = ctx.db.unsafeRawAllTenants();
      const rows = await executeRawQuery<{
        id: string;
        name: string;
        tenant_id: string;
      }>(
        runner,
        `SELECT id, name, tenant_id FROM "${project3Table.tableName}" WHERE name = $1 LIMIT 1`,
        [event.payload.name],
      );
      const existing = rows[0];
      if (existing) {
        return {
          isSuccess: true as const,
          // A row without a tenantId key cannot be checked from the payload alone.
          data: event.payload.omitTenantId
            ? { id: existing.id, name: existing.name }
            : { id: existing.id, name: existing.name, tenantId: existing.tenant_id },
        };
      }
      const crud = createEventStoreExecutor(project3Table, project3Entity, {
        entityName: "project3",
      });
      return crud.create({ name: event.payload.name }, event.user, ctx.db);
    },
    access,
    escapeHatch: {
      reason: "fw#2861 test fixture — simulate cross-tenant find-or-create bug",
      grants: ["unsafeRaw"],
    },
  });

  for (const [entity, table] of [
    [task2Entity, task2Table],
    [task3Entity, task3Table],
  ] as const) {
    r.writeHandler({
      name: `${entity.name}:create`,
      schema: z.object({ projectId: z.string().uuid(), title: z.string().min(1) }),
      handler: async (event, ctx) => {
        const crud = createEventStoreExecutor(table, entity, { entityName: entity.name });
        return crud.create(event.payload, event.user, ctx.db);
      },
      access,
    });
  }
});

const TENANT_A = testTenantId(9101);
const TENANT_B = testTenantId(9102);
const userIn = (id: number, tenantId: typeof TENANT_A) =>
  createTestUser({ id, tenantId, roles: ["User"] });
const ownerUser = userIn(9111, TENANT_A);
const attackerUser = userIn(9112, TENANT_A);
const tenantAOtherUser = userIn(9114, TENANT_A);
const tenantBUser = userIn(9113, TENANT_B);
const systemUser = userIn(9115, SYSTEM_TENANT_ID);

const stack = setupTestStackForSuite(() => {
  // Off on purpose: the fixture simulates a handler bug that returns a foreign tenant's parent row; with
  // policies the database hides that row first, so the application-level ownership check would never run.
  return { features: [nestedOwnershipFeature], rowLevelSecurity: "off" };
});

beforeEach(async () => {
  await resetTestTables(stack.db, [
    task2Table,
    task3Table,
    project2Table,
    project3Table,
    eventsTable,
  ]);
});

type Project = "project2" | "project3";
type Caller = typeof ownerUser;

const createProject = (project: Project, payload: object, user: Caller) =>
  stack.http.write(`nested-own:write:${project}:create`, payload, user);

const createWithTask = (project: Project, payload: object, user: Caller) =>
  createProject(project, { ...payload, tasks: [{ title: "t1" }] }, user);

async function seedProject(project: Project, name: string, user: Caller) {
  expect((await createProject(project, { name }, user)).status).toBe(200);
}

async function expectDenied(res: Response, taskTable: typeof task2Table) {
  expect(res.status).toBe(403);
  const body = await res.json();
  expect(body).toMatchObject({ isSuccess: false, error: { code: "access_denied" } });
  expect(await selectMany(stack.db, taskTable)).toHaveLength(0);
}

describe("nested-write parent-row ownership check", () => {
  test("(a) cross-tenant: role-only parent row of tenant B -> access_denied, no task", async () => {
    await seedProject("project3", "cross-tenant", tenantBUser);

    const res = await createWithTask("project3", { name: "cross-tenant" }, tenantAOtherUser);

    await expectDenied(res, task3Table);
  });

  test.each([
    ["(a2) cross-tenant", "cross-tenant-bare", tenantBUser],
    ["(a3) SYSTEM-tenant", "system-bare", systemUser],
  ])("%s parent row WITHOUT tenantId key -> access_denied", async (_case, name, seeder) => {
    await seedProject("project3", name, seeder);

    const payload = { name, omitTenantId: true };
    const res = await createWithTask("project3", payload, tenantAOtherUser);

    await expectDenied(res, task3Table);
  });

  test("(b) same tenant, row owned by another user -> access_denied, no task", async () => {
    await seedProject("project2", "owned-by-other", ownerUser);

    const res = await createWithTask("project2", { name: "owned-by-other" }, attackerUser);

    await expectDenied(res, task2Table);
  });

  test("(c) caller owns the existing same-tenant row -> children attach (regression)", async () => {
    await seedProject("project2", "owned-by-self", ownerUser);

    const res = await createWithTask("project2", { name: "owned-by-self" }, ownerUser);

    expect(res.status).toBe(200);
    expect((await res.json()).isSuccess).toBe(true);
    expect(await selectMany(stack.db, task2Table)).toHaveLength(1);
  });

  test("(d) partial parent row without ownership field is checked against stored row", async () => {
    await seedProject("project2", "partial-row", ownerUser);
    const payload = { name: "partial-row", returnPartialRow: true };

    await expectDenied(await createWithTask("project2", payload, attackerUser), task2Table);

    const allowed = await createWithTask("project2", payload, ownerUser);
    expect(allowed.status).toBe(200);
    expect(await selectMany(stack.db, task2Table)).toHaveLength(1);
  });
});
