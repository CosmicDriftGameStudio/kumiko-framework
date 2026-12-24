import { describe, expect, test } from "bun:test";
import * as z from "zod";
import { booting, stubQuery, stubWrite } from "../../__tests__/boot-fixtures.ts";
import { type Loose, screenFrom } from "./_screen-fixtures.ts";

const TEXT = { type: "text" };
const FIELDS = { status: TEXT, note: TEXT, count: { type: "number" }, confirmName: TEXT };

/** Boots an actionForm over the query item:preview; every field is in the layout. */
const form = (screen: Loose, fields: Loose = FIELDS) =>
  booting("shop", (r) => {
    const row = z.object({ name: z.string(), qty: z.number(), kind: z.string() });
    const outputSchema = z.object({ count: z.number(), items: z.array(row) });
    const schema = z.object({ status: z.string().optional() });
    r.queryHandler(stubQuery("item:preview", { schema, outputSchema }));
    r.writeHandler(stubWrite("item:set-status", { schema: z.looseObject({}) }));
    r.screen(
      screenFrom({
        id: "set-status",
        type: "actionForm",
        handler: "shop:write:item:set-status",
        fields,
        layout: { sections: [{ title: "Status", fields: Object.keys(fields) }] },
        ...screen,
      }),
    );
  });

describe("actionForm preview", () => {
  const column = (field: string, rest: Loose = {}) => ({ field, label: "shop:col", ...rest });
  const FULL_PREVIEW = {
    query: "shop:query:item:preview",
    fields: ["status"],
    title: "shop:preview.title",
    facts: [{ field: "count", label: "shop:preview.count" }],
    list: { field: "items", columns: [column("name")] },
  };
  const preview = (rest: Loose = {}) => form({ preview: { ...FULL_PREVIEW, ...rest } });
  const list = (columns: Loose[], rest: Loose = {}) =>
    preview({ list: { field: "items", columns, ...rest } });
  const nameList = (rest: Loose) => list([column("name")], rest);
  const secondColumn = (rest: Loose) => list([column("name"), column("qty", rest)]);
  const selectColumn = (rest: Loose) => list([column("kind", rest)], { showHeader: false });
  const twoColumns = [column("name"), column("qty")];
  const threeColumns = [column("kind"), ...twoColumns];
  const footer = (cell: string) => ({
    footer: [{ label: "shop:preview.sum", cells: { [cell]: "count" } }],
  });
  const asList = (columns: Loose[], rest: Loose = {}) =>
    preview({ list: { field: "items", columns, ...rest }, display: "list" });
  const options = [{ value: "open", label: "shop:status.open", tone: "warn" }];
  const locked = (reasonI18nKey: string) => preview({ lockedWhileIncomplete: { reasonI18nKey } });
  const banner = (screen: string, rest: Loose = { bannerField: "banner" }) =>
    preview({ bannerAction: { screen, label: "shop:preview.open" }, ...rest });

  test.each<[string, () => void]>([
    ["a complete preview", preview()],
    ["a footer cell for a known column", list(twoColumns, footer("qty"))],
    [
      "hideZeroOnCard and emphasize on a later number column",
      secondColumn({ type: "number", hideZeroOnCard: true, emphasize: true }),
    ],
    ["display list with two columns", asList(twoColumns)],
    ["display list with three columns", asList(threeColumns)],
    ["placement alone", preview({ placement: "beforeFields" })],
    ["list emptyText as text", nameList({ emptyText: "shop:none", showHeader: false })],
    ["list emptyText false", nameList({ emptyText: false, showHeader: false })],
    ["a select column with options", selectColumn({ type: "select", options })],
    ["lockedWhileIncomplete with a reason key", locked("shop:preview.locked")],
    ["bannerAction targeting a registered screen", banner("set-status")],
  ])("accepts %s", (_name, boot) => {
    expect(boot).not.toThrow();
  });

  test.each<[RegExp, () => void]>([
    [/Screen "set-status" \(actionForm\) preview/, preview({ query: "shop:query:item:nope" })],
    [
      /sends field "owner".*Form fields: confirmName, count, note, status/,
      preview({ fields: ["status", "owner"] }),
    ],
    [/fact "count" needs label/, preview({ facts: [{ field: "count" }] })],
    [/list column "name" needs label/, list([{ field: "name" }])],
    [/list needs field .* and at least one column/, list([])],
    [
      /preview fact "total" is not present in query "shop:query:item:preview"'s outputSchema/,
      preview({ facts: [column("total")] }),
    ],
    [
      /preview list field "rows" is not present/,
      preview({ list: { ...FULL_PREVIEW.list, field: "rows" } }),
    ],
    [/preview list column "title" is not present/, list([column("title")])],
    [/neither facts nor list/, form({ preview: { query: FULL_PREVIEW.query } })],
    [/footer row "shop:preview.sum" has a cell for "nope"/, list(twoColumns, footer("nope"))],
    [
      /cell for "name", the first column, which holds the footer label/,
      list(twoColumns, footer("name")),
    ],
    [
      /hide-zero-on-card-type\].*only a zero number or money amount/,
      secondColumn({ hideZeroOnCard: true }),
    ],
    [/becomes the phone card title/, list([column("name", { emphasize: true })])],
    [
      /becomes the phone card title/,
      list([column("qty", { type: "number", hideZeroOnCard: true })]),
    ],
    [/action-form-preview\/list-display-columns/, asList([column("name")])],
    [/two columns \(name, value\) or three .* and no footer/, asList(twoColumns, footer("qty"))],
    [/it has 4 column\(s\)/, asList([...threeColumns, column("extra")])],
    [
      /placement "beforeFields" and section "main"/,
      preview({ placement: "beforeFields", section: "main" }),
    ],
    [/emptyText is an empty or whitespace-only string/, nameList({ emptyText: "" })],
    [/emptyText is an empty or whitespace-only string/, nameList({ emptyText: "  " })],
    [/needs at least one/, selectColumn({ type: "select" })],
    [/options belong to a select column/, selectColumn({ options })],
    [/lockedWhileIncomplete needs reasonI18nKey/, locked("")],
    [/bannerAction without bannerField/, banner("set-status", {})],
    [/preview\.bannerAction/, banner("nowhere")],
  ])("rejects %p", (message, boot) => {
    expect(boot).toThrow(message);
  });
});

