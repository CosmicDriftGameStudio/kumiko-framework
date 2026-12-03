// CSV export of the audit log: the file holds exactly the list's selection (same filters, same
// tenant scope), protects formula cells, never carries a payload and refuses oversized selections.
// Real HTTP via setupTestStack.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  createEntity,
  createTextField,
  defineEntityCreateHandler,
  defineFeature,
  type SessionUser,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { runSeedWritesAt, SEED_MODE_ENV } from "@cosmicdrift/kumiko-framework/event-store";
import { TestUsers, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { getTemporal } from "@cosmicdrift/kumiko-framework/time";
import { parseCsv } from "@cosmicdrift/kumiko-framework/utils";
import { withEnv } from "@cosmicdrift/kumiko-testing/helpers";
import {
  resetEventStore,
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import { createConfigFeature } from "../../config/feature.ts";
import { hashPassword } from "../../shared/index.ts";
import { createTenantFeature } from "../../tenant/feature.ts";
import { tenantMembershipsTable } from "../../tenant/membership-table.ts";
import { tenantEntity } from "../../tenant/schema/tenant.ts";
import { seedTenant, seedTenantMembership } from "../../tenant/seeding.ts";
import { createUserFeature } from "../../user/feature.ts";
import { userEntity } from "../../user/schema/user.ts";
import { seedUser } from "../../user/seeding.ts";
import { accessLogTable } from "../access-log.ts";
import { createAuditFeature } from "../feature.ts";
import { AUDIT_EXPORT_TOO_MANY_ROWS_KEY } from "../handlers/export.query.ts";
import { AuditQueries } from "../web/constants.ts";

const EXPORT_LIMIT = 20;
const WIDGET_CREATE = "audit-export-widgets:write:widget:create";

const widgetEntity = createEntity({
  name: "widget",
  table: "audit_export_widgets",
  fields: {
    name: createTextField({ required: true, personal: false, reason: "technical_reference" }),
  },
});

const widgetFeature = defineFeature("audit-export-widgets", (r) => {
  r.entity(widgetEntity);
  r.writeHandler(
    defineEntityCreateHandler("widget", widgetEntity, {
      access: { roles: ["Admin", "User", "SystemAdmin", "TenantAdmin"] },
    }),
  );
});

type ExportResult = { fileName: string; csv: string };
type ListResult = { rows: readonly { aggregateId: string; createdBy: string }[] };

let stack: TestStack;
let tenantId: TenantId;
let annaId: string;
let formulaUserId: string;

const systemAdmin = TestUsers.systemAdmin;

function actor(id: string): SessionUser {
  return { id, tenantId, roles: ["Admin"] };
}

function otherTenantAdmin(): SessionUser {
  return { id: "other-tenant-admin", tenantId: testTenantId(2), roles: ["Admin"] };
}

beforeAll(async () => {
  stack = await setupTestStack({
    features: [
      createConfigFeature(),
      createUserFeature(),
      createTenantFeature(),
      widgetFeature,
      createAuditFeature({ exportMaxRows: EXPORT_LIMIT }),
    ],
  });
  await unsafeCreateEntityTable(stack.db, userEntity);
  await unsafeCreateEntityTable(stack.db, tenantEntity);
  await unsafeCreateEntityTable(stack.db, widgetEntity);
  await unsafePushTables(stack.db, { tenantMembershipsTable });
});

afterAll(async () => {
  await stack.cleanup();
});

async function seedMember(email: string, displayName: string): Promise<string> {
  const { id } = await seedUser(stack.db, {
    email,
    displayName,
    passwordHash: await hashPassword("pw-export-1234"), // gitleaks:allow fake login password for the seeded test user
    emailVerified: true,
  });
  await seedTenantMembership(stack.db, { userId: id, tenantId, roles: ["Admin"] });
  return id;
}

beforeEach(async () => {
  await resetEventStore(stack, ["audit_export_widgets"]);
  tenantId = testTenantId(1);
  await seedTenant(stack.db, { id: tenantId, key: "audit-export", name: "Audit Export" });
  annaId = await seedMember("anna-export@example.com", "Anna Prüfer");
  formulaUserId = await seedMember("formula-export@example.com", "=1+1");
});

async function createWidget(user: SessionUser, name: string): Promise<void> {
  await stack.http.writeOk(WIDGET_CREATE, { name }, user);
}

// Seed mode is scoped to the back-dated write so the other tests run without it.
async function createWidgetAt(user: SessionUser, createdAt: string, name: string): Promise<void> {
  await withEnv({ [SEED_MODE_ENV]: "1" }, () =>
    runSeedWritesAt(getTemporal().Instant.from(createdAt), () => createWidget(user, name)),
  );
}

function exportCsv(payload: Record<string, unknown>, user: SessionUser): Promise<ExportResult> {
  return stack.http.queryOk<ExportResult>(AuditQueries.export, payload, user);
}

function dataRows(csv: string): readonly (readonly string[])[] {
  const { records } = parseCsv(csv, { delimiter: "," });
  return records.slice(1).map((record) => record.cells);
}

const AGGREGATE_ID_COLUMN = 3;
const ACTOR_COLUMN = 4;

describe("audit export", () => {
  test("delivers a header, one row per event and a dated file name", async () => {
    await createWidget(systemAdmin, "A");
    await createWidget(systemAdmin, "B");

    const { fileName, csv } = await exportCsv({}, systemAdmin);

    expect(fileName).toMatch(/^audit-log-\d{4}-\d{2}-\d{2}\.csv$/);
    const { records } = parseCsv(csv, { delimiter: "," });
    expect(records[0]?.cells).toEqual(["When (UTC)", "Event", "Object", "Aggregate ID", "Actor"]);
    const rows = dataRows(csv);
    expect(rows.filter((cells) => cells[1] === "widget.created")).toHaveLength(2);
    for (const cells of rows) {
      expect(cells[0]).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/);
    }
  });

  test("a tenant exports only its own events", async () => {
    await createWidget(actor(annaId), "own");
    await createWidget(otherTenantAdmin(), "foreign");

    const own = await stack.http.queryOk<ListResult>(AuditQueries.list, {}, actor(annaId));
    const { csv } = await exportCsv({}, actor(annaId));

    const exportedIds = dataRows(csv).map((cells) => cells[AGGREGATE_ID_COLUMN]);
    expect(exportedIds.sort()).toEqual(own.rows.map((row) => row.aggregateId).sort());
  });

  test("person and time range filters select the same events as the list", async () => {
    await createWidgetAt(actor(annaId), "2020-06-01T12:00:00Z", "before");
    await createWidgetAt(actor(annaId), "2020-06-02T12:00:00Z", "in-range-anna");
    await createWidgetAt(actor(formulaUserId), "2020-06-02T13:00:00Z", "in-range-other");
    await createWidgetAt(actor(annaId), "2020-06-04T12:00:00Z", "after");
    const filterInput = {
      from: "2020-06-02T00:00:00Z",
      to: "2020-06-03T00:00:00Z",
      filters: [{ field: "createdBy", op: "in", value: [annaId] }],
    };

    const listed = await stack.http.queryOk<ListResult>(
      AuditQueries.list,
      filterInput,
      systemAdmin,
    );
    const { fileName, csv } = await exportCsv(filterInput, systemAdmin);

    expect(listed.rows).toHaveLength(1);
    const rows = dataRows(csv);
    expect(rows.map((cells) => cells[AGGREGATE_ID_COLUMN])).toEqual(
      listed.rows.map((row) => row.aggregateId),
    );
    expect(rows[0]?.[ACTOR_COLUMN]).toBe("Anna Prüfer");
    expect(fileName).toBe("audit-log-2020-06-02-2020-06-03.csv");
  });

  test("an actor name starting with = comes out protected against formula evaluation", async () => {
    await createWidget(actor(formulaUserId), "x");

    const { csv } = await exportCsv({}, systemAdmin);

    const actors = dataRows(csv).map((cells) => cells[ACTOR_COLUMN]);
    expect(actors).toContain("'=1+1");
    expect(actors).not.toContain("=1+1");
  });

  test("never carries the event payload", async () => {
    await createWidget(systemAdmin, "payload-marker-name");

    const { csv } = await exportCsv({}, systemAdmin);

    expect(csv).not.toContain("payload-marker-name");
    expect(parseCsv(csv, { delimiter: "," }).records[0]?.cells).toHaveLength(5);
  });

  test("a selection above the limit fails with a hint instead of cutting the file", async () => {
    for (let i = 0; i < EXPORT_LIMIT + 1; i++) {
      await createWidget(systemAdmin, `w-${i}`);
    }

    const error = await stack.http.queryErr(AuditQueries.export, {}, systemAdmin);

    expect(error.httpStatus).toBe(422);
    expect(error.details).toMatchObject({ reason: AUDIT_EXPORT_TOO_MANY_ROWS_KEY });
  });

  test("an export leaves an access entry with the row count", async () => {
    await createWidget(systemAdmin, "logged");

    const { csv } = await exportCsv({ from: "2000-01-01T00:00:00Z" }, systemAdmin);

    const entries = await selectMany<{
      subjectType: string;
      subjectId: string;
      action: string;
      actorId: string;
      details: { rows: number; from?: string };
    }>(stack.db, accessLogTable, { action: "export" });
    const entry = entries.find((candidate) => candidate.details.from === "2000-01-01T00:00:00Z");
    expect(entry).toMatchObject({
      subjectType: "audit-log",
      subjectId: systemAdmin.tenantId,
      actorId: systemAdmin.id,
    });
    expect(entry?.details.rows).toBe(dataRows(csv).length);
  });

  test("a regular user may not export", async () => {
    const res = await stack.http.query(
      AuditQueries.export,
      {},
      { id: annaId, tenantId, roles: ["User"] },
    );
    expect(res.status).toBe(403);
  });
});
