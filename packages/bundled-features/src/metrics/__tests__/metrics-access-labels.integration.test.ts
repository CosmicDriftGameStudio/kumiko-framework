// Who may read a metric, whose rows it counts, and which names of referenced rows it reveals.

import { beforeAll, describe, expect, test } from "bun:test";
import { buildEntityTable } from "@cosmicdrift/kumiko-framework/db";
import { createEntity, createTextField, defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { seedRows } from "@cosmicdrift/kumiko-testing/helpers";
import { defineMetric } from "../types.ts";
import {
  ALL_TEST_METRICS,
  amountMetric,
  countMetric,
  globalMetric,
  metricsSuite,
  SYSTEM_ROW_COUNT,
  snapshotMetric,
  systemAdmin,
  TENANT_A,
  TENANT_B,
  userIn,
} from "./metrics-fixtures.ts";

const nameField = createTextField({ required: true, personal: false, reason: "test_fixture" });
const teamReference = (entity: string) =>
  ({ type: "reference", entity: `metricslabelsteams:${entity}`, labelField: "name" }) as const;

// Staff may read teams, only Admin may read vault teams.
const teamEntity = createEntity({
  name: "team",
  table: "metrics_labels_teams",
  access: { read: { Staff: "all", TenantAdmin: "all" } },
  fields: { name: nameField },
});
const vaultTeamEntity = createEntity({
  name: "vaultTeam",
  table: "metrics_labels_vault_teams",
  access: { read: { Admin: "all" } },
  fields: { name: nameField },
});
const ticketEntity = createEntity({
  name: "ticket",
  table: "metrics_labels_tickets",
  fields: { teamId: teamReference("team"), vaultTeamId: teamReference("vaultTeam") },
});
const backedTicketEntity = createEntity({
  name: "backedTicket",
  table: "metrics_labels_backed_tickets",
  fields: { teamId: teamReference("team") },
});
const teamTable = buildEntityTable(teamEntity);
const vaultTeamTable = buildEntityTable(vaultTeamEntity);
const ticketTable = buildEntityTable(ticketEntity);
// Apps may point an entity at a hand-picked table; metrics then read from that one.
const backingTable = buildEntityTable({
  ...backedTicketEntity,
  table: "metrics_labels_backed_tickets_backing",
});

const teamsFeature = defineFeature("metricslabelsteams", (r) => {
  r.entity(teamEntity);
  r.entity(vaultTeamEntity);
});
const ticketsFeature = defineFeature("metricslabelstickets", (r) => {
  r.requires({ features: ["metricslabelsteams"] });
  r.entity(ticketEntity);
  r.entity({ ...backedTicketEntity, backingTable });
});

const SUPPORT = "aaaaaaaa-0000-4000-8000-000000000001";
const SALES = "aaaaaaaa-0000-4000-8000-000000000002";
const FOREIGN = "bbbbbbbb-0000-4000-8000-000000000001";
const VAULT = "cccccccc-0000-4000-8000-000000000001";

const perTeam = defineMetric({
  id: "tickets-per-team",
  description: "Tickets per team, named after the team",
  source: ticketTable,
  measure: { fn: "count" },
  groupBy: "teamId",
  access: { roles: ["Staff"] },
  scopes: ["tenant"],
});
const perTeamAdminOnly = defineMetric({
  ...perTeam,
  id: "tickets-per-team-admin",
  groupLabels: { [SALES]: "metrics:static.label" },
  access: undefined,
});
const perVaultTeam = defineMetric({
  ...perTeam,
  id: "tickets-per-vault-team",
  groupBy: "vaultTeamId",
});
const perTeamOfBackingTable = defineMetric({
  ...perTeam,
  id: "backed-tickets-per-team",
  source: backingTable,
});

const { stack, read, readAll, statusOf } = metricsSuite(
  [...ALL_TEST_METRICS, perTeam, perTeamAdminOnly, perVaultTeam, perTeamOfBackingTable],
  [teamsFeature, ticketsFeature],
);

beforeAll(async () => {
  const seed = (table: Parameters<typeof seedRows>[1], rows: Parameters<typeof seedRows>[2]) =>
    seedRows(stack.db, table, rows, {
      projectionOnly: "fixture plants a projection row without its event",
    });
  await seed(teamTable, [
    { id: SUPPORT, tenantId: TENANT_A, name: "Support" },
    { id: SALES, tenantId: TENANT_A, name: "Sales" },
    { id: FOREIGN, tenantId: TENANT_B, name: "Secret B" },
  ]);
  await seed(vaultTeamTable, [{ id: VAULT, tenantId: TENANT_A, name: "Vault A" }]);
  const ticket = { tenantId: TENANT_A, vaultTeamId: VAULT };
  await seed(
    ticketTable,
    [SUPPORT, SUPPORT, SALES, FOREIGN].map((teamId) => ({ ...ticket, teamId })),
  );
  await seed(backingTable, [{ tenantId: TENANT_A, teamId: SUPPORT }]);
});

const adminA = userIn(TENANT_A);
const adminB = userIn(TENANT_B);
const staffA = userIn(TENANT_A, "Staff");
const plainUserA = userIn(TENANT_A, "User");
const day = { range: "24h" };
const week = { range: "7d" };

describe("metric access", () => {
  test("a role named in access reads the metric and replaces the admin default", async () => {
    expect((await read(staffA, perTeam, week)).value).toBe(4);
    expect(await statusOf(plainUserA, perTeam, week)).toBe(403);
    expect(await statusOf(adminA, perTeam, week)).toBe(403);
  });

  test("without access the metric stays admin-only", async () => {
    expect((await read(adminA, perTeamAdminOnly, week)).value).toBe(4);
    expect(await statusOf(staffA, perTeamAdminOnly, week)).toBe(403);
    expect(await statusOf(plainUserA, countMetric)).toBe(403);
  });

  test("platform-wide numbers are refused to a TenantAdmin", async () => {
    expect(await statusOf(adminA, countMetric, day, "system")).toBe(403);
  });

  test("a system-only metric is not exposed on the tenant feature", async () => {
    expect(await statusOf(adminA, globalMetric)).toBe(404);
  });
});

describe("whose rows count", () => {
  // Rows of the other tenants and of SYSTEM_TENANT_ID lie in the same window.
  test.each([
    ["tenant A", adminA, countMetric, day, 4],
    ["tenant B", adminB, countMetric, day, 1],
    ["a sum of tenant B", adminB, amountMetric, day, 1000],
    ["a snapshot of tenant B", adminB, snapshotMetric, {}, 1],
    ["tenant A naming tenant B", adminA, countMetric, { ...day, tenantId: TENANT_B }, 4],
  ])("%s reads its own rows only", async (_case, user, metric, payload, value) => {
    expect((await read(user, metric, payload)).value).toBe(value);
  });

  test("a SystemAdmin reads all tenants or narrows to one", async () => {
    // A 4 + B 1 + C 2 + D 55 + SYSTEM rows
    expect((await readAll(countMetric, day)).value).toBe(62 + SYSTEM_ROW_COUNT);
    const ofB = await readAll(countMetric, { ...day, tenantId: TENANT_B });
    expect(ofB).toMatchObject({ value: 1, previousValue: 0, delta: null });
  });

  test("a tenant filter on a source without tenant column is a validation error", async () => {
    expect((await readAll(globalMetric)).value).toBe(2);
    const narrowed = await statusOf(systemAdmin, globalMetric, { tenantId: TENANT_A }, "system");
    expect(narrowed).toBe(400);
  });
});

describe("metric reference labels", () => {
  async function labelsOf(user: typeof staffA, metric: { readonly id: string }) {
    const result = await read(user, metric, week);
    const labels = Object.fromEntries(result.rows.map(({ key, label }) => [key, label]));
    return { labels, answer: JSON.stringify(result) };
  }

  test("rows carry the referenced name, one of another tenant keeps its key", async () => {
    const { labels, answer } = await labelsOf(staffA, perTeam);
    expect(labels).toEqual({ [SUPPORT]: "Support", [SALES]: "Sales", [FOREIGN]: FOREIGN });
    expect(answer).not.toContain("Secret B");
  });

  test("a static groupLabels entry wins over the referenced name", async () => {
    const { labels } = await labelsOf(adminA, perTeamAdminOnly);
    expect(labels).toMatchObject({ [SALES]: "metrics:static.label", [SUPPORT]: "Support" });
  });

  test("a referenced row the viewer may not read keeps its key as label", async () => {
    const { labels, answer } = await labelsOf(staffA, perVaultTeam);
    expect(labels).toEqual({ [VAULT]: VAULT });
    expect(answer).not.toContain("Vault A");
  });

  test("a metric over the entity's backing table carries the referenced name", async () => {
    expect((await labelsOf(staffA, perTeamOfBackingTable)).labels).toEqual({
      [SUPPORT]: "Support",
    });
  });
});
