import { describe, expect, test } from "bun:test";
import * as z from "zod";
import { booting, stubQuery } from "../../__tests__/boot-fixtures.ts";
import {
  createEntity,
  createLocatedTimestampField,
  createNumberField,
  createTimestampField,
} from "../../factories.ts";
import { type Loose, screenFrom } from "./_screen-fixtures.ts";

type ScreenKind = "entityList" | "projectionList" | "relatedList";
const KINDS: ScreenKind[] = ["entityList", "projectionList", "relatedList"];

const sortable = { personal: false, reason: "test_fixture", sortable: true } as const;
const row = z.object({ id: z.string(), amount: z.number(), seenAt: z.string() });
const outputSchema = z.object({ rows: z.array(row), nextCursor: z.string().nullable() });

/** Boots a `kind` list with the one column `field`. */
function column(kind: ScreenKind, field: string, dateOnlyAfterDays: number, rest: Loose = {}) {
  const columns = [{ field, dateOnlyAfterDays, ...rest }];
  const query = "shop:query:item:rows";
  const section = { kind: "relatedList", title: "Rows", query, entity: "item", columns };
  const defaultSort = { field, direction: "desc" };
  const screens: Record<ScreenKind, Loose> = {
    entityList: { type: "entityList", entity: "item", columns, defaultSort },
    projectionList: { type: "projectionList", query, columns },
    relatedList: { type: "projectionDetail", query, layout: { sections: [section] } },
  };
  return booting("shop", (r) => {
    const fields = {
      amount: createNumberField(sortable),
      pickupAt: createLocatedTimestampField(sortable),
      seenAt: createTimestampField(sortable),
    };
    r.entity(createEntity({ name: "item", fields }));
    r.queryHandler(stubQuery("item:rows", { outputSchema }));
    r.screen(screenFrom({ id: "shown", ...screens[kind] }));
  });
}

describe("column dateOnlyAfterDays", () => {
  test.each<[string, () => void]>([
    ["an entityList timestamp column", column("entityList", "seenAt", 30)],
    ["an entityList locatedTimestamp column", column("entityList", "pickupAt", 30)],
    ["a relatedList timestamp column of the entity", column("relatedList", "seenAt", 30)],
    [
      "a relativeTime number column",
      column("entityList", "amount", 30, { renderer: { format: "relativeTime" } }),
    ],
    ["a projectionList column without type information", column("projectionList", "seenAt", 30)],
  ])("accepts %s", (_name, boot) => {
    expect(boot).not.toThrow();
  });

  test.each<[string, () => void]>([
    ["entityList", column("entityList", "amount", 30)],
    ["relatedList", column("relatedList", "amount", 30)],
    [
      "projectionList with valueType",
      column("projectionList", "amount", 30, { valueType: "number" }),
    ],
  ])("rejects a number column of a %s", (_name, boot) => {
    expect(boot).toThrow(/column "amount" sets dateOnlyAfterDays on a number column/);
  });

  test.each(KINDS)("%s: rejects a negative and a fractional value", (kind) => {
    expect(column(kind, "seenAt", -1)).toThrow(
      /dateOnlyAfterDays to -1, which is not a non-negative whole number/,
    );
    expect(column(kind, "seenAt", 1.5)).toThrow(
      /dateOnlyAfterDays to 1\.5, which is not a non-negative whole number/,
    );
  });
});
