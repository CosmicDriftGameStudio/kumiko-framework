import { beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { deleteMany } from "@cosmicdrift/kumiko-framework/db";
import { SYSTEM_TENANT_ID } from "@cosmicdrift/kumiko-framework/engine";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import { rebuildProjection } from "@cosmicdrift/kumiko-framework/pipeline";
import { seedRow } from "@cosmicdrift/kumiko-testing/helpers";
import { unsafePushTables } from "@cosmicdrift/kumiko-testing/stack";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { waitlistEntryTable } from "../entity.ts";
import { importWaitlistEntry, waitlistImportId } from "../import.ts";
import {
  type LegacyWaitlistMigrateReport,
  migrateLegacyWaitlist,
  offlotLegacyTable,
  publicstatusLegacyTable,
} from "../legacy-migrate.ts";
import { platformActor, waitlistExecutor } from "../lib.ts";
import { WAITLIST_FIELD_LIMITS, WAITLIST_STATUS } from "../web/constants.ts";
import { waitlistStage } from "./waitlist-stage.ts";

const { stack, entries } = waitlistStage();

const OFFLOT_TABLE = "legacy_offlot_waitlist";
const PUBLICSTATUS_TABLE = "legacy_publicstatus_waitlist";
const offlotTable = offlotLegacyTable(OFFLOT_TABLE);
const publicstatusTable = publicstatusLegacyTable(PUBLICSTATUS_TABLE);
const offlot = {
  from: "offlot",
  dryRun: false,
  sourceTable: OFFLOT_TABLE,
  defaultLocale: "en",
} as const;
const publicstatus = {
  from: "publicstatus",
  dryRun: false,
  sourceTable: PUBLICSTATUS_TABLE,
  defaultLocale: "de",
} as const;

const offlotId = crypto.randomUUID();
const importedId = waitlistImportId(`offlot:${offlotId}`);
const submittedAt = Temporal.Instant.from("2026-08-01T10:00:00Z");

beforeAll(() => unsafePushTables(stack.db, { offlotTable, publicstatusTable }));
beforeEach(async () => {
  await deleteMany(stack.db, offlotTable, {});
  await deleteMany(stack.db, publicstatusTable, {});
  await seedRow(stack.db, offlotTable, {
    id: offlotId,
    name: "Dealer Dan",
    email: "Dan@Dealer.example",
    dealership: "Dan Motors",
    city: "Valencia",
    stock: "11-30",
    country: "ES",
    locale: "es",
    status: "invited",
    submittedAt,
    invitedAt: Temporal.Instant.from("2026-08-02T10:00:00Z"),
    invitedBy: "admin-1",
    notes: "call back",
  });
  await seedRow(stack.db, publicstatusTable, {
    id: crypto.randomUUID(),
    email: "lead@apex.example",
    createdAt: Temporal.Instant.from("2026-07-01T08:00:00Z"),
  });
});

const report = (counts: Partial<LegacyWaitlistMigrateReport>): LegacyWaitlistMigrateReport => ({
  read: 1,
  created: 0,
  skipped: 0,
  unreadable: 0,
  archivedStreams: 0,
  ...counts,
});

const systemDb = () =>
  createTenantDb({
    db: stack.db,
    tenantId: SYSTEM_TENANT_ID,
    mode: "system",
    reason: "test reads system-tenant waitlist rows",
  });

/** The offlot entry as it exists when an earlier import went through the event store. */
async function createLegacyStream(): Promise<void> {
  const { Invited: status } = WAITLIST_STATUS;
  const email = "dan@dealer.example";
  const entry = { id: offlotId, name: "Dealer Dan", email, locale: "es", status, submittedAt };
  const created = await waitlistExecutor.create(entry, platformActor(), systemDb());
  expect(created.isSuccess).toBe(true);
}

/** The ids of the entries after replaying every event. */
async function rebuiltIds() {
  const { db, registry } = stack;
  await rebuildProjection("waitlist:projection:waitlist-entry-entity", { db, registry });
  return (await entries()).map((entry) => entry["id"]);
}

describe("migrating a legacy waitlist", () => {
  test("a dry run reports what would be created and writes nothing", async () => {
    const planned = await migrateLegacyWaitlist(stack.db, { ...offlot, dryRun: true });
    expect(planned).toEqual(report({ created: 1 }));
    expect(await entries()).toEqual([]);
  });

  test("offlot rows become entries with all they held; the second run writes nothing", async () => {
    expect(await migrateLegacyWaitlist(stack.db, offlot)).toEqual(report({ created: 1 }));
    const [entry] = await entries();
    expect(entry).toMatchObject({
      name: "Dealer Dan",
      email: "dan@dealer.example",
      company: "Dan Motors",
      locale: "es",
      status: "invited",
      invitedBy: "admin-1",
      message: "City: Valencia\nStock: 11-30\nCountry: ES\nNotes: call back",
    });
    expect(String(entry?.["submittedAt"])).toBe("2026-08-01T10:00:00Z");

    expect(await migrateLegacyWaitlist(stack.db, offlot)).toEqual(report({ skipped: 1 }));
    expect(await entries()).toHaveLength(1);
  });

  test("publicstatus rows become pending entries in the default locale, once", async () => {
    expect(await migrateLegacyWaitlist(stack.db, publicstatus)).toEqual(report({ created: 1 }));
    expect(await entries()).toMatchObject([
      { email: "lead@apex.example", name: "lead", locale: "de", status: "pending" },
    ]);

    expect(await migrateLegacyWaitlist(stack.db, publicstatus)).toEqual(report({ skipped: 1 }));
    expect(await entries()).toHaveLength(1);
  });

  test.each([
    ["without a readable status", { status: "archived" }],
    [
      "above a live field limit",
      { status: "pending", notes: "n".repeat(WAITLIST_FIELD_LIMITS.message + 1) },
    ],
  ])("a row %s is counted unreadable and not imported", async (_case, fields) => {
    const odd = { id: crypto.randomUUID(), name: "Odd", email: "odd@example.com", locale: "en" };
    await seedRow(stack.db, offlotTable, { ...odd, submittedAt, ...fields });

    const migrated = await migrateLegacyWaitlist(stack.db, offlot);
    expect(migrated).toEqual(report({ read: 2, created: 1, unreadable: 1 }));
    expect(await entries()).toMatchObject([{ name: "Dealer Dan" }]);
  });

  test("archives an earlier event stream of the entry, so no rebuild replays it", async () => {
    await createLegacyStream();
    const archiving = report({ created: 1, archivedStreams: 1 });

    // The dry run archives nothing, or the real one would find no stream.
    expect(await migrateLegacyWaitlist(stack.db, { ...offlot, dryRun: true })).toEqual(archiving);
    expect(await migrateLegacyWaitlist(stack.db, offlot)).toEqual(archiving);

    expect(await rebuiltIds()).toEqual([importedId]);
    expect(await migrateLegacyWaitlist(stack.db, offlot)).toEqual(report({ skipped: 1 }));
  });

  test("the entity table itself as source skips what a previous run imported", async () => {
    await createLegacyStream();
    await migrateLegacyWaitlist(stack.db, offlot);

    const sourceTable = waitlistEntryTable.tableName;
    const again = await migrateLegacyWaitlist(stack.db, { ...offlot, sourceTable });
    expect(again).toMatchObject({ created: 0, archivedStreams: 0 });
    expect(await rebuiltIds()).toEqual([importedId]);
  });
});

describe("importWaitlistEntry", () => {
  const entry = {
    sourceKey: "x:1",
    name: "N",
    email: "n@example.com",
    locale: "en",
    status: WAITLIST_STATUS.Pending,
    submittedAt,
  };

  test("keeps the same source key on one id", async () => {
    expect(await importWaitlistEntry(systemDb(), entry)).toBe("created");
    expect(await importWaitlistEntry(systemDb(), entry)).toBe("skipped");
    expect(await entries()).toMatchObject([{ id: waitlistImportId("x:1") }]);
  });

  test("refuses an entry above a submit field limit", async () => {
    const verbose = { ...entry, message: "m".repeat(WAITLIST_FIELD_LIMITS.message + 1) };
    await expect(importWaitlistEntry(systemDb(), verbose)).rejects.toThrow(
      "exceeds a field length limit",
    );
    expect(await entries()).toEqual([]);
  });
});
