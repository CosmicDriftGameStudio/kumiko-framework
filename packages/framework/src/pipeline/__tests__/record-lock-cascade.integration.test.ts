// A parent delete with onDelete cascade or setNull removes or detaches its children through
// raw queries that bypass the executor, so a locked child has to block the parent delete in
// the delete lifecycle's cascade.

import { afterEach, describe, expect, test } from "bun:test";
import { setupTestStackForSuite } from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { createEventStoreExecutor, WritePurposes } from "../../db/event-store-executor.ts";
import { withEsMaintenance } from "../../db/queries/es-maintenance.ts";
import { asRawClient } from "../../db/query.ts";
import { buildEntityTable } from "../../db/table-builder.ts";
import {
  createBooleanField,
  createEntity,
  createSystemUser,
  createTextField,
  defineEntityCreateHandler,
  defineEntityDeleteHandler,
  defineEntityDetailHandler,
  defineFeature,
} from "../../engine/index.ts";
import { TestUsers } from "../../seeding/seed-users.ts";

const optional = { personal: false, reason: "test_fixture" } as const;
const required = { ...optional, required: true } as const;
const flag = createBooleanField({ default: false });

const projectEntity = createEntity({
  name: "project",
  table: "lock_cascade_projects",
  fields: { name: createTextField(required) },
});

const taskEntity = createEntity({
  name: "task",
  table: "lock_cascade_tasks",
  fields: {
    title: createTextField(required),
    projectId: createTextField(optional),
    isDone: flag,
  },
  lockedWhen: { field: "isDone", eq: true },
});

const noteEntity = createEntity({
  name: "note",
  table: "lock_cascade_notes",
  fields: {
    text: createTextField(required),
    projectId: createTextField(optional),
    isFrozen: flag,
  },
  lockedWhen: { field: "isFrozen", eq: true },
});

const choreEntity = createEntity({
  name: "chore",
  table: "lock_cascade_chores",
  softDelete: true,
  fields: {
    title: createTextField(required),
    projectId: createTextField(optional),
    isDone: flag,
  },
  lockedWhen: { field: "isDone", eq: true },
});

const subtaskEntity = createEntity({
  name: "subtask",
  table: "lock_cascade_subtasks",
  fields: {
    title: createTextField(required),
    taskId: createTextField(optional),
    isDone: flag,
  },
  lockedWhen: { field: "isDone", eq: true },
});

const pinEntity = createEntity({
  name: "pin",
  table: "lock_cascade_pins",
  fields: {
    projectId: createTextField(optional),
    noteId: createTextField(optional),
    isPinned: flag,
  },
  lockedWhen: { field: "isPinned", eq: true },
});

const projectTable = buildEntityTable(projectEntity);

const ROLES = { access: { roles: ["Admin"] } } as const;
// A hard delete from a custom handler is irreversible and needs agent risk "high".
const IRREVERSIBLE = { ...ROLES, agent: { risk: "high" } } as const;
const idPayload = z.object({ id: z.uuid() });
const skipLock = { unsafeSkipLockGuard: true };

