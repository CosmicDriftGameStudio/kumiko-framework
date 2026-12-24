import { describe, expect, test } from "bun:test";
import * as z from "zod";
import { booting, stubQuery, stubWrite, textEntity } from "../../__tests__/boot-fixtures.ts";
import { MAX_BULK_SELECTION } from "../../types/screen.ts";
import { type Loose, recordOf, registerWrites, rowsOf, screenFrom } from "./_screen-fixtures.ts";

type ScreenKind = "entityList" | "projectionList" | "relatedList";
const KINDS: ScreenKind[] = ["entityList", "projectionList", "relatedList"];

const unbounded = z.array(z.string());
const bounded = unbounded.max(MAX_BULK_SELECTION);
const name = z.string();
const rename = z.object({ ids: bounded, name });
const renameUnbounded = z.object({ ids: unbounded, name });

const COUNT_LIST = { type: "multiSelect", options: [], display: "count" };
const TEXT = { type: "text" };
const renameForm = {
  id: "item-bulk-rename",
  type: "actionForm",
  handler: "shop:write:item:bulk-rename",
  fields: {
    ids: COUNT_LIST,
    plainIds: { type: "multiSelect", options: ["a"] },
    name: TEXT,
    secret: { ...COUNT_LIST, sensitive: true },
    hidden: COUNT_LIST,
  },
  layout: { sections: [{ title: "Rename", fields: ["ids", "plainIds", "name", "secret"] }] },
};
const rowActions = [
  { id: "archive", label: "Archive", handler: "shop:write:item:archive" },
  { kind: "navigate", id: "open", label: "Open", screen: "items" },
  { kind: "drawer", id: "rename", label: "Rename", screen: "item-bulk-rename" },
  { kind: "clientAction", id: "copy", label: "Copy", action: "shop:copy-item" },
];

/** Boots a `kind` list with `bulkActions`; `schema` is the input of the form's write handler. */
function bulkBoot(
  bulkActions: unknown,
  kind: ScreenKind = "entityList",
  schema: z.ZodType = rename,
) {
  const list = { columns: ["name"], rowActions, bulkActions };
  const query = "shop:query:item:rows";
  const section = { kind: "relatedList", title: "Rows", query, ...list };
  const screens: Record<ScreenKind, Loose> = {
    entityList: { type: "entityList", entity: "item", ...list },
    projectionList: { type: "projectionList", query, ...list },
    relatedList: { type: "projectionDetail", query, layout: { sections: [section] } },
  };
  return booting("shop", (r) => {
    r.entity(textEntity("item", ["name"]));
    r.queryHandler(stubQuery("item:rows", { outputSchema: rowsOf("id", "name") }));
    // A download answers with one record, not with a page of rows; boot must not take it for a list.
    const outputSchema = recordOf("fileName", "url");
    r.queryHandler(stubQuery("item:zip", { schema: z.object({ ids: bounded }), outputSchema }));
    r.queryHandler(
      stubQuery("item:zip-unbounded", { schema: z.object({ ids: unbounded }), outputSchema }),
    );
    registerWrites(r, "item:archive");
    r.writeHandler(stubWrite("item:bulk-rename", { schema }));
    r.screen(screenFrom(renameForm));
    r.screen(screenFrom({ id: "items", type: "entityList", entity: "item", columns: ["name"] }));
    r.screen(screenFrom({ id: "shown", ...screens[kind] }));
  });
}

const archive = { id: "archive", rowAction: "archive" };
const zip = { kind: "download", id: "zip", label: "shop.zip", query: "shop:query:item:zip" };
const download = (rest: Loose) => bulkBoot([{ ...zip, ...rest }]);
const renameAll = {
  id: "rename-all",
  label: "shop.rename-all",
  screen: "item-bulk-rename",
  idsField: "ids",
};
const form = (rest: Loose) => bulkBoot([{ ...renameAll, ...rest }]);
const visible = { field: "name", eq: "draft" };

