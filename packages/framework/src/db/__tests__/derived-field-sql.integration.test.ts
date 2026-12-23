// SQL derived fields (`related` measures) are computed in the list SELECT as the viewer. The first
// world pins values, order and paging, the second what a viewer must not learn through them. Every
// expected order differs from plain id order, so only the derived value can have produced it.

import { beforeAll, describe, expect, test } from "bun:test";
import { seedRows, setupTestStackForSuite } from "@cosmicdrift/kumiko-testing/helpers";
import type {
  DerivedSqlSpec,
  DerivedValueType,
  EntityDefinition,
} from "@cosmicdrift/kumiko-types/fields";
import * as z from "zod";
import { defineEntityQueryHandler } from "../../engine/entity-handlers.ts";
import {
  createDateField,
  createDerivedField,
  createEntity,
  createMoneyField,
  createTextField,
  createTimestampField,
  defineFeature,
  type SessionUser,
} from "../../engine/index.ts";
import { createTestUser, TestUsers } from "../../seeding/seed-users.ts";
import { buildEntityTable } from "../table-builder.ts";
import { plainText, requiredText } from "./db-stage.ts";

type Related = Extract<DerivedSqlSpec, { kind: "related" }>;
type Row = Readonly<Record<string, unknown>>;
type Page = { readonly rows: readonly Row[]; readonly nextCursor: string | null; total?: number };

const COUNT = { kind: "count" } as const;
const newest = (field: string, orderBy: string, label?: true) =>
  ({ kind: "first", field, orderBy, direction: "desc", ...(label && { label }) }) as const;
const measured = (
  entity: string,
  field: string,
  measure: Related["measure"],
  where?: Related["where"],
): Related => ({ kind: "related", entity, on: { field }, measure, ...(where && { where }) });
const sortable = (valueType: DerivedValueType, sql: Related) =>
  createDerivedField({ valueType, sortable: true, sql });

const uid = (n: number) => `00000000-0000-4000-8000-0000000000${String(n).padStart(2, "0")}`;
const eur = (amount: number) => ({ amount, currency: "EUR" });
const adminOnly = { read: { Admin: "all" } } as const;
const adminOnlyText = createTextField({
  personal: false,
  reason: "test_fixture",
  access: adminOnly,
});

// --- Values, order and paging: units with issues, leases, notes and rents ---

const unitRef = { type: "reference", entity: "unit" } as const;
const onUnit = [{ columns: ["unitId"] as const }];

const contactEntity = createEntity({ name: "contact", fields: { name: requiredText } });
const issueEntity = createEntity({
  name: "issue",
  softDelete: true,
  fields: {
    unitId: unitRef,
    status: requiredText,
    openedOn: createDateField({ required: true }),
    assigneeId: {
      type: "reference",
      entity: "contact",
      labelField: "name",
      searchable: true,
      sortable: true,
    },
  },
  indexes: onUnit,
});
// The entity's own table is never created: its rows live in the backing table only.
const contactBacking = { ...contactEntity, table: "contacts_elsewhere" };
const issueBacking = { ...issueEntity, table: "issues_elsewhere" };

