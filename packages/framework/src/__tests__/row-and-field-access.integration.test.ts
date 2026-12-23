// Who may read and write which rows and fields, over HTTP: rules on the row itself, on its
// parent row, as a where-clause, and rules on single fields.

import { beforeAll, beforeEach, describe, expect, test } from "bun:test";
import {
  emptyStackBeforeEachTest,
  outcomeOf,
  setupTestStackForSuite,
} from "@cosmicdrift/kumiko-testing/helpers";
import type { OwnershipRule } from "@cosmicdrift/kumiko-types/ownership";
import * as z from "zod";
import { entityStore, plainText, refused, requiredText } from "../db/__tests__/db-stage.ts";
import { createEntityExecutor } from "../engine/entity-handlers.ts";
import {
  createEntity,
  createNumberField,
  createReferenceField,
  createSystemUser,
  createTextField,
  defineFeature,
  from,
  fromParent,
} from "../engine/index.ts";
import type { SessionUser } from "../engine/types/index.ts";
import { createTestUser, TestUsers } from "../seeding/seed-users.ts";
import { entityOverHttp, type RowVersion } from "./framework-stage.ts";

const testFixture = { personal: false, reason: "test_fixture" } as const;
const ownTeam = from("claim:teams:teamId");
const adminOrOwnTeam = { Admin: "all", Manager: ownTeam } as const;

const contractRules = {
  ...adminOrOwnTeam,
  TeamMember: ownTeam,
  Driver: from("user:id", "assigneeId"),
} as const;
const contractEntity = createEntity({
  name: "contract",
  softDelete: true,
  fields: {
    teamId: requiredText,
    assigneeId: plainText,
    title: requiredText,
    openNote: plainText,
    adminNote: createTextField({
      ...testFixture,
      access: { read: { Admin: "all" }, write: { Admin: "all" } },
    }),
    teamNote: createTextField({
      ...testFixture,
      access: {
        read: { Admin: "all", TeamMember: ownTeam },
        write: { Admin: "all", TeamMember: ownTeam },
      },
    }),
  },
  access: { read: contractRules, write: contractRules },
});

// Only a read rule: writes have to hold to it on their own.
const noteEntity = createEntity({
  name: "note",
  softDelete: true,
  fields: { ownerId: requiredText, title: requiredText },
  access: { read: { Member: from("user:id", "ownerId") } },
});

// The boot check refuses a where-rule for writes, so Member gets it after the stack is up: the
// only way to reach the code behind the check.
const memoWriteRules: Record<string, OwnershipRule> = { Admin: "all", Member: "all" };
const memoEntity = createEntity({
  name: "memo",
  softDelete: true,
  fields: { ownerId: requiredText, title: requiredText },
  access: { read: { Admin: "all", Member: "all" }, write: memoWriteRules },
});

const siteEntity = createEntity({
  name: "site",
  softDelete: true,
  fields: { teamId: requiredText, name: requiredText },
  access: { read: adminOrOwnTeam, write: adminOrOwnTeam },
});
const roomRules = { Admin: "all", Manager: fromParent("siteId", "site") } as const;
const roomEntity = createEntity({
  name: "room",
  softDelete: true,
  fields: {
    siteId: createReferenceField({ ...testFixture, entity: "site" }),
    name: requiredText,
  },
  access: { read: roomRules, write: roomRules },
});
const fixtureRules = { Admin: "all", Manager: fromParent("roomId", "room") } as const;
const fixtureEntity = createEntity({
  name: "fixture",
  softDelete: true,
  fields: {
    roomId: createReferenceField({ ...testFixture, entity: "room" }),
    name: requiredText,
  },
  access: { read: fixtureRules, write: fixtureRules },
});

const employeeEntity = createEntity({
  name: "employee",
  fields: {
    email: requiredText,
    firstName: plainText,
    salary: createNumberField({ access: { read: ["Admin", "Accounting"], write: ["Admin"] } }),
    notes: createTextField({ ...testFixture, access: { read: ["Admin"], write: ["Admin"] } }),
  },
});