const cascadeFeature = defineFeature("lockcascade", (r) => {
  r.entity(projectEntity);
  r.entity(taskEntity);
  r.entity(noteEntity);
  r.entity(choreEntity);
  r.entity(subtaskEntity);
  r.entity(pinEntity);
  r.relation({
    entity: "task",
    name: "subtasks",
    type: "hasMany",
    target: "subtask",
    foreignKey: "taskId",
    onDelete: "cascade",
  });
  r.relation({
    entity: "project",
    name: "pins",
    type: "manyToMany",
    target: "note",
    through: { table: "pin", sourceKey: "projectId", targetKey: "noteId" },
    onDelete: "cascade",
  });
  r.relation({
    entity: "project",
    name: "tasks",
    type: "hasMany",
    target: "task",
    foreignKey: "projectId",
    onDelete: "cascade",
  });
  r.relation({
    entity: "project",
    name: "notes",
    type: "hasMany",
    target: "note",
    foreignKey: "projectId",
    onDelete: "setNull",
  });
  r.relation({
    entity: "project",
    name: "chores",
    type: "hasMany",
    target: "chore",
    foreignKey: "projectId",
    onDelete: "cascade",
  });

  const projectExecutor = createEventStoreExecutor(projectTable, projectEntity, {
    entityName: "project",
  });
  r.writeHandler({
    name: "project:system-delete",
    schema: z.object({ id: z.uuid(), purpose: z.enum(["none", "retention"]) }),
    handler: async (event, ctx) => {
      const retention = event.payload.purpose === "retention";
      return projectExecutor.delete(
        { id: event.payload.id },
        createSystemUser(event.user.tenantId),
        ctx.db,
        retention ? { writePurpose: WritePurposes.retention } : {},
      );
    },
    ...IRREVERSIBLE,
  });
  r.writeHandler({
    name: "project:unlocking-delete",
    schema: idPayload,
    handler: async (event, ctx) =>
      projectExecutor.delete({ id: event.payload.id }, event.user, ctx.db, skipLock),
    ...IRREVERSIBLE,
  });

  const choreExecutor = createEventStoreExecutor(buildEntityTable(choreEntity), choreEntity, {
    entityName: "chore",
  });
  r.writeHandler({
    name: "chore:unlocking-delete",
    schema: idPayload,
    handler: async (event, ctx) =>
      choreExecutor.delete({ id: event.payload.id }, event.user, ctx.db, skipLock),
    ...ROLES,
  });

  for (const [name, entity] of [
    ["project", projectEntity],
    ["task", taskEntity],
    ["note", noteEntity],
    ["chore", choreEntity],
    ["subtask", subtaskEntity],
    ["pin", pinEntity],
  ] as const) {
    r.writeHandler(defineEntityCreateHandler(name, entity, ROLES));
    r.writeHandler(defineEntityDeleteHandler(name, entity, ROLES));
    r.queryHandler(defineEntityDetailHandler(name, entity, ROLES));
  }
});

const admin = TestUsers.admin;

const stack = setupTestStackForSuite(() => ({ features: [cascadeFeature], systemHooks: [] }));

afterEach(async () => {
  await withEsMaintenance(stack.db, (tx) =>
    asRawClient(tx).unsafe(
      `TRUNCATE kumiko_events, lock_cascade_projects, lock_cascade_tasks, lock_cascade_notes, lock_cascade_chores, lock_cascade_subtasks, lock_cascade_pins, kumiko_event_consumers RESTART IDENTITY CASCADE`,
    ),
  );
  await stack.eventDispatcher?.ensureRegistered();
});

const write = (command: string, payload: object) =>
  stack.http.writeOk(`lockcascade:write:${command}`, payload, admin);

async function create(entity: string, row: object): Promise<string> {
  const command = `lockcascade:write:${entity}:create`;
  return (await stack.http.writeOk<{ id: string }>(command, row, admin)).id;
}

const createProject = () => create("project", { name: "p" });
const createTask = (projectId: string, isDone: boolean) =>
  create("task", { title: "t", projectId, isDone });
const createSubtask = (taskId: string, isDone: boolean) =>
  create("subtask", { title: "s", taskId, isDone });
const createNote = (projectId: string, isFrozen: boolean) =>
  create("note", { text: "n", projectId, isFrozen });

const detail = <T = unknown>(entity: string, id: string) =>
  stack.http.queryOk<T>(`lockcascade:query:${entity}:detail`, { id }, admin);

const deleteProject = (id: string) => write("project:delete", { id, version: 1 });

async function countRows(table: string, id: string): Promise<number> {
  const rows = await asRawClient(stack.db).unsafe(`SELECT id FROM ${table} WHERE id = $1`, [id]);
  return rows.length;
}

async function expectParentLocked(
  projectId: string,
  ...hiddenIds: readonly string[]
): Promise<void> {
  const command = "lockcascade:write:project:delete";
  const err = await stack.http.writeErr(command, { id: projectId, version: 1 }, admin);
  expect(err.httpStatus).toBe(409);
  expect(err.code).toBe("record_locked");
  expect(err.details).toMatchObject({ entityName: "project", entityId: projectId });
  for (const id of hiddenIds) {
    expect(JSON.stringify(err)).not.toContain(id);
  }
}

