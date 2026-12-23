import { describe, expect, test } from "bun:test";
import * as z from "zod";
import { stubWrite, validateBoot } from "../../__tests__/boot-fixtures.ts";
import { defineFeature } from "../../define-feature.ts";

const OPEN_TO_ALL = { openToAll: { reason: "test handler callable by any signed-in test user" } };

// The screens are deliberately untyped: the boot validator is the net for JS and agent features.
function featureWithPreview(preview: unknown) {
  return defineFeature("shop", (r) => {
    r.queryHandler({
      name: "item:preview",
      schema: z.object({ status: z.string().optional() }),
      handler: async () => ({ count: 0, items: [] }),
      outputSchema: z.object({
        count: z.number(),
        items: z.array(z.object({ name: z.string(), qty: z.number(), kind: z.string() })),
      }),
      access: OPEN_TO_ALL,
    });
    r.writeHandler(
      stubWrite("item:set-status", {
        schema: z.object({ status: z.string(), note: z.string().optional() }),
        access: OPEN_TO_ALL,
      }),
    );
    r.screen({
      id: "set-status",
      type: "actionForm",
      handler: "shop:write:item:set-status",
      fields: { status: { type: "text" }, note: { type: "text" } },
      layout: { sections: [{ title: "Status", fields: ["status", "note"] }] },
      preview,
    } as never);
  });
}

const column = (field: string, rest: Record<string, unknown> = {}) => ({
  field,
  label: `shop:preview.${field}`,
  ...rest,
});
const FULL_PREVIEW = {
  query: "shop:query:item:preview",
  fields: ["status"],
  title: "shop:preview.title",
  facts: [{ field: "count", label: "shop:preview.count" }],
  list: { field: "items", columns: [column("name")] },
};
const listOf = (columns: unknown[], rest: Record<string, unknown> = {}) => ({
  ...FULL_PREVIEW,
  list: { field: "items", columns, ...rest },
});
const preview = (rest: Record<string, unknown>) => ({ ...FULL_PREVIEW, ...rest });
const footer = (cells: Record<string, string>) =>
  listOf([column("name"), column("qty")], { footer: [{ label: "shop:preview.sum", cells }] });
const listWith = (second: Record<string, unknown>) =>
  listOf([column("name"), column("qty", second)]);
const twoColumns = [column("name"), column("qty")];
const threeColumns = [column("kind"), ...twoColumns];
const listDisplay = (columns: unknown[], rest: Record<string, unknown> = {}) => ({
  ...listOf(columns, rest),
  display: "list",
});
const nameList = (rest: Record<string, unknown>) => listOf([column("name")], rest);
const selectColumn = (rest: Record<string, unknown>) =>
  listOf([column("kind", rest)], { showHeader: false });
const STATUS_OPTIONS = [{ value: "open", label: "shop:status.open", tone: "warn" }];
const lockedWith = (reasonI18nKey: string) => preview({ lockedWhileIncomplete: { reasonI18nKey } });
const bannerTo = (screen: string) =>
  preview({ bannerField: "banner", bannerAction: { screen, label: "shop:preview.open" } });