const access = {
  roles: ["Admin", "Manager", "TeamMember", "Driver", "Member", "Accounting", "Guest"],
};
const teamsFeature = defineFeature("teams", (r) => {
  r.claimKey({ name: "teamId", type: "string" });
});
const rulesFeature = defineFeature("rules", (r) => {
  const entities = [contractEntity, noteEntity, memoEntity, siteEntity, roomEntity, fixtureEntity];
  for (const entity of entities) r.crud(entity, { write: { access }, read: { access } });
});
// Handlers written by hand get the field rules from the dispatcher, not from r.crud.
const employeesFeature = defineFeature("employees", (r) => {
  r.entity(employeeEntity);
  const { executor } = createEntityExecutor(employeeEntity);
  const values = z.record(z.string(), z.unknown());
  r.writeHandler({
    name: "employee:create",
    schema: values,
    access,
    handler: async ({ payload, user }, ctx) => executor.create(payload, user, ctx.db),
  });
  r.writeHandler({
    name: "employee:update",
    schema: z.object({ id: z.uuid(), version: z.number(), changes: values }),
    access,
    handler: async ({ payload, user }, ctx) => executor.update(payload, user, ctx.db),
  });
  r.queryHandler({
    name: "employee:detail",
    schema: z.object({ id: z.uuid() }),
    access,
    handler: async ({ payload, user }, ctx) => executor.detail(payload, user, ctx.db),
  });
});

const stack = setupTestStackForSuite(() => ({
  features: [teamsFeature, rulesFeature, employeesFeature],
}));
emptyStackBeforeEachTest(stack);

const { admin } = TestUsers;
const inTeam = (id: number, role: string, team: string) =>
  createTestUser({ id, roles: [role], claims: { "teams:teamId": team } });
const managerEng = inTeam(22, "Manager", "eng");
const managerOps = inTeam(23, "Manager", "ops");
const teamEng = inTeam(33, "TeamMember", "eng");
const teamOps = inTeam(34, "TeamMember", "ops");
const teamless = createTestUser({ id: 77, roles: ["TeamMember"] });
const alice = createTestUser({ id: 44, roles: ["Driver"] });
const bob = createTestUser({ id: 45, roles: ["Driver"] });
const guest = createTestUser({ id: 66, roles: ["Guest"] });