describe("lockedWhen children block a parent delete", () => {
  test.each<[string, string, (projectId: string) => Promise<string>]>([
    ["cascade", "task", (projectId) => createTask(projectId, true)],
    ["setNull", "note", (projectId) => createNote(projectId, true)],
  ])("a locked onDelete %s child blocks the parent delete and stays", async (_, entity, child) => {
    const projectId = await createProject();
    const childId = await child(projectId);

    await expectParentLocked(projectId, childId);

    await detail("project", projectId);
    expect((await detail<{ projectId: string }>(entity, childId)).projectId).toBe(projectId);
  });

  test("an unlocked cascade child is deleted with the parent", async () => {
    const projectId = await createProject();
    const taskId = await createTask(projectId, false);

    await deleteProject(projectId);

    expect(await countRows("lock_cascade_tasks", taskId)).toBe(0);
  });

  test("an unlocked setNull child is detached from the deleted parent", async () => {
    const projectId = await createProject();
    const noteId = await createNote(projectId, false);

    await deleteProject(projectId);

    const rows = await asRawClient(stack.db).unsafe<{ project_id: string | null }>(
      "SELECT project_id FROM lock_cascade_notes WHERE id = $1",
      [noteId],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]?.project_id).toBeNull();
  });

  test("a framework system delete with a writePurpose passes a locked cascade child", async () => {
    const projectId = await createProject();
    const taskId = await createTask(projectId, true);

    await write("project:system-delete", { id: projectId, purpose: "retention" });

    expect(await countRows("lock_cascade_tasks", taskId)).toBe(0);
    expect(await countRows("lock_cascade_projects", projectId)).toBe(0);
  });

  test("a framework system delete without a writePurpose stays blocked by a locked child", async () => {
    const projectId = await createProject();
    const taskId = await createTask(projectId, true);

    const command = "lockcascade:write:project:system-delete";
    const err = await stack.http.writeErr(command, { id: projectId, purpose: "none" }, admin);

    expect(err.code).toBe("record_locked");
    expect(await countRows("lock_cascade_tasks", taskId)).toBe(1);
  });

  test("an executor delete with unsafeSkipLockGuard passes a locked cascade child", async () => {
    const projectId = await createProject();
    const taskId = await createTask(projectId, true);

    await write("project:unlocking-delete", { id: projectId });

    expect(await countRows("lock_cascade_tasks", taskId)).toBe(0);
  });

  test("a locked grandchild blocks the root delete and nothing changes", async () => {
    const projectId = await createProject();
    const taskId = await createTask(projectId, false);
    const subtaskId = await createSubtask(taskId, true);

    await expectParentLocked(projectId, taskId, subtaskId);

    expect(await countRows("lock_cascade_projects", projectId)).toBe(1);
    expect(await countRows("lock_cascade_tasks", taskId)).toBe(1);
    expect(await countRows("lock_cascade_subtasks", subtaskId)).toBe(1);
  });

  test("an executor delete with unsafeSkipLockGuard passes a locked grandchild", async () => {
    const projectId = await createProject();
    const taskId = await createTask(projectId, false);
    const subtaskId = await createSubtask(taskId, true);

    await write("project:unlocking-delete", { id: projectId });

    expect(await countRows("lock_cascade_subtasks", subtaskId)).toBe(0);
    expect(await countRows("lock_cascade_tasks", taskId)).toBe(0);
  });

  test("a locked link row of a manyToMany cascade blocks the parent delete", async () => {
    const projectId = await createProject();
    const noteId = await createNote(projectId, false);
    const pinId = await create("pin", { projectId, noteId, isPinned: true });

    await expectParentLocked(projectId, pinId);

    expect(await countRows("lock_cascade_pins", pinId)).toBe(1);
  });

  test("a soft-deleted locked child does not block the parent delete", async () => {
    const projectId = await createProject();
    const choreId = await create("chore", { title: "c", projectId, isDone: true });
    await write("chore:unlocking-delete", { id: choreId });

    await deleteProject(projectId);

    expect(await countRows("lock_cascade_projects", projectId)).toBe(0);
  });
});
