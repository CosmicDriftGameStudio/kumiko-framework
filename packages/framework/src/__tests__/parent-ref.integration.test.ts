// A join row that names its host by type and id is readable and writable only for who may read
// the host. A global host belongs to the system tenant, out of reach for the tenant scope of a
// join row statement; its rules have to count all the same.

import { beforeEach, describe, expect, test } from "bun:test";
import {
  emptyStackBeforeEachTest,
  seedRows,
  setupTestStackForSuite,
} from "@cosmicdrift/kumiko-testing/helpers";
import type { OwnershipRule } from "@cosmicdrift/kumiko-types/ownership";
import { requiredText } from "../db/__tests__/db-stage.ts";
import { buildParentRefClause } from "../db/parent-ref-clause.ts";
import { withGlobalParentHosts } from "../db/parent-ref-global-hosts.ts";
import { buildEntityTable } from "../db/table-builder.ts";
import { createTenantDb } from "../db/tenant-db.ts";
import { createEntity, defineFeature, from } from "../engine/index.ts";
import { SYSTEM_TENANT_ID } from "../engine/types/index.ts";
import { createTestUser, testTenantId } from "../seeding/seed-users.ts";
import { entityOverHttp } from "./framework-stage.ts";

const hostWith = (name: string, rule: OwnershipRule, tenancy?: "global") =>
  createEntity({
    name,
    ...(tenancy && { tenancy }),
    softDelete: true,
    fields: { teamId: requiredText },
    access: { read: { TenantMember: rule } },
  });
const hostEntity = hostWith("host", {
  kind: "where",
  where: (user, ctx) => ({
    sqlText: `${ctx.tableName}.team_id = $${ctx.paramStart}`,
    params: [user.claims?.["links:team"] ?? null],
  }),
});
const globalHostEntity = hostWith("globalHost", from("claim:links:team", "teamId"), "global");
// In the system scope the subquery sees the memberships of every tenant.
const gatedHostEntity = hostWith(
  "gatedHost",
  {
    kind: "where",
    where: (user, ctx) => ({
      sqlText: `${ctx.tableName}.team_id IN
        (SELECT m.team_id FROM parent_ref_memberships m WHERE m.user_ref = $${ctx.paramStart})`,
      params: [user.id],
    }),
  },
  "global",
);
const membershipEntity = createEntity({
  name: "membership",
  table: "parent_ref_memberships",
  fields: { teamId: requiredText, userRef: requiredText },
});
const linkEntity = createEntity({
  name: "link",
  table: "parent_ref_links",
  softDelete: true,
  parentRef: {
    entityTypeField: "entityType",
    entityIdField: "entityId",
    allowedTypes: ["host", "globalHost", "gatedHost"],
  },
  fields: { entityType: requiredText, entityId: requiredText, label: requiredText },
});
const linkTable = buildEntityTable(linkEntity);

const access = { roles: ["TenantMember"] };
const linksFeature = defineFeature("links", (r) => {
  r.claimKey({ name: "team", type: "string" });
  r.entity(globalHostEntity);
  r.entity(gatedHostEntity);
  r.entity(membershipEntity);
  r.crud(hostEntity, { write: { access }, read: { access } });
  r.crud(linkEntity, { write: { access }, read: { access } });
});

const stack = setupTestStackForSuite(() => ({ features: [linksFeature] }));
emptyStackBeforeEachTest(stack);

const memberOf = (id: number, team: string) =>
  createTestUser({ id, roles: ["TenantMember"], claims: { "links:team": team } });
const teamA = memberOf(92, "team-a");
const teamB = memberOf(93, "team-b");
const { tenantId } = teamA;

const links = entityOverHttp(stack, "links", "link");
const labelOf = async (id: string, user = teamA) => (await links.detail(id, user))?.["label"];
const labels = async (payload = {}, user = teamA) =>
  (await links.list(user, payload)).rows.map((row) => row["label"]).sort();
const onHost = (value: string) => ({ field: "entityId", op: "eq", value });

const plantRow = { projectionOnly: "fixture plants a projection row without its event" };
const uuid = (tail: string) => `e0000000-0000-4000-8000-${tail.padStart(12, "0")}`;
const LIVE = uuid("1");
const SECOND = uuid("2");
const DELETED = uuid("3");