describe("list bulkActions", () => {
  describe.each(KINDS)("on a %s", (kind) => {
    test.each<[string, Loose[]]>([
      ["a bulk action on a writeHandler row action", [{ ...archive, confirm: "x" }]],
      ["a download over a bounded ids query", [zip]],
      ["a form action next to a row action", [archive, { ...renameAll, icon: "edit" }]],
      ["visible on a form action", [{ ...renameAll, visible }]],
    ])("accepts %s", (_name, bulkActions) => {
      expect(bulkBoot(bulkActions, kind)).not.toThrow();
    });

    test("rejects an unknown rowAction and lists the declared ones", () => {
      expect(bulkBoot([{ ...archive, rowAction: "nope" }], kind)).toThrow(
        /bulk action "archive" points at rowAction "nope", which is not declared in rowActions\. Declared row actions: archive, open, rename, copy/,
      );
    });
  });

  test.each<[RegExp, () => void]>([
    [
      /rowAction "open" of kind "navigate"\. Bulk actions run one server write per row/,
      bulkBoot([{ id: "bulk", rowAction: "open" }]),
    ],
    [
      /rowAction "rename" of kind "drawer"\. Bulk actions run one server write per row/,
      bulkBoot([{ id: "bulk", rowAction: "rename" }]),
    ],
    [
      /rowAction "copy" of kind "clientAction"\. Bulk actions run one server write per row/,
      bulkBoot([{ id: "bulk", rowAction: "copy" }]),
    ],
    [/bulkActions must be a non-empty array/, bulkBoot([], "projectionList")],
    [
      /unknown key\(s\) "icon"\. Allowed keys: id, rowAction, confirm/,
      bulkBoot([{ ...archive, icon: 1 }]),
    ],
    [/declares bulk action "archive" twice/, bulkBoot([archive, archive])],
    [
      /bulk action id "Archive All" must be a kebab-case string/,
      bulkBoot([{ ...archive, id: "Archive All" }]),
    ],
  ])("rejects %p", (message, boot) => {
    expect(boot).toThrow(message);
  });

  test.each<[RegExp, () => void]>([
    [/does not bound "ids"/, download({ query: "shop:query:item:zip-unbounded" })],
    [/not a registered query-handler/, download({ query: "shop:query:item:ghost" })],
    [/needs query/, download({ query: undefined })],
  ])("rejects a download: %p", (message, boot) => {
    expect(boot).toThrow(message);
  });

  test.each<[RegExp, () => void]>([
    [
      /bulkAction "rename-all" visible\.field references unknown field "nmae"/,
      form({ visible: { field: "nmae", eq: "draft" } }),
    ],
    [
      /bulk action "rename-all" has a visible that is no field condition/,
      form({ visible: "draft" }),
    ],
    [
      /bulk action "rename-all" visible has an "all" condition with 1 entries/,
      form({ visible: { all: [visible] } }),
    ],
    [
      /bulk action "rename-all" opens screen "nope", which does not resolve/,
      form({ screen: "nope" }),
    ],
    [
      /opens screen "items", a "entityList" screen\. Point screen at an actionForm/,
      form({ screen: "items" }),
    ],
    [/needs label/, form({ label: undefined })],
    [/needs idsField/, form({ idsField: undefined })],
    [
      /idsField "nope", which form "item-bulk-rename" does not declare\. Form fields: hidden, ids, name, plainIds, secret\./,
      form({ idsField: "nope" }),
    ],
    [/is not a list field\. Declare it .* display: "count"/, form({ idsField: "name" })],
    [/is not a list field\. Declare it .* display: "count"/, form({ idsField: "plainIds" })],
    [/marks sensitive or leaves out of its layout/, form({ idsField: "hidden" })],
    [/marks sensitive or leaves out of its layout/, form({ idsField: "secret" })],
    [
      /opens a form screen and has no confirm dialog, so typeToConfirm has no effect/,
      form({ typeToConfirm: { value: "DELETE" } }),
    ],
    [
      /unknown key\(s\) "rowAction"\. Allowed keys: id, label, icon, intent, screen, idsField/,
      form({ rowAction: "archive" }),
    ],
  ])("rejects a form action: %p", (message, boot) => {
    expect(boot).toThrow(message);
  });
});

describe("the handler of a bulk form has to bound the ids to MAX_BULK_SELECTION", () => {
  const formWith = (schema: z.ZodType) => bulkBoot([renameAll], "entityList", schema);
  const ids = (idsSchema: z.ZodType) => formWith(z.object({ ids: idsSchema, name }));

  test.each<[string, () => void]>([
    ["max", ids(bounded)],
    ["optional", ids(bounded.optional())],
    ["length", ids(unbounded.length(MAX_BULK_SELECTION))],
    ["pipe", ids(unbounded.pipe(bounded))],
    ["union", formWith(z.union([rename, rename.extend({ extra: name })]))],
    ["transform", formWith(rename.transform((value) => ({ ...value, name: value.name.trim() })))],
    ["preprocess", formWith(z.preprocess((value) => value, rename))],
  ])("accepts a bound through %s", (_name, boot) => {
    expect(boot).not.toThrow();
  });

  test.each<[string, () => void]>([
    ["no max", ids(unbounded)],
    ["a max above the limit", ids(unbounded.max(MAX_BULK_SELECTION + 1))],
    ["optional without max", ids(unbounded.optional())],
    ["no ids at all", formWith(z.object({ name }))],
    ["a pipe behind a transform", ids(unbounded.transform((value) => value).pipe(bounded))],
  ])("rejects %s", (_name, boot) => {
    expect(boot).toThrow(
      /sends the selected ids in "ids" to handler "shop:write:item:bulk-rename".*z\.array\(\.\.\.\)\.max\(MAX_BULK_SELECTION\)/,
    );
  });

  const kindA = rename.extend({ kind: z.literal("a") });
  const kindB = z.object({ kind: z.literal("b"), name });
  test.each<[RegExp, () => void]>([
    [
      /does not bound that field.*in every union option/,
      formWith(z.union([rename, renameUnbounded])),
    ],
    [
      /does not bound that field.*in every union option/,
      formWith(z.discriminatedUnion("kind", [kindA, kindB])),
    ],
    // A bound that cannot be read is rejected instead of skipped.
    [/bound\s+on that field cannot be read/, formWith(z.union([rename, z.string()]))],
    [/does not bound that field/, formWith(renameUnbounded.transform((value) => value))],
  ])("rejects %p", (message, boot) => {
    expect(boot).toThrow(message);
  });
});