const leaseEntity = createEntity({
  name: "lease",
  fields: {
    unitRef: requiredText,
    tenantName: requiredText,
    startsOn: createDateField({ required: true }),
    endsOn: createDateField(),
  },
  indexes: [{ columns: ["unitRef"] }],
});
const noteEntity = createEntity({
  name: "note",
  fields: {
    unitId: unitRef,
    body: requiredText,
    writtenAt: createTimestampField({ required: true }),
  },
  indexes: onUnit,
});
const rentEntity = createEntity({
  name: "rent",
  fields: {
    unitId: unitRef,
    validFrom: createDateField({ required: true }),
    rent: createMoneyField({ required: true }),
  },
  indexes: onUnit,
});
const unitEntity = createEntity({
  name: "unit",
  fields: {
    name: createTextField({
      required: true,
      searchable: true,
      personal: false,
      reason: "test_fixture",
    }),
    region: requiredText,
    parentUnitId: unitRef,
    storedRent: createMoneyField(),
  },
  indexes: [{ columns: ["parentUnitId"] }],
  derivedFields: {
    openIssues: sortable(
      "number",
      measured("dsql:issue", "unitId", COUNT, [
        { field: "status", op: "in", value: ["open", "wip"] },
      ]),
    ),
    activeTenants: sortable(
      "number",
      measured("lease", "unitRef", { kind: "countDistinct", field: "tenantName" }, [
        { activeOn: { from: "startsOn", to: "endsOn" } },
      ]),
    ),
    latestNote: sortable("text", measured("note", "unitId", newest("body", "writtenAt"))),
    latestAssignee: sortable(
      "text",
      measured("issue", "unitId", newest("assigneeId", "openedOn", true)),
    ),
    currentRent: sortable("money", measured("rent", "unitId", newest("rent", "validFrom"))),
    subUnits: sortable("number", measured("unit", "parentUnitId", COUNT)),
    unsortableCount: createDerivedField({
      valueType: "number",
      sql: measured("issue", "unitId", COUNT),
    }),
  },
});

// --- Access: rooms of two teams; a member reads the own team only ---

// The where-rule names the column with its table, and an alias must keep that working.
const teamScopedRead: NonNullable<EntityDefinition["access"]> = {
  read: {
    Admin: "all",
    TenantMember: {
      kind: "where",
      where: (user, ctx) => ({
        sqlText: `${ctx.tableName}.team_id = $${ctx.paramStart}`,
        params: [user.claims?.["team"] ?? null],
      }),
    },
  },
};
const roomRef = { type: "reference", entity: "room" } as const;
const onRoom = [{ columns: ["roomId"] as const }];

const ticketEntity = createEntity({
  name: "ticket",
  fields: {
    roomId: roomRef,
    assigneeRoomId: { ...roomRef, labelField: "name" },
    teamId: requiredText,
    roomCode: requiredText,
    openedOn: createDateField({ required: true }),
    internalNote: adminOnlyText,
  },
  access: teamScopedRead,
  indexes: onRoom,
});
const remarkEntity = createEntity({
  name: "remark",
  fields: { roomId: roomRef },
  access: adminOnly,
  indexes: onRoom,
});
const commentEntity = createEntity({
  name: "comment",
  fields: {
    roomId: roomRef,
    writtenOn: createDateField({ required: true }),
    body: adminOnlyText,
    fee: createMoneyField({ access: adminOnly }),
  },
  indexes: onRoom,
});
// These three carry no read rule themselves; only their query handlers say who reads them.
const memoEntity = createEntity({ name: "memo", fields: { roomId: roomRef }, indexes: onRoom });
const visitEntity = createEntity({ name: "visit", fields: { roomId: roomRef }, indexes: onRoom });
const pulseEntity = createEntity({
  name: "pulse",
  fields: { roomId: roomRef, label: plainText },
  indexes: onRoom,
});
const roomEntity = createEntity({
  name: "room",
  fields: { name: requiredText, teamId: requiredText, secretCode: adminOnlyText },
  access: teamScopedRead,
  derivedFields: {
    // The label target is this very entity: its ownership rule must test the target row.
    assigneeLabel: sortable(
      "text",
      measured("ticket", "roomId", newest("assigneeRoomId", "openedOn", true)),
    ),
    ticketCount: sortable("number", measured("ticket", "roomId", COUNT)),
    viaSecret: createDerivedField({
      valueType: "number",
      sql: {
        kind: "related",
        entity: "ticket",
        on: { field: "roomCode", outer: "secretCode" },
        measure: COUNT,
      },
    }),
    noted: sortable(
      "number",
      measured("ticket", "roomId", COUNT, [{ field: "internalNote", op: "eq", value: "x" }]),
    ),
    remarkCount: sortable("number", measured("remark", "roomId", COUNT)),
    latestComment: sortable("text", measured("comment", "roomId", newest("body", "writtenOn"))),
    latestFee: sortable("money", measured("comment", "roomId", newest("fee", "writtenOn"))),
    memoCount: sortable("number", measured("memo", "roomId", COUNT)),
    pulseCount: sortable("number", measured("pulse", "roomId", COUNT)),
    newestPulse: sortable("text", measured("pulse", "roomId", newest("label", "label"))),
    visitCount: createDerivedField({
      valueType: "number",
      sql: measured("visit", "roomId", COUNT),
    }),
  },
});

