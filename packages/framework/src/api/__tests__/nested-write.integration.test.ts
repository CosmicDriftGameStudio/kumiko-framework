// `nestedWrite: true` on a relation expands `{ tasks: [...] }` in a project:create payload into one
// child write per entry, all in the transaction of the parent.

import { describe, expect, test } from "bun:test";
import {
  emptyStackBeforeEachTest,
  setupTestStackForSuite,
} from "@cosmicdrift/kumiko-testing/helpers";
import type { TestStack } from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import { createEventStoreExecutor } from "../../db/event-store-executor.ts";
import { executeRawQuery } from "../../db/queries/raw-sql.ts";
import { selectMany } from "../../db/query.ts";
import { buildEntityTable } from "../../db/table-builder.ts";
import { defineEntityCreateHandler } from "../../engine/entity-handlers.ts";
import {
  createEntity,
  createTextField,
  defineFeature,
  type EntityDefinition,
  from,
  type SessionUser,
  SYSTEM_TENANT_ID,
  type WriteHandlerDef,
} from "../../engine/index.ts";
import { createTestUser, TestUsers, testTenantId } from "../../seeding/seed-users.ts";
import { refusalOf } from "./api-stage.ts";

const access = { roles: ["Admin", "User"] };
const requiredText = () =>
  createTextField({ personal: false, reason: "test_fixture", required: true });