describe("actionForm preview", () => {
  test.each<[string, unknown]>([
    ["a complete preview", FULL_PREVIEW],
    ["a footer cell for a known column", footer({ qty: "count" })],
    [
      "hideZeroOnCard and emphasize on a later number column",
      listWith({ type: "number", hideZeroOnCard: true, emphasize: true }),
    ],
    ["display list with a two-column list", listDisplay(twoColumns)],
    ["display list with a three-column list", listDisplay(threeColumns)],
    ["placement alone", preview({ placement: "beforeFields" })],
    ["list emptyText as text", nameList({ emptyText: "shop:preview.none", showHeader: false })],
    ["list emptyText false", nameList({ emptyText: false, showHeader: false })],
    ["a select column with options", selectColumn({ type: "select", options: STATUS_OPTIONS })],
    ["lockedWhileIncomplete with a reason key", lockedWith("shop:preview.locked")],
    ["bannerAction targeting a registered screen", bannerTo("set-status")],
  ])("passes: %s", (_name, value) => {
    expect(() => validateBoot([featureWithPreview(value)])).not.toThrow();
  });

  test.each<[string, unknown, RegExp]>([
    [
      "an unknown query",
      preview({ query: "shop:query:item:nope" }),
      /Screen "set-status" \(actionForm\) preview/,
    ],
    [
      "a sent field the form does not declare",
      preview({ fields: ["status", "owner"] }),
      /sends field "owner".*Form fields: note, status/,
    ],
    [
      "a fact without a label",
      preview({ facts: [{ field: "count" }] }),
      /fact "count" needs label/,
    ],
    [
      "a list column without a label",
      listOf([{ field: "name" }]),
      /list column "name" needs label/,
    ],
    ["a list without columns", listOf([]), /list needs field .* and at least one column/],
    [
      "a fact missing from the outputSchema",
      preview({ facts: [{ field: "total", label: "shop:preview.count" }] }),
      /preview fact "total" is not present in query "shop:query:item:preview"'s outputSchema/,
    ],
    [
      "a list field missing from the outputSchema",
      preview({ list: { ...FULL_PREVIEW.list, field: "rows" } }),
      /preview list field "rows" is not present/,
    ],
    [
      "a column missing from the outputSchema",
      listOf([{ field: "title", label: "shop:preview.name" }]),
      /preview list column "title" is not present/,
    ],
    ["shows nothing", { query: "shop:query:item:preview" }, /neither facts nor list/],
    [
      "a footer cell for a column the list lacks",
      footer({ nope: "count" }),
      /footer row "shop:preview.sum" has a cell for "nope"/,
    ],
    // The renderer shows the footer label in the first column.
    [
      "a footer cell for the first column",
      footer({ name: "count" }),
      /cell for "name", the first column, which holds the footer label/,
    ],
    [
      "hideZeroOnCard on a text column",
      listWith({ hideZeroOnCard: true }),
      /action-form-preview\/hide-zero-on-card-type|only a zero number or money amount/,
    ],
    [
      "emphasize on the card title column",
      listOf([column("name", { emphasize: true })]),
      /becomes the phone card title/,
    ],
    [
      "hideZeroOnCard on a number title column",
      listOf([column("qty", { type: "number", hideZeroOnCard: true })]),
      /becomes the phone card title/,
    ],
    [
      "display list with one column",
      preview({ display: "list" }),
      /action-form-preview\/list-display-columns|exactly two columns/,
    ],
    [
      "display list with a footer",
      listDisplay(twoColumns, {
        footer: [{ label: "shop:preview.sum", cells: { qty: "count" } }],
      }),
      /two columns \(name, value\) or three .* and no footer/,
    ],
    [
      "display list with four columns",
      listDisplay([...threeColumns, column("extra")]),
      /it has 4 column\(s\)/,
    ],
    [
      "placement together with section",
      preview({ placement: "beforeFields", section: "main" }),
      /placement "beforeFields" and section "main"/,
    ],
    [
      "an empty emptyText",
      nameList({ emptyText: "" }),
      /emptyText is an empty or whitespace-only string/,
    ],
    [
      "a whitespace emptyText",
      nameList({ emptyText: "  " }),
      /emptyText is an empty or whitespace-only string/,
    ],
    ["a select column without options", selectColumn({ type: "select" }), /needs at least one/],
    [
      "options on a non-select column",
      selectColumn({ options: STATUS_OPTIONS }),
      /options belong to a select column/,
    ],
    [
      "lockedWhileIncomplete without a reason key",
      lockedWith(""),
      /lockedWhileIncomplete needs reasonI18nKey/,
    ],
    [
      "bannerAction without bannerField",
      preview({ bannerAction: { screen: "set-status", label: "shop:preview.open" } }),
      /bannerAction without bannerField/,
    ],
    ["bannerAction to an unregistered screen", bannerTo("nowhere"), /preview\.bannerAction/],
  ])("rejects: %s", (_name, value, error) => {
    expect(() => validateBoot([featureWithPreview(value)])).toThrow(error);
  });
});

function featureWithHostForm(kind: unknown, hostLabel: unknown) {
  return defineFeature("shop", (r) => {
    r.writeHandler(
      stubWrite("item:set-status", {
        schema: z.object({ kind: z.string(), host: z.string() }),
        access: OPEN_TO_ALL,
      }),
    );
    r.screen({
      id: "set-host",
      type: "actionForm",
      handler: "shop:write:item:set-status",
      fields: { kind, host: { type: "text" } },
      fieldLabels: { host: hostLabel },
      layout: { sections: [{ title: "Host", fields: ["kind", "host"] }] },
    } as never);
  });
}