describe("rules on the row itself", () => {
  const contracts = entityOverHttp(stack, "rules", "contract");
  const titlesFor = async (user: SessionUser) =>
    (await contracts.list(user)).rows.map((row) => row["title"]).sort();
  const engValues = {
    teamId: "eng",
    assigneeId: alice.id,
    title: "Eng",
    openNote: "for everyone",
    adminNote: "for admins",
    teamNote: "for the team",
  };
  let eng: RowVersion;
  let ops: RowVersion;
  beforeEach(async () => {
    eng = await contracts.create(engValues);
    ops = await contracts.create({
      ...engValues,
      teamId: "ops",
      assigneeId: bob.id,
      title: "Ops",
    });
  });

  test.each([
    ["an admin", admin, ["Eng", "Ops"]],
    ["a member of eng", teamEng, ["Eng"]],
    ["a member of ops", teamOps, ["Ops"]],
    ["the assigned driver", alice, ["Eng"]],
    ["a role without a rule", guest, []],
    ["a team member without the claim", teamless, []],
  ])("%s lists only the rows the rule allows", async (_who, user, titles) => {
    expect(await titlesFor(user)).toEqual(titles);
  });

  test("a row the user may not read looks like a missing one", async () => {
    expect(await contracts.detail(ops.id, teamEng)).toBeNull();
    expect(await contracts.detail(eng.id, guest)).toBeNull();
    expect(await contracts.detail(eng.id, teamEng)).toMatchObject({ id: eng.id, teamId: "eng" });
  });

  test("an unreadable field is missing from the answer", async () => {
    expect(await contracts.detail(eng.id)).toMatchObject(engValues);
    const { adminNote: _hidden, ...readable } = engValues;
    const row = await contracts.detail(eng.id, teamEng);
    expect(row).toMatchObject(readable);
    expect(row).not.toHaveProperty("adminNote");
  });

  test.each([
    ["creates a row for another team", teamEng, { teamId: "ops", title: "rogue" }],
    ["creates a row without a rule for the role", guest, { teamId: "eng", title: "guest" }],
  ])("refused: %s", async (_what, user, values) => {
    expect(await contracts.outcome("create", values, user)).toBe("422 ownership_denied");
    expect(await titlesFor(admin)).toEqual(["Eng", "Ops"]);
  });

  // Both roles of the straddler cover one half of the move: Driver the new row, Manager the old
  // one. One role has to cover both.
  const straddler = createTestUser({
    id: 55,
    roles: ["Driver", "Manager"],
    claims: { "teams:teamId": "eng" },
  });
  test.each([
    ["moves an own row to another team", managerEng, { teamId: "ops" }],
    ["splits a move over two roles", straddler, { teamId: "ops", assigneeId: straddler.id }],
  ])("refused: %s", async (_what, user, changes) => {
    const outcome = await contracts.outcome("update", { ...eng, changes }, user);
    expect(outcome).toBe("422 ownership_denied");
    expect(await contracts.detail(eng.id)).toMatchObject(engValues);
  });

  test("a row of another team can be neither changed nor deleted", async () => {
    const edit = { ...ops, changes: { title: "grabbed" } };
    expect(await contracts.outcome("update", edit, managerEng)).toBe("404 contract_not_found");
    expect(await contracts.outcome("delete", { id: ops.id }, managerEng)).toBe(
      "404 contract_not_found",
    );
    expect(await titlesFor(admin)).toEqual(["Eng", "Ops"]);
    // The unreadable row is refused before the rule of the field is asked.
    const fieldEdit = { ...eng, changes: { teamNote: "rogue" } };
    expect(await contracts.outcome("update", fieldEdit, teamOps)).toBe("404 contract_not_found");
    expect(await contracts.detail(eng.id)).toMatchObject(engValues);
  });

  test("a field only admins may write is refused", async () => {
    const edit = { ...eng, changes: { adminNote: "sneak" } };
    const response = await contracts.attempt("update", edit, teamEng);
    expect(await response.json()).toMatchObject({
      error: { code: "access_denied", details: { field: "adminNote" } },
    });
    expect(await contracts.detail(eng.id)).toMatchObject(engValues);
  });

  test.each([
    ["the manager of the team", managerEng, { title: "edited" }],
    ["a second role that does not match", straddler, { title: "straddler-ok" }],
    ["a member, in the field of the team", teamEng, { teamNote: "eng-edit" }],
    ["a member, without touching ruled fields", teamEng, { openNote: "partial-edit" }],
  ])("an own row is updated by %s", async (_who, user, changes) => {
    expect(await contracts.update(eng, changes, user)).toMatchObject(changes);
  });

  test("a member creates a row for the own team", async () => {
    const created = await contracts.create({ teamId: "eng", title: "new" }, teamEng);
    expect(await contracts.detail(created.id, teamEng)).toMatchObject({ title: "new" });
  });

  test("a manager deletes and restores own rows only", async () => {
    expect(await contracts.delete(eng.id, managerEng)).toBe(eng.id);
    expect(await titlesFor(admin)).toEqual(["Ops"]);
    await contracts.delete(ops.id);
    expect(await contracts.outcome("restore", { id: ops.id }, managerEng)).toBe(
      "404 contract_not_found",
    );
    expect(await contracts.restore(eng.id, managerEng)).toBe(eng.id);
    expect(await titlesFor(admin)).toEqual(["Eng"]);
  });

  test("an admin with 'all' writes every row", async () => {
    const created = await contracts.create({ teamId: "anything", title: "admin-create" });
    const updated = await contracts.update(created, { title: "admin-edit" });
    expect(updated["title"]).toBe("admin-edit");
    expect(await contracts.delete(created.id)).toBe(created.id);
    expect(await contracts.restore(created.id)).toBe(created.id);
  });
});

