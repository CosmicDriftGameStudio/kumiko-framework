import { describe, expect, test } from "bun:test";
import { seedRow, setupTestStackForSuite } from "@cosmicdrift/kumiko-testing/helpers";
import type { EntityId } from "@cosmicdrift/kumiko-types/identifiers";
import { createEventStoreExecutor } from "../db/event-store-executor.ts";
import { selectMany } from "../db/query.ts";
import { seedReferenceData } from "../db/reference-data.ts";
import { buildEntityTable } from "../db/table-builder.ts";
import { createTenantDb } from "../db/tenant-db.ts";
import {
  createEntity,
  createJsonbField,
  createLocatedTimestampField,
  createMoneyField,
  createNumberField,
  createTextField,
  createTimestampField,
  defineFeature,
  type ReferenceDataDef,
} from "../engine/index.ts";
import { createSystemUser } from "../engine/system-user.ts";
import { SYSTEM_TENANT_ID } from "../engine/types/index.ts";

import { rebuildProjection } from "../pipeline/index.ts";

const refField = { personal: false, reason: "is_reference_data" } as const;

const countryEntity = createEntity({
  name: "country",
  table: "ref_countries",
  fields: {
    code: createTextField({ ...refField, required: true }),
    name: createTextField({ ...refField, required: true }),
    region: createTextField(refField),
  },
});
const statusEntity = createEntity({
  name: "status",
  table: "ref_statuses",
  fields: {
    slug: createTextField({ ...refField, required: true }),
    label: createTextField({ ...refField, required: true }),
    sortOrder: createNumberField(refField),
  },
});
const tagEntity = createEntity({
  name: "tag",
  table: "ref_tags",
  fields: { slug: createTextField({ ...refField, required: true }) },
  softDelete: true,
});
const layoutEntity = createEntity({
  name: "layout",
  table: "ref_layouts",
  fields: {
    slug: createTextField({ ...refField, required: true }),
    settings: createJsonbField(refField),
  },
});
const offerEntity = createEntity({
  name: "offer",
  table: "ref_offers",
  fields: {
    slug: createTextField({ ...refField, required: true }),
    price: createMoneyField(),
    pickup: createLocatedTimestampField(refField),
    validFrom: createTimestampField(refField),
  },
});
const offerTable = buildEntityTable(offerEntity);
const tagTable = buildEntityTable(tagEntity);
const countryTable = buildEntityTable(countryEntity);
const statusTable = buildEntityTable(statusEntity);

const feature = defineFeature("refdata", (r) => {
  r.entity(countryEntity);
  r.entity(statusEntity);
  r.entity(tagEntity);
  r.entity(layoutEntity);
  r.entity(offerEntity);
});

const stack = setupTestStackForSuite(() => ({ features: [feature] }));

async function readCountries() {
  const rows = await selectMany(stack.db, countryTable);
  return rows.toSorted((a, b) => String(a["code"]).localeCompare(String(b["code"])));
}

async function readStatuses() {
  const rows = await selectMany(stack.db, statusTable);
  return rows.toSorted((a, b) => Number(a["sortOrder"] ?? 0) - Number(b["sortOrder"] ?? 0));
}

const seed = (entityName: string, data: ReferenceDataDef["data"], upsertKey?: string) =>
  seedReferenceData([{ entityName, data, upsertKey }], stack.registry, stack.db);

const seedStatuses = (...data: ReferenceDataDef["data"]) => seed("status", data, "slug");

const rebuild = (entityName: string) =>
  rebuildProjection(`refdata:projection:${entityName}-entity`, {
    db: stack.db,
    registry: stack.registry,
  });

const DE = { code: "DE", name: "Deutschland", region: "Europe" };
const AT = { code: "AT", name: "Oesterreich", region: "Europe" };
const JP = { code: "JP", name: "Japan", region: "Asia" };
const GERMANY = { ...DE, name: "Germany" };

