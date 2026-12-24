// seedReferenceData runs at every boot: it adds what is missing, updates what changed and leaves
// the rest alone.

import { describe, expect, test } from "bun:test";
import {
  emptyStackBeforeEachTest,
  seedRow,
  setupTestStackForSuite,
} from "@cosmicdrift/kumiko-testing/helpers";
import { entityStore, written } from "../db/__tests__/db-stage.ts";
import { seedReferenceData } from "../db/reference-data.ts";
import { createTenantDb } from "../db/tenant-db.ts";
import {
  createDateField,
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
const refText = createTextField({ ...refField, required: true });
const countryEntity = createEntity({
  name: "country",
  table: "ref_countries",
  fields: { code: refText, name: refText, region: createTextField(refField) },
});
const statusEntity = createEntity({
  name: "status",
  table: "ref_statuses",
  fields: { slug: refText, label: refText, sortOrder: createNumberField(refField) },
});
const tagEntity = createEntity({
  name: "tag",
  table: "ref_tags",
  fields: { slug: refText },
  softDelete: true,
});
const layoutEntity = createEntity({
  name: "layout",
  table: "ref_layouts",
  fields: { slug: refText, settings: createJsonbField(refField) },
});
const offerEntity = createEntity({
  name: "offer",
  table: "ref_offers",
  fields: {
    slug: refText,
    price: createMoneyField(),
    pickup: createLocatedTimestampField(refField),
    validFrom: createTimestampField(refField),
    listedOn: createDateField(refField),
  },
});
const feature = defineFeature("refdata", (r) => {
  for (const entity of [countryEntity, statusEntity, tagEntity, layoutEntity, offerEntity]) {
    r.entity(entity);
  }
});

const stack = setupTestStackForSuite(() => ({ features: [feature] }));
emptyStackBeforeEachTest(stack);
const countries = entityStore(stack, countryEntity);
const statuses = entityStore(stack, statusEntity);
const tags = entityStore(stack, tagEntity);
const stores = { layout: entityStore(stack, layoutEntity), offer: entityStore(stack, offerEntity) };

/** Answers with [inserted, updated]. */
async function seed(entityName: string, data: ReferenceDataDef["data"], upsertKey?: string) {
  const counts = await seedReferenceData(
    [{ entityName, data, upsertKey }],
    stack.registry,
    stack.db,
  );
  expect(Object.keys(counts).sort()).toEqual(["inserted", "updated"]);
  return [counts.inserted, counts.updated];
}
const rebuild = (entityName: string) =>
  rebuildProjection(`refdata:projection:${entityName}-entity`, {
    db: stack.db,
    registry: stack.registry,
  });
const readCountries = async () =>
  (await countries.rows()).toSorted((left, right) =>
    String(left["code"]).localeCompare(String(right["code"])),
  );

const AT = { code: "AT", name: "Oesterreich", region: "Europe" };
const CH = { code: "CH", name: "Schweiz", region: "Europe" };
const DE = { code: "DE", name: "Deutschland", region: "Europe" };
const JP = { code: "JP", name: "Japan", region: "Asia" };

test("each boot adds the missing rows and updates the changed ones", async () => {
  expect(await seed("country", [DE, AT, JP])).toEqual([3, 0]);
  const inserted = await readCountries();
  const stamp = { tenantId: SYSTEM_TENANT_ID, version: 1 };
  expect(inserted).toMatchObject([
    { ...AT, ...stamp },
    { ...DE, ...stamp },
    { ...JP, ...stamp },
  ]);

  expect(await seed("country", [DE, AT, JP])).toEqual([0, 0]);
  expect(await readCountries()).toEqual(inserted);

  const germany = { ...DE, name: "Germany" };
  const japan = { ...JP, region: "East Asia" };
  expect(await seed("country", [germany, AT, japan])).toEqual([0, 2]);
  expect(await readCountries()).toMatchObject([AT, germany, japan]);

  // Rows no longer in the list stay.
  expect(await seed("country", [germany, CH])).toEqual([1, 0]);
  expect(await readCountries()).toMatchObject([AT, CH, germany, japan]);

  await rebuild("country");
  expect(await readCountries()).toMatchObject([AT, CH, germany, japan]);
});

test("upsertKey names the field rows are matched by, instead of the first one", async () => {
  const draft = { label: "Draft", slug: "draft", sortOrder: 1 };
  const active = { label: "Active", slug: "active", sortOrder: 2 };
  expect(await seed("status", [draft, active], "slug")).toEqual([2, 0]);
  const relabelled = { ...draft, label: "Entwurf" };
  expect(await seed("status", [relabelled, active], "slug")).toEqual([0, 1]);
  expect(await statuses.rows({ slug: "draft" })).toMatchObject([relabelled]);
  expect(await statuses.rows({ slug: "active" })).toMatchObject([active]);
  expect(await statuses.rows()).toHaveLength(2);
});

test("an unknown entity and an empty list are skipped", async () => {
  expect(await seed("nonexistent", [{ code: "X", name: "Unknown" }])).toEqual([0, 0]);
  expect(await seed("country", [])).toEqual([0, 0]);
  expect(await countries.rows()).toEqual([]);
});

test("a deleted row is created anew instead of failing the boot", async () => {
  expect(await seed("tag", [{ slug: "hot" }])).toEqual([1, 0]);
  const [row] = await tags.rows();
  const db = createTenantDb({
    db: stack.db,
    tenantId: SYSTEM_TENANT_ID,
    mode: "system",
    reason: "test reads system-tenant reference data",
  });
  await written(
    tags.as(createSystemUser(SYSTEM_TENANT_ID), db).delete({ id: String(row?.["id"]) }),
  );
  expect(await tags.rows({ isDeleted: false })).toEqual([]);

  expect(await seed("tag", [{ slug: "hot" }])).toEqual([1, 0]);
  expect(await tags.rows({ isDeleted: false })).toMatchObject([
    { slug: "hot", tenantId: SYSTEM_TENANT_ID },
  ]);
});

test("a row without events is adopted under its id and survives a rebuild", async () => {
  const id = "00000000-0000-4000-8000-0000000000a1";
  const legacy = { slug: "legacy", label: "Old label", sortOrder: 42 };
  await seedRow(
    stack.db,
    statuses.table,
    { id, tenantId: SYSTEM_TENANT_ID, version: 1, ...legacy },
    { projectionOnly: "fixture plants a projection row without its event" },
  );
  const seedLabel = (label: string) => seed("status", [{ ...legacy, label }], "slug");
  expect(await seedLabel("New label")).toEqual([1, 0]);
  // From here on it has events like any other row.
  expect(await seedLabel("New label")).toEqual([0, 0]);
  expect(await seedLabel("Newest label")).toEqual([0, 1]);
  await rebuild("status");
  expect(await statuses.rows()).toMatchObject([{ id, ...legacy, label: "Newest label" }]);
});

describe("values are compared by content, not by how they are stored", () => {
  const layout = (columns: number) => ({
    slug: "main",
    settings: { columns, tags: ["a", "b"] },
  });
  const offer = (amount: number) => ({
    slug: "spring",
    price: { amount, currency: "EUR" },
    pickup: { at: "2026-04-15T09:00:00", tz: "Europe/Berlin" },
    validFrom: "2026-04-15T11:00:00.000+02:00",
  });
  test.each([
    { what: "JSON", entity: "layout" as const, before: layout(2), after: layout(3) },
    { what: "money and times", entity: "offer" as const, before: offer(1000), after: offer(1200) },
  ])("$what", async ({ entity, before, after }) => {
    expect(await seed(entity, [before])).toEqual([1, 0]);
    expect(await seed(entity, [before])).toEqual([0, 0]);
    expect(await stores[entity].rows()).toMatchObject([{ version: 1 }]);
    expect(await seed(entity, [after])).toEqual([0, 1]);
    expect(await stores[entity].rows()).toMatchObject([{ version: 2 }]);
  });
});

test("a date field is compared as text, so an unchanged seed updates nothing", async () => {
  const listed = [{ slug: "listed", listedOn: "2026-01-01" }];
  expect(await seed("offer", listed)).toEqual([1, 0]);
  expect(await seed("offer", listed)).toEqual([0, 0]);
});

test("a timestamp that is no ISO instant counts as changed instead of failing the boot", async () => {
  const dated = [{ slug: "dated", validFrom: "2026-01-01" }];
  expect(await seed("offer", dated)).toEqual([1, 0]);
  expect(await seed("offer", dated)).toEqual([0, 1]);
});