describe("a read rule without a write rule", () => {
  const SECRET_TITLE = "owner-only-secret-title";
  const notes = entityOverHttp(stack, "rules", "note");
  const owner = createTestUser({ id: 101, roles: ["Member"] });
  const stranger = createTestUser({ id: 102, roles: ["Member"] });
  const titleForOwner = async () => (await notes.detail(note.id, owner))?.["title"];
  let note: RowVersion;
  beforeEach(async () => {
    note = await notes.create({ ownerId: owner.id, title: SECRET_TITLE }, owner);
  });

  // Restoring a live row must not answer "not_deleted": that would tell that it exists.
  test.each([
    ["update", () => ({ ...note, changes: { title: "hijacked" } })],
    ["delete", () => ({ id: note.id })],
    ["restore", () => ({ id: note.id })],
  ] as const)("%s of a row the user cannot read: not found, unchanged", async (verb, payload) => {
    const response = await notes.attempt(verb, payload(), stranger);
    const answer = await response.clone().text();
    expect(await outcomeOf(response)).toBe("404 note_not_found");
    expect(answer).not.toContain(SECRET_TITLE);
    expect(answer).not.toContain("not_deleted");
    expect(await titleForOwner()).toBe(SECRET_TITLE);
  });

  test("a deleted row of someone else cannot be restored", async () => {
    await notes.delete(note.id, owner);
    expect(await notes.outcome("restore", { id: note.id }, stranger)).toBe("404 note_not_found");
    expect(await titleForOwner()).toBeUndefined();
  });

  test("the owner updates, deletes and restores", async () => {
    await notes.update(note, { title: "edited" }, owner);
    expect(await titleForOwner()).toBe("edited");
    await notes.delete(note.id, owner);
    expect(await titleForOwner()).toBeUndefined();
    await notes.restore(note.id, owner);
    expect(await titleForOwner()).toBe("edited");
  });

  test("forget: refused for a stranger, done for the system user", async () => {
    const store = entityStore(stack, noteEntity);
    const error = await refused(store.as(stranger).forget({ id: note.id }));
    expect(error.code).toBe("not_found");
    expect(JSON.stringify(error)).not.toContain(SECRET_TITLE);
    expect(await titleForOwner()).toBe(SECRET_TITLE);

    const system = createSystemUser(owner.tenantId);
    expect((await store.as(system).forget({ id: note.id })).isSuccess).toBe(true);
    expect(await titleForOwner()).toBeUndefined();
  });
});

describe("a where-rule for writes that got past the boot check", () => {
  const memos = entityOverHttp(stack, "rules", "memo");
  const member = createTestUser({ id: 103, roles: ["Member"] });
  let memo: RowVersion;
  beforeAll(() => {
    memoWriteRules["Member"] = {
      kind: "where",
      where: (user, ctx) => ({
        sqlText: `${ctx.tableName}.owner_id = $${ctx.paramStart}`,
        params: [user.id],
      }),
    };
  });
  beforeEach(async () => {
    memo = await memos.create({ ownerId: member.id, title: "seed" });
  });

  test("denies every write instead of failing with a 500", async () => {
    const values = { ownerId: member.id, title: "mine" };
    const edit = { ...memo, changes: { title: "edited" } };
    expect(await memos.outcome("create", values, member)).toBe("422 ownership_denied");
    expect(await memos.outcome("update", edit, member)).toBe("422 ownership_denied");
    expect(await memos.outcome("delete", { id: memo.id }, member)).toBe("422 ownership_denied");
    expect((await memos.list()).rows).toEqual([expect.objectContaining({ title: "seed" })]);
  });

  test("leaves the plain rule of another role alone", async () => {
    expect((await memos.update(memo, { title: "by-admin" }))["title"]).toBe("by-admin");
  });
});