describe("seedReferenceData", () => {
  test("inserts initial reference data", async () => {
    expect(await seed("country", [DE, AT, JP])).toEqual({ inserted: 3, updated: 0 });

    const rows = await readCountries();
    expect(rows).toHaveLength(3);
    expect(rows).toMatchObject([AT, DE, JP]);
  });

  test("is idempotent — no-op when data unchanged", async () => {
    expect(await seed("country", [DE, AT, JP])).toEqual({ inserted: 0, updated: 0 });
    expect(await readCountries()).toHaveLength(3);
  });

  test("updates changed fields without duplicating rows", async () => {
    const eastAsianJapan = { ...JP, region: "East Asia" };
    const result = await seed("country", [GERMANY, AT, eastAsianJapan]);

    expect(result).toEqual({ inserted: 0, updated: 2 });
    const rows = await readCountries();
    expect(rows).toHaveLength(3); // no duplicates
    expect(rows[1]).toMatchObject(GERMANY);
    expect(rows[2]).toMatchObject(eastAsianJapan);
  });

  test("inserts new rows alongside existing ones", async () => {
    const CH = { code: "CH", name: "Schweiz", region: "Europe" };
    expect(await seed("country", [GERMANY, CH])).toEqual({ inserted: 1, updated: 0 });

    const rows = await readCountries();
    expect(rows).toHaveLength(4);
    expect(rows.find((r) => r["code"] === "CH")).toMatchObject(CH);
  });

  test("custom upsertKey — matches on specified field instead of first", async () => {
    const draft = { slug: "draft", label: "Draft", sortOrder: 1 };
    const active = { slug: "active", label: "Active", sortOrder: 2 };
    const archived = { slug: "archived", label: "Archived", sortOrder: 3 };
    expect(await seedStatuses(draft, active, archived)).toEqual({ inserted: 3, updated: 0 });

    const updateResult = await seedStatuses({ ...draft, label: "Entwurf" }, active);
    expect(updateResult).toEqual({ inserted: 0, updated: 1 });

    const rows = await readStatuses();
    for (const [slug, label] of [
      ["draft", "Entwurf"],
      ["active", "Active"],
      ["archived", "Archived"],
    ]) {
      expect(rows.find((r) => r["slug"] === slug)).toMatchObject({ label });
    }
  });

  test("skips unknown entity names gracefully", async () => {
    const result = await seed("nonexistent", [{ code: "X", name: "Unknown" }]);
    expect(result).toEqual({ inserted: 0, updated: 0 });
  });

  test("stamps the system tenant and version 1 on insert, and the rows survive a rebuild", async () => {
    const result = await seedStatuses({ slug: "pending", label: "Pending", sortOrder: 9 });
    expect(result).toEqual({ inserted: 1, updated: 0 });

    const before = (await readStatuses()).filter((r) => r["slug"] === "pending");
    expect(before).toHaveLength(1);
    expect(before[0]).toMatchObject({ tenantId: SYSTEM_TENANT_ID, version: 1, label: "Pending" });

    await rebuild("status");
    await rebuild("country");

    const after = await readStatuses();
    expect(after.filter((r) => r["slug"] === "pending")).toHaveLength(1);
    expect(after.find((r) => r["slug"] === "draft")).toMatchObject({ label: "Entwurf" });
    const countries = await readCountries();
    expect(countries.find((r) => r["code"] === "DE")).toMatchObject({ name: "Germany" });
    expect(countries.find((r) => r["code"] === "CH")).toMatchObject({ name: "Schweiz" });
  });

  test("re-creates a soft-deleted row instead of failing the boot", async () => {
    const seedTag = () => seed("tag", [{ slug: "hot" }]);
    expect(await seedTag()).toEqual({ inserted: 1, updated: 0 });

    const [row] = await selectMany(stack.db, tagTable);
    const executor = createEventStoreExecutor(tagTable, tagEntity, { entityName: "tag" });
    const deleted = await executor.delete(
      { id: String(row?.["id"]) as EntityId },
      createSystemUser(SYSTEM_TENANT_ID),
      createTenantDb({
        db: stack.db,
        tenantId: SYSTEM_TENANT_ID,
        mode: "system",
        reason: "test reads system-tenant reference data",
      }),
    );
    expect(deleted.isSuccess).toBe(true);

    expect(await seedTag()).toEqual({ inserted: 1, updated: 0 });
    const live = (await selectMany(stack.db, tagTable)).filter((r) => r["isDeleted"] === false);
    expect(live).toHaveLength(1);
    expect(live[0]).toMatchObject({ slug: "hot", tenantId: SYSTEM_TENANT_ID });
  });

  test("adopts a row seeded without events, applies the changed value and keeps it through a rebuild", async () => {
    const legacyId = "00000000-0000-4000-8000-0000000000a1";
    const legacy = { slug: "legacy", label: "Old label", sortOrder: 42 };
    await seedRow(
      stack.db,
      statusTable,
      { id: legacyId, tenantId: SYSTEM_TENANT_ID, version: 1, ...legacy },
      { projectionOnly: "fixture plants a projection row without its event" },
    );

    const relabelled = { ...legacy, label: "New label" };
    expect(await seedStatuses(relabelled)).toEqual({ inserted: 1, updated: 0 });
    // Second boot: the row now has a stream, so it is a plain no-op.
    expect(await seedStatuses(relabelled)).toEqual({ inserted: 0, updated: 0 });

    const result = await seedStatuses({ ...legacy, label: "Newest label" });
    expect(result).toEqual({ inserted: 0, updated: 1 });

    await rebuild("status");
    const rows = (await readStatuses()).filter((r) => r["slug"] === "legacy");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: legacyId, label: "Newest label" });
  });

  test("writes a JSON value only when its content differs", async () => {
    const seedLayout = (columns: number) =>
      seed("layout", [{ slug: "main", settings: { columns, tags: ["a", "b"] } }]);
    expect(await seedLayout(2)).toEqual({ inserted: 1, updated: 0 });

    expect(await seedLayout(2)).toEqual({ inserted: 0, updated: 0 });
    const [unchanged] = await selectMany(stack.db, buildEntityTable(layoutEntity));
    expect(unchanged?.["version"]).toBe(1);

    expect(await seedLayout(3)).toEqual({ inserted: 0, updated: 1 });
  });

  test("compares money and timestamp values by content, not by stored shape", async () => {
    const seedOffer = (amount: number) =>
      seed("offer", [
        {
          slug: "spring",
          price: { amount, currency: "EUR" },
          pickup: { at: "2026-04-15T09:00:00", tz: "Europe/Berlin" },
          validFrom: "2026-04-15T11:00:00.000+02:00",
        },
      ]);
    expect(await seedOffer(1000)).toEqual({ inserted: 1, updated: 0 });

    expect(await seedOffer(1000)).toEqual({ inserted: 0, updated: 0 });
    const [unchanged] = await selectMany(stack.db, offerTable);
    expect(unchanged?.["version"]).toBe(1);

    expect(await seedOffer(1200)).toEqual({ inserted: 0, updated: 1 });
  });

  test("skips empty data arrays", async () => {
    expect(await seed("country", [])).toEqual({ inserted: 0, updated: 0 });
  });
});