const feature = defineFeature("dsql", (r) => {
  const everyone = { access: { roles: ["Admin", "TenantMember"] } };
  const onlyAdmin = { access: { roles: ["Admin"] } };
  r.entity({ ...contactEntity, backingTable: buildEntityTable(contactBacking) });
  r.queryHandler(defineEntityQueryHandler("contact:list", contactBacking, onlyAdmin));
  r.entity({ ...issueEntity, backingTable: buildEntityTable(issueBacking) });
  r.queryHandler(defineEntityQueryHandler("issue:list", issueBacking, onlyAdmin));
  for (const entity of [
    leaseEntity,
    noteEntity,
    rentEntity,
    unitEntity,
    ticketEntity,
    remarkEntity,
    commentEntity,
    roomEntity,
  ]) {
    r.crud(entity, { write: everyone, read: everyone });
  }
  r.entity(memoEntity);
  r.queryHandler(defineEntityQueryHandler("memo:list", memoEntity, onlyAdmin));
  r.entity(visitEntity);
  r.queryHandler(
    defineEntityQueryHandler("visit:list", visitEntity, { access: { roles: ["TenantMember"] } }),
  );
  r.entity(pulseEntity);
  r.queryHandler(defineEntityQueryHandler("pulse:list", pulseEntity, onlyAdmin));
  // liveEntities returns signals, not rows: naming an entity there grants no read of it.
  r.queryHandler({
    name: "live-banner",
    schema: z.object({}),
    handler: async () => ({}),
    access: { roles: ["TenantMember"] },
    liveEntities: ["pulse"],
    unfilteredResult: { reason: "answers no entity rows" },
  });
});

let today = "2026-06-15";
const admin = TestUsers.admin;
const tenantId = admin.tenantId;
const stack = setupTestStackForSuite(() => ({
  features: [feature],
  extraContext: { clock: { now: () => Temporal.Instant.from(`${today}T12:00:00Z`) } },
}));

const list = (entity: string, payload: Row = {}, user: SessionUser = admin) =>
  stack.http.queryOk<Page>(`dsql:query:${entity}:list`, { limit: 20, ...payload }, user);
const ids = (page: Page) => page.rows.map((row) => row["id"]);
const valuesOf = (page: Page, field: string) => page.rows.map((row) => row[field] ?? null);
const cellOf = async (id: string, field: string, user: SessionUser = admin) =>
  (await list("room", {}, user)).rows.find((row) => row["id"] === id)?.[field];
const plant = (entity: EntityDefinition & { name: string }, rows: readonly Row[]) =>
  seedRows(
    stack.db,
    buildEntityTable(entity),
    rows.map((row) => ({ tenantId, ...row })),
    { projectionOnly: "fixture plants a projection row without its event" },
  );

