// Boot rules of the `table` block and of the column options that depend on it.
import { describe, expect, test } from "bun:test";
import * as z from "zod";
import { booting, stubQuery, textEntity } from "../../__tests__/boot-fixtures.ts";
import { type Loose, rowsOf, screenFrom } from "./_screen-fixtures.ts";

const query = "shop:query:item:rows";
const shop = (screen: Loose) =>
  booting("shop", (r) => {
    r.entity(textEntity("item", ["name"]));
    const filter = z.object({ field: z.string(), op: z.literal("in"), value: z.unknown() });
    const schema = z.object({ filters: z.array(filter).optional() });
    r.queryHandler(stubQuery("item:rows", { schema, outputSchema: rowsOf("id", "name") }));
    r.screen(screenFrom(screen));
  });

const entityList = (rest: Loose) =>
  shop({ id: "item-list", type: "entityList", entity: "item", columns: ["name"], ...rest });
const projectionList = (rest: Loose) =>
  shop({ id: "item-rows", type: "projectionList", query, columns: ["name"], ...rest });
const relatedList = (rest: Loose) => {
  const section = { kind: "relatedList", title: "Rows", query, columns: ["name"], ...rest };
  const layout = { sections: [section] };
  return shop({ id: "item-detail", type: "projectionDetail", query, layout });
};
const LIST_SCREENS = [
  ["entityList", entityList],
  ["projectionList", projectionList],
] as const;

const hiddenId = { columns: ["name", { field: "id", hidden: true }] };
const pinnedName = { columns: [{ field: "name", pinned: "left" }] };
const sized = (options: Loose, table: Loose = { resizing: true }) => ({
  table,
  columns: [{ field: "name", ...options }],
});
const notAWidth = /column "name" has width .* must be a finite number of pixels greater than 0/;

describe.each([...LIST_SCREENS, ["relatedList", relatedList]] as const)(
  "table of a %s",
  (_kind, list) => {
    test.each<[string, Loose]>(
      Object.entries({
        "rememberState, columnPicker, density and a hidden column": {
          ...hiddenId,
          table: {
            rememberState: true,
            columnPicker: true,
            density: { default: "compact", userChoice: true },
          },
        },
        "frame card": { table: { frame: "card" } },
        "pinning, resizing and compactHeader": {
          table: { pinning: true, resizing: true, compactHeader: true },
          columns: [
            { field: "name", pinned: "left", width: 240, minWidth: 120 },
            { field: "id", pinned: "right", width: 100 },
          ],
        },
      }),
    )("accepts %s", (_name, rest) => {
      expect(list(rest)).not.toThrow();
    });

    test.each<[RegExp, Loose]>([
      [
        /unknown key\(s\) "rememberStatee"\. Allowed keys: rememberState, columnPicker, density/,
        { table: { rememberStatee: true } },
      ],
      [/table must be an object/, { table: true }],
      [/table\.rememberState must be a boolean/, { table: { rememberState: "yes" } }],
      [/table\.pinning must be a boolean/, { table: { pinning: "yes" } }],
      [/table\.resizing must be a boolean/, { table: { resizing: "yes" } }],
      [/table\.compactHeader must be a boolean/, { table: { compactHeader: "yes" } }],
      [/table\.frame is "panel" — must be one of "card"/, { table: { frame: "panel" } }],
      [
        /table\.density\.default is "tight" — must be one of "comfortable", "compact", "relaxed"/,
        { table: { density: { default: "tight" } } },
      ],
      [
        /table\.density has unknown key\(s\) "size"\. Allowed keys: default, userChoice/,
        { table: { density: { size: 1 } } },
      ],
      [/table\.density is empty/, { table: { density: {} } }],
      [/table\.density\.userChoice must be a boolean/, { table: { density: { userChoice: 1 } } }],
      [/column "id" is hidden but table\.columnPicker is not enabled/, hiddenId],
      [
        /column "id" is hidden but table\.columnPicker is not enabled/,
        { ...hiddenId, table: { rememberState: true } },
      ],
      [/hides every column/, sized({ hidden: true }, { columnPicker: true })],
      [
        /column "name" has a non-boolean "hidden"/,
        sized({ hidden: "yes" }, { columnPicker: true }),
      ],
      [
        /column "name" has pinned "top" — must be one of "left", "right"/,
        sized({ pinned: "top" }, { pinning: true }),
      ],
      [/column "name" is pinned but table\.pinning is not enabled/, pinnedName],
      [
        /column "name" is pinned but table\.pinning is not enabled/,
        { ...pinnedName, table: { resizing: true } },
      ],
      [notAWidth, sized({ width: -5 })],
      [notAWidth, sized({ width: 0 })],
      [notAWidth, sized({ width: Number.NaN })],
      [notAWidth, sized({ width: Number.POSITIVE_INFINITY })],
      [notAWidth, sized({ width: "120" })],
      [/column "name" has width 2001 .* at most 2000/, sized({ width: 2001 })],
      [/column "name" has minWidth 2001 .* at most 2000/, sized({ minWidth: 2001 })],
      [/column "name" has minWidth 0/, sized({ minWidth: 0 })],
      [
        /column "name" has minWidth 200 greater than width 100/,
        sized({ width: 100, minWidth: 200 }),
      ],
      [
        /column "name" sets width but table\.resizing is not enabled/,
        sized({ width: 100 }, { pinning: true }),
      ],
      [
        /column "name" sets minWidth but table\.resizing is not enabled/,
        sized({ minWidth: 100 }, { pinning: true }),
      ],
    ])("rejects %p", (message, rest) => {
      expect(list(rest)).toThrow(message);
    });
  },
);