describe("actionForm fieldLabels byField", () => {
  const labelledBy = (byField: string) =>
    featureWithHostForm(
      { type: "text" },
      { byField, keys: { domain: "shop:host.domain" }, otherwise: "shop:host" },
    );

  test("a byField naming a form field passes", () => {
    expect(() => validateBoot([labelledBy("kind")])).not.toThrow();
  });

  test("an unknown byField is rejected", () => {
    expect(() => validateBoot([labelledBy("nope")])).toThrow(
      /fieldLabels\.host byField names unknown field "nope"/,
    );
  });
});

describe("actionForm fieldLabels byField keys and texts", () => {
  const withRef = (keys: Record<string, string>, otherwise = "shop:host") =>
    featureWithHostForm(
      { type: "select", options: ["mail", "phone"] },
      { byField: "kind", keys, otherwise },
    );

  test("keys that are options of the select pass", () => {
    expect(() => validateBoot([withRef({ mail: "shop:host.mail" })])).not.toThrow();
  });

  test.each<[string, ReturnType<typeof withRef>, RegExp]>([
    [
      "a misspelled option key",
      withRef({ mial: "shop:host.mail" }),
      /keys "mial", which is not an option of select field "kind"/,
    ],
    ["an empty otherwise text", withRef({ mail: "shop:host.mail" }, ""), /empty otherwise text/],
    ["an empty key text", withRef({ mail: "" }), /maps value "mail" to an empty text/],
  ])("%s is rejected", (_name, feature, error) => {
    expect(() => validateBoot([feature])).toThrow(error);
  });
});

describe("actionForm typeToConfirm", () => {
  function featureWithTypeToConfirm(
    typeToConfirm: unknown,
    layoutFields: readonly unknown[] = ["status", "count", "confirmName"],
  ) {
    return defineFeature("shop", (r) => {
      r.writeHandler(
        stubWrite("item:set-status", {
          schema: z.object({ status: z.string() }),
          access: OPEN_TO_ALL,
        }),
      );
      r.screen({
        id: "set-status",
        type: "actionForm",
        handler: "shop:write:item:set-status",
        fields: {
          status: { type: "text" },
          count: { type: "number" },
          confirmName: { type: "text" },
        },
        layout: { sections: [{ title: "Status", fields: layoutFields }] },
        typeToConfirm,
      } as never);
    });
  }

  test.each<[string, unknown]>([
    ["a fixed text", "DELETE"],
    ["an existing field", { field: "status" }],
    ["an existing text inputField", { field: "status", inputField: "confirmName" }],
  ])("%s passes", (_name, typeToConfirm) => {
    expect(() => validateBoot([featureWithTypeToConfirm(typeToConfirm)])).not.toThrow();
  });

  test.each<[string, unknown, RegExp]>([
    ["an empty text", "", /typeToConfirm is an empty or whitespace-only string/],
    ["a whitespace-only text", "   ", /typeToConfirm is an empty or whitespace-only string/],
    [
      "an unknown field",
      { field: "nope" },
      /typeToConfirm names field "nope".*Form fields: confirmName, count, status/,
    ],
    [
      "a field that is not text",
      { field: "count" },
      /typeToConfirm names field "count" of type "number"/,
    ],
    [
      "a non-text inputField",
      { field: "status", inputField: "count" },
      /inputField "count" has type "number"/,
    ],
    [
      "an unknown inputField",
      { field: "status", inputField: "nope" },
      /inputField "nope" is not a field of the form/,
    ],
    // The value would confirm itself.
    [
      "inputField equal to field",
      { field: "status", inputField: "status" },
      /uses "status" as field and as inputField/,
    ],
  ])("%s is rejected", (_name, typeToConfirm, error) => {
    expect(() => validateBoot([featureWithTypeToConfirm(typeToConfirm)])).toThrow(error);
  });

  test.each<[string, unknown[]]>([
    ["absent", ["status", "count"]],
    ["read-only", ["status", { field: "confirmName", readOnly: true }]],
    ["hidden", ["status", { field: "confirmName", visible: false }]],
  ])("an inputField that is %s in the layout is rejected", (_name, layoutFields) => {
    const typeToConfirm = { field: "status", inputField: "confirmName" };
    expect(() => validateBoot([featureWithTypeToConfirm(typeToConfirm, layoutFields)])).toThrow(
      /inputField "confirmName" is not shown as an editable field/,
    );
  });
});