describe("values, order and paging", () => {
  const [U1, U2, U3, U4, U5, U6] = [uid(1), uid(2), uid(3), uid(4), uid(5), uid(6)];
  const [I1, I2, I3, I4, I5, I6, I7] = [11, 12, 13, 14, 15, 16, 17].map(uid);
  const [ANNA, MIKE, ZOE] = [uid(21), uid(22), uid(23)];

  beforeAll(async () => {
    await plant(contactBacking, [
      { id: ANNA, name: "Anna" },
      { id: MIKE, name: "Mike" },
      { id: ZOE, name: "Zoe" },
    ]);
    const unset = { storedRent: null, storedRentCurrency: "EUR", parentUnitId: null };
    const units = [
      { ...unset, id: U1, name: "Alpha", region: "N", storedRent: 120050, parentUnitId: U2 },
      { ...unset, id: U2, name: "Beta", region: "N", storedRent: 90000, storedRentCurrency: "CHF" },
      { ...unset, id: U3, name: "Gamma", region: "N" },
      { ...unset, id: U4, name: "Delta", region: "N" },
      { ...unset, id: U5, name: "Epsilon", region: "N" },
      { ...unset, id: U6, name: "Zeta", region: "S" },
    ];
    await plant(unitEntity, units);
    for (const { id: entityId, name } of units) {
      const document = { entityType: "unit", entityId, weight: 1, fields: { name } };
      await stack.search.index(tenantId, document);
    }
    const open = { status: "open", assigneeId: null, isDeleted: false };
    await plant(issueBacking, [
      { ...open, id: I1, unitId: U1, openedOn: "2026-01-01", assigneeId: MIKE },
      { ...open, id: I2, unitId: U1, status: "wip", openedOn: "2026-02-01", assigneeId: ANNA },
      { ...open, id: I3, unitId: U1, status: "closed", openedOn: "2025-01-01" },
      { ...open, id: I4, unitId: U2, openedOn: "2026-03-01", assigneeId: ZOE },
      { ...open, id: I5, unitId: U3, status: "closed", openedOn: "2025-06-01" },
      { ...open, id: I6, unitId: U4, openedOn: "2026-04-01", assigneeId: MIKE },
      { ...open, id: I7, unitId: U4, openedOn: "2026-05-01" },
      // Soft-deleted and foreign-tenant children must count and label nothing.
      {
        ...open,
        id: uid(18),
        unitId: U4,
        openedOn: "2026-12-01",
        assigneeId: ZOE,
        isDeleted: true,
      },
      {
        ...open,
        id: uid(19),
        unitId: U4,
        openedOn: "2026-11-01",
        assigneeId: ZOE,
        tenantId: TestUsers.otherTenant.tenantId,
      },
    ]);
    await plant(leaseEntity, [
      { unitRef: U1, tenantName: "A", startsOn: "2026-01-01", endsOn: null },
      { unitRef: U1, tenantName: "A", startsOn: "2026-03-01", endsOn: null },
      { unitRef: U1, tenantName: "B", startsOn: "2025-01-01", endsOn: "2025-12-31" },
      { unitRef: U2, tenantName: "C", startsOn: "2026-07-01", endsOn: null },
      { unitRef: U4, tenantName: "D", startsOn: "2026-01-01", endsOn: "2026-06-15" },
      { unitRef: U4, tenantName: "E", startsOn: "2026-02-01", endsOn: "2026-12-31" },
    ]);
    await plant(noteEntity, [
      { unitId: U1, body: "Alfa", writtenAt: "2026-01-01T00:00:00Z" },
      { unitId: U1, body: "Yankee", writtenAt: "2026-03-01T00:00:00Z" },
      { unitId: U2, body: "Bravo", writtenAt: "2026-02-01T00:00:00Z" },
    ]);
    await plant(rentEntity, [
      // The newest entry wins, not the highest amount.
      { unitId: U1, validFrom: "2025-01-01", rent: 999999, rentCurrency: "EUR" },
      { unitId: U1, validFrom: "2026-01-01", rent: 120050, rentCurrency: "EUR" },
      { unitId: U2, validFrom: "2026-02-01", rent: 90000, rentCurrency: "CHF" },
      { unitId: U3, validFrom: "2026-03-01", rent: 50000, rentCurrency: "EUR" },
    ]);
  });

  test("every measure reads its living children of the own tenant", async () => {
    const page = await list("unit");
    expect(ids(page)).toEqual([U1, U2, U3, U4, U5, U6]);
    expect(valuesOf(page, "openIssues")).toEqual([2, 1, 0, 2, 0, 0]);
    expect(valuesOf(page, "latestNote")).toEqual(["Yankee", "Bravo", null, null, null, null]);
    expect(valuesOf(page, "latestAssignee")).toEqual(["Anna", "Zoe", null, null, null, null]);
    expect(valuesOf(page, "subUnits")).toEqual([0, 1, 0, 0, 0, 0]);
  });

  test("activeOn follows the injected clock, both boundary days included", async () => {
    today = "2026-06-15";
    expect(valuesOf(await list("unit"), "activeTenants")).toEqual([1, 0, 0, 2, 0, 0]);
    today = "2026-08-01";
    expect(valuesOf(await list("unit"), "activeTenants")).toEqual([1, 1, 0, 1, 0, 0]);
  });

  test("money has the shape of a stored money field, and no key without a child", async () => {
    const { rows } = await list("unit");
    expect(rows[0]?.["currentRent"]).toEqual(eur(120050));
    expect(rows[1]?.["currentRent"]).toEqual({ amount: 90000, currency: "CHF" });
    expect(rows[0]?.["storedRent"]).toEqual(rows[0]?.["currentRent"]);
    expect(rows[1]?.["storedRent"]).toEqual(rows[1]?.["currentRent"]);
    expect(rows[3]).toMatchObject({ id: U4 });
    for (const key of ["currentRent", "storedRent", "currentRentCurrency"]) {
      expect(rows[3]).not.toHaveProperty(key);
    }
  });

  // Ties go by id; NULLs come last ascending and first descending.
  test.each([
    ["openIssues", "asc", [U3, U5, U6, U2, U1, U4]],
    ["openIssues", "desc", [U1, U4, U2, U3, U5, U6]],
    ["latestNote", "asc", [U2, U1, U3, U4, U5, U6]],
    ["latestNote", "desc", [U3, U4, U5, U6, U1, U2]],
    ["currentRent", "asc", [U3, U2, U1, U4, U5, U6]],
    ["currentRent", "desc", [U4, U5, U6, U1, U2, U3]],
    ["subUnits", "desc", [U2, U1, U3, U4, U5, U6]],
    ["unsortableCount", "desc", [U1, U2, U3, U4, U5, U6]],
  ])("sort by %s %s", async (sort, sortDirection, expected) => {
    expect(ids(await list("unit", { sort, sortDirection }))).toEqual(expected);
  });

  test("page 2 through nextCursor keeps search, filter and the derived order exact", async () => {
    const query = {
      search: "a",
      filter: { field: "region", op: "eq", value: "N" },
      sort: "openIssues",
      sortDirection: "asc",
      limit: 3,
      totalCount: true,
    };
    const first = await list("unit", query);
    expect(ids(first)).toEqual([U3, U2, U1]);
    expect(first.total).toBe(4);
    expect(first.nextCursor).toBeString();

    const second = await list("unit", { ...query, cursor: first.nextCursor });
    expect(ids(second)).toEqual([U4]);
    expect(second.total).toBe(1);

    const unfiltered = await list("unit", { limit: 2, totalCount: true });
    expect(unfiltered).toMatchObject({ total: 6, rows: [{ id: U1 }, { id: U2 }] });
  });

  test("a reference to an entity with a backingTable gets label, search and sort", async () => {
    const found = await list("issue", { search: "Zoe" });
    expect(found.rows).toMatchObject([{ id: I4, _refs: { assigneeId: { name: "Zoe" } } }]);
    const sorted = await list("issue", { sort: "assigneeId", sortDirection: "asc" });
    expect(ids(sorted)).toEqual([I2, I1, I6, I4, I3, I5, I7]);
    expect(sorted.rows[0]).toMatchObject({ _refs: { assigneeId: { name: "Anna" } } });
  });
});