const projectEntity = createEntity({
  name: "project",
  table: "nested_projects",
  fields: { name: requiredText() },
});
// Without an owner field only the tenant check can catch a foreign row.
const sharedProjectEntity = createEntity({
  name: "shared-project",
  table: "nested_shared_projects",
  fields: { name: requiredText() },
});
const ownedProjectEntity = createEntity({
  name: "owned-project",
  table: "nested_owned_projects",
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
const taskEntity = createEntity({
  name: "task",
  table: "nested_tasks",
  fields: {
    projectId: requiredText(),
    title: requiredText(),
    auditNote: createTextField({
      personal: false,
      reason: "test_fixture",
      access: { read: { Auditor: "all" } },
    }),
  },
});
const projectTable = buildEntityTable(projectEntity);
const sharedProjectTable = buildEntityTable(sharedProjectEntity);
const ownedProjectTable = buildEntityTable(ownedProjectEntity);
const taskTable = buildEntityTable(taskEntity);

type FoundRow = { readonly id?: unknown; readonly [column: string]: unknown };

/**
 * A handler that hands back an existing row instead of always inserting one. With `bare` it leaves
 * out the tenant and the owner, so the payload alone cannot be checked.
 */
function findOrCreateHandler(
  entity: EntityDefinition & { readonly name: string },
  find: (
    ctx: Parameters<WriteHandlerDef["handler"]>[1],
    name: string,
  ) => Promise<FoundRow | null | undefined>,
  valuesOf: (user: SessionUser) => object = () => ({}),
): WriteHandlerDef {
  const schema = z.object({ name: z.string().min(1), bare: z.boolean().optional() });
  const executor = createEventStoreExecutor(buildEntityTable(entity), entity, {
    entityName: entity.name,
  });
  return {
    name: `${entity.name}:create`,
    schema,
    access,
    handler: async ({ payload, user }, ctx) => {
      const { name, bare } = schema.parse(payload);
      const found = await find(ctx, name);
      if (found) return { isSuccess: true, data: bare ? { id: found.id, name } : found };
      return executor.create({ name, ...valuesOf(user) }, user, ctx.db);
    },
  };
}

const feature = defineFeature("nested", (r) => {
  r.entity(taskEntity);
  r.writeHandler(defineEntityCreateHandler("task", taskEntity, { access }));
  for (const entity of [projectEntity, sharedProjectEntity, ownedProjectEntity]) {
    r.entity(entity);
    r.relation({
      entity: entity.name,
      name: "tasks",
      type: "hasMany",
      target: "task",
      foreignKey: "projectId",
      nestedWrite: true,
    });
  }
  r.writeHandler(defineEntityCreateHandler("project", projectEntity, { access }));
  r.writeHandler(
    findOrCreateHandler(
      ownedProjectEntity,
      (ctx, name) => ctx.db.fetchOne(ownedProjectTable, { name }),
      ({ id }) => ({ ownerId: id }),
    ),
  );
  r.writeHandler({
    ...findOrCreateHandler(sharedProjectEntity, async (ctx, name) => {
      const [found] = await executeRawQuery<{ id: string; tenant_id: string }>(
        ctx.db.unsafeRawAllTenants(),
        `SELECT id, tenant_id FROM "${sharedProjectTable.tableName}" WHERE name = $1 LIMIT 1`,
        [name],
      );
      return found && { id: found.id, name, tenantId: found.tenant_id };
    }),
    escapeHatch: {
      reason: "fw#2861 test fixture — simulate cross-tenant find-or-create bug",
      grants: ["unsafeRaw"],
    },
  });
});

const taskNames = async (stack: TestStack) =>
  (await selectMany<{ title: string }>(stack.db, taskTable)).map(({ title }) => title).sort();

describe("a project written together with its tasks", () => {
  const stack = setupTestStackForSuite(() => ({ features: [feature] }));
  emptyStackBeforeEachTest(stack);

  const createProject = (tasks: unknown) =>
    stack.http.write("nested:write:project:create", { name: "P", tasks }, TestUsers.admin);

  const expectNothingStored = async () => {
    expect(await selectMany(stack.db, projectTable)).toEqual([]);
    expect(await taskNames(stack)).toEqual([]);
  };

  test("stores both and answers with the tasks inside the project", async () => {
    const answer = await createProject([{ title: "t1" }, { title: "t2" }]);
    expect(answer.status).toBe(200);
    const body = await answer.json();
    const projects = await selectMany<{ id: string }>(stack.db, projectTable);
    expect(projects).toHaveLength(1);
    const projectId = projects[0]?.id;
    expect(body).toMatchObject({
      isSuccess: true,
      data: {
        data: {
          id: projectId,
          name: "P",
          tasks: [
            { projectId, title: "t1" },
            { projectId, title: "t2" },
          ],
        },
      },
    });
    expect(await selectMany(stack.db, taskTable, { projectId })).toHaveLength(2);
  });

  test("a task field the writer may not read is saved but not returned", async () => {
    const answer = await createProject([{ title: "t1", auditNote: "audit only" }]);
    expect(answer.status).toBe(200);
    const body = await answer.json();
    expect(body.data.data.tasks).toEqual([expect.objectContaining({ title: "t1" })]);
    expect(JSON.stringify(body)).not.toContain("audit only");
    const tasks = await selectMany(stack.db, taskTable);
    expect(tasks.map((task) => task["auditNote"])).toEqual(["audit only"]);
  });

  test.each([
    // The path lets a form mark the field of the right line.
    ["an invalid task", [{ title: "ok" }, { title: "" }], { path: "tasks.1.title" }],
    // Zod would drop it silently, and the client would never learn that its data is gone.
    ["tasks that are no list", "not-an-array", { path: "tasks", code: "invalid_type" }],
    // The key comes from the new project; naming another project must not hang the task there.
    [
      "a task naming its project",
      [{ title: "x", projectId: "00000000-0000-0000-0000-000000000001" }],
      { path: "tasks.0.projectId" },
    ],
  ])("%s refuses the project and all of its tasks", async (_case, tasks, field) => {
    const answer = await createProject(tasks);
    expect(await refusalOf(answer.clone())).toBe("400 validation_error errors.validation.failed");
    expect(await answer.json()).toMatchObject({
      isSuccess: false,
      error: { details: { fields: [field] } },
    });
    await expectNothingStored();
  });
});

// A custom create handler can hand back an existing row, by design or by mistake. The framework
// must not attach tasks to a project the caller does not own.
describe("tasks for a project the create handler found instead of inserting", () => {
  // Off on purpose: the fixture simulates a handler bug that returns a foreign tenant's parent row;
  // with policies the database hides that row first, so the ownership check would never run.
  const stack = setupTestStackForSuite(() => ({ features: [feature], rowLevelSecurity: "off" }));
  emptyStackBeforeEachTest(stack);

  const userIn = (id: number, tenantId: SessionUser["tenantId"]) =>
    createTestUser({ id, tenantId, roles: ["User"] });
  const owner = userIn(9111, testTenantId(9101));
  const colleague = userIn(9112, testTenantId(9101));
  const stranger = userIn(9113, testTenantId(9102));
  const systemUser = userIn(9115, SYSTEM_TENANT_ID);

  const createProject = async (project: string, payload: object, by: SessionUser) =>
    refusalOf(await stack.http.write(`nested:write:${project}:create`, payload, by));

  const FOREIGN = "403 access_denied errors.access.denied (field_access_denied)";
  const NOT_THE_OWNER = "403 access_denied errors.access.fieldDenied (field_access_denied)";

  test.each([
    ["shared-project", "of another tenant", stranger, {}, FOREIGN],
    ["shared-project", "of another tenant, tenant left out", stranger, { bare: true }, FOREIGN],
    [
      "shared-project",
      "of the system tenant, tenant left out",
      systemUser,
      { bare: true },
      FOREIGN,
    ],
    ["owned-project", "of a colleague", owner, {}, NOT_THE_OWNER],
    ["owned-project", "of a colleague, owner left out", owner, { bare: true }, NOT_THE_OWNER],
  ])("%s %s: denied, no task is stored", async (project, _whose, creator, options, refusal) => {
    expect(await createProject(project, { name: "found" }, creator)).toBe("200");
    const withTask = { name: "found", ...options, tasks: [{ title: "t1" }] };
    expect(await createProject(project, withTask, colleague)).toBe(refusal);
    expect(await taskNames(stack)).toEqual([]);
  });

  test.each([{}, { bare: true }])("the caller's own project %p gets them", async (options) => {
    expect(await createProject("owned-project", { name: "found" }, owner)).toBe("200");
    const withTask = { name: "found", ...options, tasks: [{ title: "t1" }] };
    expect(await createProject("owned-project", withTask, owner)).toBe("200");
    expect(await taskNames(stack)).toEqual(["t1"]);
  });
});
