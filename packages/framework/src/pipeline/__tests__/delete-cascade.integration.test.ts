// onDelete relations inside the delete lifecycle: every delete applies the relations' strategies,
// recurses through grandchildren and runs the children's hooks. Cascade and setNull bypass the
// executor with raw queries, so a locked child has to block the parent's delete there.
import { beforeEach, describe, expect, test } from "bun:test";
import * as z from "zod";
import { WritePurposes } from "../../db/event-store-executor.ts";
import {
  createBooleanField,
  createEntity,
  createEntityExecutor,
  createSystemUser,
  createTextField,
  defineFeature,
  type SessionUser,
} from "../../engine/index.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import { pipelineStage, plainText } from "./pipeline-stage.ts";

const { admin } = TestUsers;
const reference = createTextField({ personal: false, reason: "test_fixture" });
const node = (name: string, softDelete = false) =>
  createEntity({
    name,
    table: `cascade_${name.replace("-", "_")}s`,
    softDelete,
    fields: {
      name: plainText,
      parentId: reference,
      noteId: reference,
      isLocked: createBooleanField({ default: false }),
    },
    lockedWhen: { field: "isLocked", eq: true },
  });

const entities = {
  project: node("project"),
  task: node("task"),
  subtask: node("subtask"),
  receipt: node("receipt"),
  chore: node("chore", true),
  invoice: node("invoice"),
  note: node("note"),
  // Links between a project and a note.
  pin: node("pin"),
  "note-seal": node("note-seal"),
};
type EntityName = keyof typeof entities;
const entityNames = Object.keys(entities) as EntityName[];

const relations: [parent: EntityName, child: EntityName, "cascade" | "restrict" | "setNull"][] = [
  ["project", "task", "cascade"],
  ["project", "chore", "cascade"],
  ["project", "invoice", "restrict"],
  ["project", "note", "setNull"],
  ["task", "subtask", "cascade"],
  ["task", "receipt", "restrict"],
];
const links: [through: EntityName, "cascade" | "restrict"][] = [
  ["pin", "cascade"],
  ["note-seal", "restrict"],
];

type HookCall = { hook: string; id: unknown; cascadedFrom: unknown };
const taskHooks: HookCall[] = [];
const guardedIds: unknown[] = [];
let guardRefuses = false;
beforeEach(() => {
  taskHooks.length = 0;
  guardedIds.length = 0;
  guardRefuses = false;
});

const access = { access: { roles: ["Admin"] } };
const cascadeFeature = defineFeature("cascade", (r) => {
  for (const entity of Object.values(entities)) r.crud(entity, { write: access, read: access });
  for (const [entity, target, onDelete] of relations) {
    const name = `${target}s`;
    r.relation({ entity, name, type: "hasMany", target, foreignKey: "parentId", onDelete });
  }
  for (const [table, onDelete] of links) {
    r.relation({
      entity: "project",
      name: `${table}s`,
      type: "manyToMany",
      target: "note",
      through: { table, sourceKey: "parentId", targetKey: "noteId" },
      onDelete,
    });
  }
  r.writeHandler({
    name: "remove-task",
    schema: z.object({ id: z.string(), version: z.number() }),
    ...access,
    agent: { risk: "high" },
    handler: ({ payload }, ctx) => ctx.dispatch.write("cascade:write:task:delete", payload),
  });
  r.extendsRegistrar("deleteGuard", {
    hooks: {
      preDelete: async ({ id }: { id: unknown }) => {
        guardedIds.push(id);
        if (guardRefuses) throw new Error("the entry has to stay");
      },
    },
  });
  r.applyExtension({ name: "deleteGuard", entity: "task" });
  const target = { allOf: "task" };
  r.hook({
    type: "preDelete",
    target,
    handler: async ({ id, cascadedFrom }) => {
      taskHooks.push({ hook: "preDelete", id, cascadedFrom });
    },
  });
  for (const phase of ["inTransaction", "afterCommit"] as const) {
    r.hook({
      type: "postDelete",
      target,
      phase,
      handler: async ({ id, cascadedFrom }) => {
        taskHooks.push({ hook: phase, id, cascadedFrom });
      },
    });
  }
});

const stage = pipelineStage({ features: [cascadeFeature] });
const { stack } = stage;

type Planted = [
  entity: EntityName,
  name: string,
  parent?: string,
  extra?: { isLocked?: true; note?: string },
];
const locked = { isLocked: true } as const;