describe("what the viewer must not learn", () => {
  const [A1, A2, B1] = [uid(1), uid(2), uid(3)];
  const member = createTestUser({ id: 71, roles: ["TenantMember"], claims: { team: "a" } });

  beforeAll(async () => {
    await plant(roomEntity, [
      { id: A1, name: "Alpha-1", teamId: "a", secretCode: "S1" },
      { id: A2, name: "Alpha-2", teamId: "a", secretCode: "S2" },
      { id: B1, name: "Secret-B", teamId: "b", secretCode: "S3" },
    ]);
    const ticket = { roomId: A1, roomCode: "S1", teamId: "a", internalNote: "x" };
    await plant(ticketEntity, [
      { ...ticket, assigneeRoomId: B1, openedOn: "2026-01-01" },
      { ...ticket, assigneeRoomId: A2, openedOn: "2025-01-01", internalNote: "y" },
      { ...ticket, assigneeRoomId: null, openedOn: "2025-06-01", teamId: "b" },
    ]);
    await plant(remarkEntity, [{ roomId: A1 }, { roomId: A1 }, { roomId: B1 }]);
    await plant(commentEntity, [
      { roomId: A1, writtenOn: "2026-01-01", body: "Alfa", fee: 100, feeCurrency: "EUR" },
      { roomId: A1, writtenOn: "2026-03-01", body: "Yankee", fee: 900, feeCurrency: "EUR" },
      { roomId: A2, writtenOn: "2026-02-01", body: "Bravo", fee: 777, feeCurrency: "EUR" },
    ]);
    await plant(memoEntity, [{ roomId: A1 }, { roomId: A1 }]);
    await plant(visitEntity, [{ roomId: A1 }]);
    await plant(pulseEntity, [
      { roomId: A2, label: "n1" },
      { roomId: A2, label: "n2" },
    ]);
  });

  test("ownership rules hold for the counted children and for the label target", async () => {
    expect(await cellOf(A1, "ticketCount", member)).toBe(2);
    expect(await cellOf(A1, "ticketCount")).toBe(3);
    // The room the newest ticket points at belongs to team b.
    expect(await cellOf(A1, "assigneeLabel", member)).toBeNull();
    expect(await cellOf(A1, "assigneeLabel")).toBe("Secret-B");
  });

  // The member asks first: the admin must not be served the member's cached NULLs afterwards.
  test.each([
    ["a where field it may not read", "noted", [A2, B1, A1], [0, 0, 2]],
    ["an entity whose read rule leaves it out", "remarkCount", [A2, B1, A1], [0, 1, 2]],
    ["a measured field", "latestComment", [A2, A1, B1], ["Bravo", "Yankee", null]],
    ["a measured money field", "latestFee", [A2, A1, B1], [eur(777), eur(900), null]],
    ["an entity without a query handler for it", "memoCount", [A2, B1, A1], [0, 0, 2]],
    ["a count named in liveEntities only", "pulseCount", [A1, B1, A2], [0, 0, 2]],
    ["a value named in liveEntities only", "newestPulse", [A2, A1, B1], ["n2", null, null]],
  ])("%s: neither value nor order", async (_case, sort, adminOrder, adminValues) => {
    for (const sortDirection of ["asc", "desc"]) {
      const asMember = await list("room", { sort, sortDirection }, member);
      expect(ids(asMember)).toEqual([A1, A2]);
      expect(valuesOf(asMember, sort)).toEqual([null, null]);
    }
    const asAdmin = await list("room", { sort, sortDirection: "asc" });
    expect(ids(asAdmin)).toEqual(adminOrder);
    expect(valuesOf(asAdmin, sort)).toEqual(adminValues);
  });

  test("an unreadable money field and join column leave nothing on the row", async () => {
    const asMember = await list("room", {}, member);
    expect(asMember.rows).toHaveLength(2);
    for (const row of asMember.rows) expect(row).not.toHaveProperty("latestFee");
    expect(await cellOf(A1, "viaSecret", member)).toBeNull();
    expect(await cellOf(A1, "viaSecret")).toBe(3);
  });

  test("an own query handler for the related entity gives the member the value", async () => {
    expect(await cellOf(A1, "visitCount", member)).toBe(1);
  });

  test.each(["doesNotExist", "viaSecret"])("sort by %s keeps id order", async (sort) => {
    expect(ids(await list("room", { sort, sortDirection: "desc" }))).toEqual([A1, A2, B1]);
  });
});