describe("actionForm fieldLabels byField", () => {
  const kind = { type: "select", options: ["mail", "phone"] };
  const labelled = (label: Loose, fields: Loose = { kind, host: TEXT }) => {
    const host = { byField: "kind", keys: { mail: "shop:mail" }, otherwise: "shop:host", ...label };
    return form({ fieldLabels: { host } }, fields);
  };

  test("accepts any key for a text field and option keys for a select", () => {
    expect(labelled({ keys: { domain: "shop:domain" } }, { kind: TEXT, host: TEXT })).not.toThrow();
    expect(labelled({})).not.toThrow();
  });

  test.each<[RegExp, Loose]>([
    [/fieldLabels\.host byField names unknown field "nope"/, { byField: "nope" }],
    [/keys "mial", which is not an option of select field "kind"/, { keys: { mial: "shop:mail" } }],
    [/empty otherwise text/, { otherwise: "" }],
    [/maps value "mail" to an empty text/, { keys: { mail: "" } }],
  ])("rejects %p", (message, label) => {
    expect(labelled(label)).toThrow(message);
  });
});

describe("actionForm typeToConfirm", () => {
  const typed = (inputField: string) => ({ field: "status", inputField });

  test.each<[string, unknown]>([
    ["a fixed text", "DELETE"],
    ["an existing field", { field: "status" }],
    ["an existing text inputField", typed("confirmName")],
  ])("accepts %s", (_name, typeToConfirm) => {
    expect(form({ typeToConfirm })).not.toThrow();
  });

  test.each<[RegExp, unknown]>([
    [/typeToConfirm is an empty or whitespace-only string/, ""],
    [/typeToConfirm is an empty or whitespace-only string/, "   "],
    [
      /typeToConfirm names field "nope".*Form fields: confirmName, count, note, status/,
      { field: "nope" },
    ],
    [/typeToConfirm names field "count" of type "number"/, { field: "count" }],
    [/inputField "count" has type "number"/, typed("count")],
    [/inputField "nope" is not a field of the form/, typed("nope")],
    // The value would confirm itself.
    [/uses "status" as field and as inputField/, typed("status")],
  ])("rejects %p", (message, typeToConfirm) => {
    expect(form({ typeToConfirm })).toThrow(message);
  });

  test.each<[string, unknown[]]>([
    ["absent", ["status"]],
    ["read-only", ["status", { field: "confirmName", readOnly: true }]],
    ["hidden", ["status", { field: "confirmName", visible: false }]],
  ])("rejects an inputField that is %s in the layout", (_name, fields) => {
    const layout = { sections: [{ title: "Status", fields }] };
    expect(form({ typeToConfirm: typed("confirmName"), layout })).toThrow(
      /inputField "confirmName" is not shown as an editable field/,
    );
  });
});