/** Creates the rows in order (a parent is named before its children); answers with id by name. */
async function plant(...rows: readonly Planted[]): Promise<Record<string, string>> {
  const ids: Record<string, string> = {};
  for (const [entity, name, parent = "", { isLocked = false, note = "" } = {}] of rows) {
    const values = { name, parentId: ids[parent], noteId: ids[note], isLocked };
    const created = await stack.http.writeOk<{ id: string }>(
      `cascade:write:${entity}:create`,
      values,
      admin,
    );
    ids[name] = created.id;
  }
  return ids;
}

type Row = { id: string; name: string; parentId: string | null; noteId: string | null };
async function allRows() {
  const rows: (Row & { entity: EntityName })[] = [];
  for (const entity of entityNames) {
    for (const row of await stage.rows<Row>(createEntityExecutor(entities[entity]).table)) {
      rows.push({ ...row, entity });
    }
  }
  return rows;
}
/** What is stored, as "note n of p"; "note n" once it is detached. */
async function stored(ids: Record<string, string>): Promise<readonly string[]> {
  const nameOf = Object.fromEntries(Object.entries(ids).map(([name, id]) => [id, name]));
  return (await allRows())
    .map(({ entity, name, parentId }) =>
      parentId === null ? `${entity} ${name}` : `${entity} ${name} of ${nameOf[parentId]}`,
    )
    .toSorted();
}

const remove = (entity: EntityName, id?: string) =>
  stack.http.write(`cascade:write:${entity}:delete`, { id, version: 1 }, admin);

const project: Planted = ["project", "p"];
const task: Planted = ["task", "t", "p"];

test.each<[string, Planted[], string[]]>([
  ["without related records just goes", [], []],
  [
    "takes its children and grandchildren along",
    [task, ["task", "t2", "p"], ["subtask", "s", "t"], ["subtask", "s2", "t"]],
    [],
  ],
  [
    "detaches setNull children and leaves other parents' alone",
    [
      ["project", "q"],
      ["note", "a", "p"],
      ["note", "b", "p"],
      ["note", "c", "q"],
    ],
    ["note a", "note b", "note c of q", "project q"],
  ],
  [
    "drops manyToMany links but keeps their targets",
    [
      ["note", "a"],
      ["note", "b"],
      ["pin", "pa", "p", { note: "a" }],
      ["pin", "pb", "p", { note: "b" }],
    ],
    ["note a", "note b"],
  ],
])("a deleted parent %s", async (_effect, related, left) => {
  const ids = await plant(project, ...related);
  expect(await allRows()).toHaveLength(1 + related.length);
  expect((await remove("project", ids["p"])).status).toBe(200);
  expect(await stored(ids)).toEqual(left);
});

const lockedRefusal = (entityId?: string) => ({
  code: "record_locked",
  details: { entityName: "project", entityId },
});

/** Deletes the project, which has to fail with 409 and change nothing; answers with the error. */
async function refusedDelete(related: readonly Planted[]) {
  const { p, ...relatedIds } = await plant(project, ...related);
  const before = await allRows();
  expect(before).toHaveLength(1 + related.length);
  const response = await remove("project", p);
  expect(response.status).toBe(409);
  expect(await allRows()).toEqual(before);
  return { p, relatedIds: Object.values(relatedIds), error: (await response.json()).error };
}

test.each<[string, Planted[], EntityName]>([
  ["child", [["invoice", "i", "p"]], "invoice"],
  [
    "link",
    [
      ["note", "n"],
      ["note-seal", "l", "p", { note: "n" }],
    ],
    "note-seal",
  ],
  ["grandchild", [task, ["receipt", "r", "t"]], "receipt"],
])("a restrict %s blocks the parent's delete", async (_level, related, blockingEntity) => {
  const { error } = await refusedDelete(related);
  const details = { reason: "delete_restricted", blockingEntity };
  expect(error).toMatchObject({ code: "conflict", details });
});

test.each<[string, Planted[]]>([
  ["cascade child", [["task", "t", "p", locked]]],
  ["setNull child", [["note", "n", "p", locked]]],
  ["grandchild", [task, ["subtask", "s", "t", locked]]],
  [
    "cascade link",
    [
      ["note", "n"],
      ["pin", "l", "p", { ...locked, note: "n" }],
    ],
  ],
])("a locked %s blocks the parent's delete without being named", async (_level, related) => {
  const { p, relatedIds, error } = await refusedDelete(related);
  expect(error).toMatchObject(lockedRefusal(p));
  expect(relatedIds.filter((id) => JSON.stringify(error).includes(id))).toEqual([]);
});

