// `derivedFields` are computed when a list is read: nothing is stored, and the time comes from the
// clock of the request.

import { expect, test } from "bun:test";
import {
  emptyStackBeforeEachTest,
  setupTestStackForSuite,
} from "@cosmicdrift/kumiko-testing/helpers";
import { plainText, requiredText } from "../db/__tests__/db-stage.ts";
import { selectMany } from "../db/query.ts";
import { buildEntityTable } from "../db/table-builder.ts";
import {
  createDerivedField,
  createEntity,
  createNumberField,
  defineFeature,
} from "../engine/index.ts";
import { entityOverHttp } from "./framework-stage.ts";

const gadgetEntity = createEntity({
  name: "gadget",
  table: "derived_gadgets",
  fields: {
    name: requiredText,
    priceCents: createNumberField({ required: true }),
    nickname: plainText,
    legacyName: plainText,
  },
  derivedFields: {
    displayName: createDerivedField({
      valueType: "text",
      sortable: true,
      sql: { kind: "coalesce", fields: ["nickname", "legacyName"] },
    }),
    grossCents: createDerivedField({
      valueType: "number",
      derive: (row) => Math.round(Number(row["priceCents"]) * 1.19),
    }),
    label: createDerivedField({
      valueType: "text",
      derive: (row) => `${String(row["name"])} (${String(row["priceCents"])})`,
    }),
    asOfStamp: createDerivedField({
      valueType: "text",
      derive: (_row, ctx) => ctx.asOf.toString(),
    }),
    // Reads a derived field: those from SQL are on the row before the computed ones.
    shownAs: createDerivedField({
      valueType: "text",
      derive: (row) => `[${String(row["displayName"])}]`,
    }),
  },
});
const access = { roles: ["Admin"] };
const feature = defineFeature("gadgetshop", (r) => {
  r.crud(gadgetEntity, { write: { access }, read: { access } });
});

let now = Temporal.Instant.from("2026-03-01T08:00:00Z");
const stack = setupTestStackForSuite(() => ({
  features: [feature],
  extraContext: { clock: { now: () => now } },
}));
emptyStackBeforeEachTest(stack);
const gadgets = entityOverHttp(stack, "gadgetshop", "gadget");
const sortedBy = async (payload: Record<string, unknown>) =>
  (await gadgets.list(undefined, payload)).rows;

test("a list computes them from the row, from each other and from the clock", async () => {
  await gadgets.create({ name: "Cable", priceCents: 1000, legacyName: "Alpha" });
  await gadgets.create({ name: "Hub", priceCents: 4200, nickname: "Zed", legacyName: "Old" });
  for (const asOfStamp of ["2026-03-01T08:00:00Z", "2027-01-02T03:04:05Z"]) {
    now = Temporal.Instant.from(asOfStamp);
    expect(await sortedBy({ sort: "name", sortDirection: "asc" })).toMatchObject([
      {
        name: "Cable",
        grossCents: 1190,
        label: "Cable (1000)",
        displayName: "Alpha",
        shownAs: "[Alpha]",
        asOfStamp,
      },
      {
        name: "Hub",
        grossCents: 4998,
        label: "Hub (4200)",
        displayName: "Zed",
        shownAs: "[Zed]",
        asOfStamp,
      },
    ]);
  }
});

test("a list sorts by one that SQL computes, empty values at the end of ascending", async () => {
  await gadgets.create({ name: "a", priceCents: 1, legacyName: "Alpha" });
  await gadgets.create({ name: "b", priceCents: 1, nickname: "Zed" });
  await gadgets.create({ name: "c", priceCents: 1 });
  await gadgets.create({ name: "d", priceCents: 1, legacyName: "Delta" });
  const ascending = await sortedBy({ sort: "displayName", sortDirection: "asc" });
  expect(ascending.map(({ name, displayName }) => [name, displayName])).toEqual([
    ["a", "Alpha"],
    ["d", "Delta"],
    ["b", "Zed"],
    ["c", null],
  ]);
  const descending = await sortedBy({ sort: "displayName", sortDirection: "desc" });
  expect(descending.map(({ name }) => name)).toEqual(["c", "b", "d", "a"]);
});

test("the stored row has none of them", async () => {
  await gadgets.create({ name: "Cable", priceCents: 1000 });
  const rows = await selectMany(stack.db, buildEntityTable(gadgetEntity));
  expect(rows).toMatchObject([{ name: "Cable", priceCents: 1000 }]);
  const stored = Object.keys(rows[0] ?? {});
  expect(stored.filter((column) => column in (gadgetEntity.derivedFields ?? {}))).toEqual([]);
});