describe("rules inherited from the parent row: site, room, fixture", () => {
  const sites = entityOverHttp(stack, "rules", "site");
  const rooms = entityOverHttp(stack, "rules", "room");
  const fixtures = entityOverHttp(stack, "rules", "fixture");
  type Entity = typeof rooms;
  const idsFor = async (entity: Entity, user: SessionUser) =>
    (await entity.list(user)).rows.map((row) => row["id"]);
  async function siteWithRoom(teamId: string) {
    const site = await sites.create({ teamId, name: `Site ${teamId}` });
    const room = await rooms.create({ siteId: site.id, name: `Room ${teamId}` });
    const fixture = await fixtures.create({ roomId: room.id, name: `Fixture ${teamId}` });
    return { site, room, fixture };
  }
  let eng: Awaited<ReturnType<typeof siteWithRoom>>;
  let ops: Awaited<ReturnType<typeof siteWithRoom>>;
  beforeEach(async () => {
    eng = await siteWithRoom("eng");
    ops = await siteWithRoom("ops");
  });

  test("a manager reads what stands under the own site, over one step and over two", async () => {
    expect(await idsFor(rooms, managerEng)).toEqual([eng.room.id]);
    expect(await idsFor(rooms, managerOps)).toEqual([ops.room.id]);
    expect(await rooms.detail(ops.room.id, managerEng)).toBeNull();
    expect(await rooms.detail(eng.room.id, managerEng)).toMatchObject({ name: "Room eng" });
    expect(await idsFor(fixtures, managerEng)).toEqual([eng.fixture.id]);
    expect(await fixtures.detail(ops.fixture.id, managerEng)).toBeNull();
  });

  test("a manager creates under an own parent only", async () => {
    const roomIn = ({ site }: typeof eng) => ({ siteId: site.id, name: "New" });
    const fixtureIn = ({ room }: typeof eng) => ({ roomId: room.id, name: "New" });
    const denied = "422 ownership_denied";
    expect(await rooms.outcome("create", roomIn(eng), managerEng)).toBe("200");
    expect(await rooms.outcome("create", roomIn(ops), managerEng)).toBe(denied);
    expect(await fixtures.outcome("create", fixtureIn(eng), managerEng)).toBe("200");
    expect(await fixtures.outcome("create", fixtureIn(ops), managerEng)).toBe(denied);
  });

  test("moving a room to a foreign site is left to the admin", async () => {
    const changes = { siteId: ops.site.id };
    const outcome = await rooms.outcome("update", { ...eng.room, changes }, managerEng);
    expect(outcome).toBe("422 ownership_denied");
    expect(await rooms.update(eng.room, changes)).toMatchObject(changes);
  });

  test("a foreign room can be neither deleted nor restored", async () => {
    const { id } = ops.room;
    expect(await rooms.outcome("delete", { id }, managerEng)).toBe("404 room_not_found");
    await rooms.delete(id);
    expect(await rooms.outcome("restore", { id }, managerEng)).toBe("404 room_not_found");
  });

  test("an admin reads and writes everything", async () => {
    expect(await idsFor(rooms, admin)).toHaveLength(2);
    expect(await idsFor(fixtures, admin)).toHaveLength(2);
    const created = await fixtures.create({ roomId: ops.room.id, name: "Admin" });
    expect(await fixtures.detail(created.id)).toMatchObject({ name: "Admin" });
  });
});

describe("fields limited to roles, with handlers written by hand", () => {
  const employees = entityOverHttp(stack, "employees", "employee");
  const accounting = createTestUser({ id: 104, roles: ["Accounting"] });
  const member = createTestUser({ id: 105, roles: ["Member"] });
  const open = { email: "test@test.de", firstName: "Test" };
  const all = { ...open, salary: 75_000, notes: "Internal note" };
  const raise = { salary: 999_999 };
  let employee: RowVersion;
  beforeEach(async () => {
    employee = await employees.create(all);
  });

  test.each([
    ["an admin", admin, all],
    ["accounting", accounting, { ...open, salary: 75_000 }],
    ["any other role", member, open],
  ])("%s is shown only the readable ones", async (_who, user, shown) => {
    const row = await employees.detail(employee.id, user);
    const known = Object.entries(row ?? {}).filter(([field]) => field in all);
    expect(Object.fromEntries(known)).toEqual(shown);
  });

  test("a role writes the fields it may", async () => {
    const renamed = await employees.update(employee, { firstName: "Updated" }, member);
    expect(renamed["firstName"]).toBe("Updated");
    const raised = await employees.update({ id: employee.id, version: 2 }, { salary: 80_000 });
    expect(raised["salary"]).toBe(80_000);
  });

  test.each([
    ["creating with a salary", "create", member, () => ({ ...open, ...raise })],
    ["changing the salary", "update", member, () => ({ ...employee, changes: raise })],
    ["changing what one may read", "update", accounting, () => ({ ...employee, changes: raise })],
  ] as const)("refused: %s", async (_what, verb, user, payload) => {
    const response = await employees.attempt(verb, payload(), user);
    expect(await response.json()).toMatchObject({
      error: {
        code: "access_denied",
        details: { reason: "field_access_denied", field: "salary" },
      },
    });
    expect(await employees.detail(employee.id)).toMatchObject(all);
  });
});