describe.each([
  ["host", hostEntity, tenantId],
  ["globalHost", globalHostEntity, SYSTEM_TENANT_ID],
] as const)("a join row on a %s", (entityType, entity, hostTenant) => {
  const linkTo = (entityId: string, label: string) =>
    links.create({ entityType, entityId, label }, teamA);
  const plantTrashedLink = (entityId: string, label: string) =>
    seedRows(
      stack.db,
      linkTable,
      [{ id: uuid("a"), tenantId, entityType, entityId, label, isDeleted: true }],
      plantRow,
    );
  beforeEach(async () => {
    const host = { tenantId: hostTenant, teamId: "team-a" };
    await seedRows(
      stack.db,
      buildEntityTable(entity),
      [
        { ...host, id: LIVE },
        { ...host, id: SECOND },
        { ...host, id: DELETED, isDeleted: true },
      ],
      plantRow,
    );
  });

  test("who reads the host sees, updates, deletes and restores it", async () => {
    const link = await linkTo(LIVE, "original");
    expect(await labelOf(link.id)).toBe("original");
    expect(await labels({ filters: [onHost(LIVE)] })).toEqual(["original"]);
    await links.update(link, { label: "edited" }, teamA);
    expect(await labelOf(link.id)).toBe("edited");
    await links.delete(link.id, teamA);
    expect(await labelOf(link.id)).toBeUndefined();
    await links.restore(link.id, teamA);
    expect(await labelOf(link.id)).toBe("edited");
  });

  test("for anyone else it is missing, for reads and for writes", async () => {
    const link = await linkTo(LIVE, "team-a only");
    const { id } = link;
    const missing = "404 link_not_found";
    expect(await links.detail(id, teamB)).toBeNull();
    expect(await labels({ filters: [onHost(LIVE)] }, teamB)).toStrictEqual([]);
    expect(await labels({}, teamB)).toStrictEqual([]);
    const edit = { ...link, changes: { label: "hijacked" } };
    expect(await links.outcome("update", edit, teamB)).toBe(missing);
    expect(await links.outcome("delete", { id }, teamB)).toBe(missing);
    expect(await labelOf(id)).toBe("team-a only");
    await links.delete(id, teamA);
    expect(await links.outcome("restore", { id }, teamB)).toBe(missing);
    expect(await labelOf(id)).toBeUndefined();
  });

  test("a deleted host hides it", async () => {
    await linkTo(LIVE, "live");
    const orphan = await linkTo(DELETED, "orphaned");
    expect(await links.detail(orphan.id, teamA)).toBeNull();
    expect(await labels({ filters: [onHost(DELETED)] })).toStrictEqual([]);
    expect(await labels()).toEqual(["live"]);
  });

  test("two different hosts asked for at once match nothing", async () => {
    await linkTo(LIVE, "one");
    await linkTo(SECOND, "two");
    expect(await labels({ filters: [onHost(LIVE), onHost(SECOND)] })).toStrictEqual([]);
    expect(await labels()).toEqual(["one", "two"]);
  });

  test("the trash shows it even when the host is deleted too", async () => {
    await plantTrashedLink(DELETED, "trashed");
    expect(await labels({ onlyDeleted: true })).toEqual(["trashed"]);
    expect(await labels({ onlyDeleted: true }, teamB)).toStrictEqual([]);
    expect(await labels()).toStrictEqual([]);
  });
});

test("deleting the host hides a join row that was readable before", async () => {
  const hosts = entityOverHttp(stack, "links", "host");
  const host = await hosts.create({ teamId: "team-a" }, teamA);
  const values = { entityType: "host", entityId: host.id, label: "original" };
  const link = await links.create(values, teamA);
  expect(await labelOf(link.id)).toBe("original");
  await hosts.delete(host.id, teamA);
  expect(await links.detail(link.id, teamA)).toBeNull();
});

test("a membership in another tenant does not open a global host with a where-rule", async () => {
  const host = { id: LIVE, tenantId: SYSTEM_TENANT_ID, teamId: "team-a" };
  const membership = { tenantId: testTenantId(77), teamId: "team-a", userRef: teamA.id };
  await seedRows(stack.db, buildEntityTable(gatedHostEntity), [host], plantRow);
  await seedRows(stack.db, buildEntityTable(membershipEntity), [membership], plantRow);
  const values = { entityType: "gatedHost", entityId: LIVE, label: "gated" };
  const link = await links.create(values, teamA);
  expect(await links.detail(link.id, teamA)).toBeNull();
  expect(await labels()).toStrictEqual([]);
});

describe("resolving the global hosts of a list that names none", () => {
  const db = () => createTenantDb({ db: stack.db, tenantId });
  const resolve = (includeDeleted: boolean, options?: { maxResolvedHostIds: number }) =>
    withGlobalParentHosts(
      { entity: linkEntity, table: linkTable },
      teamA,
      db(),
      { entities: new Map([["globalHost", globalHostEntity]]) },
      { includeDeleted, narrowTypes: undefined },
      { kind: "list", pinnedHostIds: undefined },
      options,
    );
  // The first two hosts have a live join row, the third only a deleted one.
  beforeEach(async () => {
    const host = { tenantId: SYSTEM_TENANT_ID, teamId: "team-a" };
    const ids = [LIVE, SECOND, uuid("4")];
    const hosts = ids.map((id) => ({ ...host, id }));
    await seedRows(stack.db, buildEntityTable(globalHostEntity), hosts, plantRow);
    const joins = ids.map((entityId, index) => ({
      tenantId,
      entityType: "globalHost",
      entityId,
      label: `link-${index}`,
      isDeleted: index === 2,
    }));
    await seedRows(stack.db, linkTable, joins, plantRow);
  });

  test.each([
    ["skips the host of a deleted join row", false, [LIVE, SECOND]],
    ["counts it when deleted rows are asked for", true, [LIVE, SECOND, uuid("4")]],
  ])("%s", async (_what, includeDeleted, expected) => {
    const resolved = await resolve(includeDeleted);
    expect([...(resolved?.globalHostIds?.get("globalHost") ?? [])].sort()).toEqual(expected);
  });

  test("over the cap no global host is let in and the clause matches nothing", async () => {
    const capped = await resolve(false, { maxResolvedHostIds: 1 });
    expect(capped?.globalHostIds?.size).toBe(0);
    expect(
      buildParentRefClause(linkEntity, linkTable, "parent_ref_links", teamA, db(), capped, {}),
    ).toEqual({ kind: "empty" });
  });
});