describe("past a locked child", () => {
  type DeleteOptions = Parameters<typeof projects.executor.delete>[3];
  const projects = createEntityExecutor(entities.project);
  const asSystem = ({ tenantId }: SessionUser) => createSystemUser(tenantId);
  const deleteProject = (id = "", options: DeleteOptions = {}, as = (user: SessionUser) => user) =>
    stage.attempt(({ db }, user) => projects.executor.delete({ id }, as(user), db, options));
  const lockedTask: Planted = ["task", "t", "p", locked];

  test("only a system delete with a writePurpose gets", async () => {
    const ids = await plant(project, lockedTask);
    const refused = await deleteProject(ids["p"], {}, asSystem);
    expect((await refused.json()).error).toMatchObject(lockedRefusal(ids["p"]));
    expect(await stored(ids)).toEqual(["project p", "task t of p"]);

    const purpose = { writePurpose: WritePurposes.retention };
    expect((await deleteProject(ids["p"], purpose, asSystem)).status).toBe(200);
    expect(await stored(ids)).toEqual([]);
  });

  test.each<[string, Planted[]]>([
    ["child", [lockedTask]],
    ["grandchild", [task, ["subtask", "s", "t", locked]]],
  ])("an executor delete with unsafeSkipLockGuard gets, %s", async (_level, related) => {
    const ids = await plant(project, ...related);
    expect((await deleteProject(ids["p"], { unsafeSkipLockGuard: true })).status).toBe(200);
    expect(await stored(ids)).toEqual([]);
  });

  test("a delete gets once that child is soft-deleted", async () => {
    const { p, c = "" } = await plant(project, ["chore", "c", "p", locked]);
    const chores = createEntityExecutor(entities.chore);
    await stage.inHandler(({ db }, user) =>
      chores.executor.delete({ id: c }, user, db, { unsafeSkipLockGuard: true }),
    );
    expect((await remove("project", p)).status).toBe(200);
    expect(await stage.rows(projects.table)).toEqual([]);
  });
});

test("the hooks of a cascaded child run once each and see where the delete came from", async () => {
  const { p, t, t2 } = await plant(project, task, ["task", "t2", "p"]);
  await remove("project", p);
  const cascadedFrom = { entityName: "project", id: p };
  const callsOf = (hook: string) => taskHooks.filter((call) => call.hook === hook);
  for (const hook of ["preDelete", "inTransaction", "afterCommit"]) {
    expect(callsOf(hook)).toHaveLength(2);
    expect(callsOf(hook).map(({ id }) => id)).toEqual(expect.arrayContaining([t, t2]));
  }
  for (const call of callsOf("preDelete")) expect(call.cascadedFrom).toEqual(cascadedFrom);
});

test("a delete of the child itself runs its hooks without cascadedFrom", async () => {
  const { t } = await plant(project, task);
  await remove("task", t);
  expect(taskHooks).toEqual([
    { hook: "preDelete", id: t, cascadedFrom: undefined },
    { hook: "inTransaction", id: t, cascadedFrom: undefined },
    { hook: "afterCommit", id: t, cascadedFrom: undefined },
  ]);
});

test("a handler that hands on the result of a delete runs its hooks and cascade once", async () => {
  const { t: id } = await plant(["task", "t"], ["subtask", "s", "t"]);
  await stack.http.writeOk("cascade:write:remove-task", { id, version: 1 }, admin);
  expect(taskHooks.map(({ hook }) => hook)).toEqual(["preDelete", "inTransaction", "afterCommit"]);
  expect(await allRows()).toEqual([]);
});

describe("a preDelete hook of an extension", () => {
  test.each<[string, "task" | "project", string]>([
    ["the row itself", "task", "t"],
    ["its parent", "project", "p"],
  ])("keeps the row when it throws on the delete of %s", async (_via, entity, name) => {
    const ids = await plant(project, task);
    guardRefuses = true;

    expect((await remove(entity, ids[name])).status).toBe(500);

    expect(await stored(ids)).toEqual(["project p", "task t of p"]);
  });

  test("runs once for a delete it lets through", async () => {
    const ids = await plant(project, task);

    expect((await remove("project", ids["p"])).status).toBe(200);

    expect(guardedIds).toEqual([ids["t"]]);
  });
});