describe("a hidden column needs no columnPicker", () => {
  const options = [{ value: "a", label: "A" }];
  const facets = [{ field: "id", type: "select", label: "shop:filter.id", options }];

  test.each<[string, () => void]>([
    ["when it backs a facet of a projectionList", projectionList({ ...hiddenId, facets })],
    ["when it backs a facet of a relatedList", relatedList({ ...hiddenId, facets })],
    [
      "when it feeds headerProgress of a relatedList",
      relatedList({ ...hiddenId, headerProgress: { field: "id", equals: "a" } }),
    ],
  ])("%s", (_name, boot) => {
    expect(boot).not.toThrow();
  });
});

test("an expandableRow rejects a table block that slipped past the types", () => {
  const rows = { kind: "relatedList", title: "Rows", query, columns: ["name"] };
  expect(entityList({ expandableRow: { ...rows, table: { columnPicker: true } } })).toThrow(
    /expandableRow.*supports only table\.grouping, not table\.columnPicker/,
  );
});

describe.each(LIST_SCREENS)("table.export of a %s", (_kind, list) => {
  const exporting = (block: unknown) => list({ table: { export: block } });

  test.each([{ xlsx: true, maxRows: 500 }, { xlsx: true }])("accepts %p", (block) => {
    expect(exporting(block)).not.toThrow();
  });

  test.each<[RegExp, unknown]>([
    [/table\.export\.maxRows is .* must be an integer >= 1/, { xlsx: true, maxRows: 0 }],
    [/table\.export\.maxRows is .* must be an integer >= 1/, { xlsx: true, maxRows: -1 }],
    [/must be an integer >= 1/, { xlsx: true, maxRows: 2.5 }],
    [/must be at most 100000/, { xlsx: true, maxRows: 100001 }],
    [
      /table\.export has unknown key\(s\) "csv"\. Allowed keys: xlsx, maxRows/,
      { xlsx: true, csv: true },
    ],
    [/table\.export\.xlsx must be true/, { xlsx: false }],
    [/table\.export must be an object/, true],
  ])("rejects %p for %p", (message, block) => {
    expect(exporting(block)).toThrow(message);
  });
});

test("a relatedList has no table.export", () => {
  expect(relatedList({ table: { export: { xlsx: true } } })).toThrow(
    /export is only available on entityList and projectionList screens/,
  );
});
