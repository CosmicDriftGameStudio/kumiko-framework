import { describe, expect, test } from "bun:test";
import * as z from "zod";
import { booting, ruleIdsOf, stubQuery, validateBoot } from "../../__tests__/boot-fixtures.ts";
import { defineFeature } from "../../define-feature.ts";
import { type Loose, registerQueries, screenFrom } from "./_screen-fixtures.ts";

const query = "shop:query:order:now";
const orders = { id: "orders", type: "projectionList", query, columns: ["number"] };
const detail = (feature: string, id: string, rest: Loose = {}) => ({
  id,
  type: "projectionDetail",
  query: `${feature}:query:order:detail`,
  idParam: "id",
  layout: { sections: [{ id: "main", title: "Main", fields: ["number"] }] },
  ...rest,
});
const overview = (panel: Loose, rest: Loose = {}) => ({
  id: "overview",
  type: "dashboard",
  panels: [panel],
  ...rest,
});

const shop = (...screens: Loose[]) =>
  booting("shop", (r) => {
    registerQueries(r, "order:now", "order:detail");
    for (const screen of screens) r.screen(screenFrom(screen));
  });
const panel = (definition: Loose, rest?: Loose) =>
  shop(orders, detail("shop", "order-detail"), overview(definition, rest));
/** The query declares its output (number, extra), so fields beyond the columns are checked too. */
const typedPanel = (definition: Loose) =>
  booting("shop", (r) => {
    const rows = z.array(z.object({ number: z.string(), extra: z.string() }));
    r.queryHandler(stubQuery("order:now", { outputSchema: z.object({ rows }) }));
    r.screen(screenFrom(orders));
    r.screen(screenFrom(overview(definition)));
  });

const LIST = { kind: "list", id: "now", label: "shop:now", query, columns: [{ field: "number" }] };
const list = (rest: Loose, layout?: Loose) => panel({ ...LIST, ...rest }, layout);
const typedList = (rest: Loose) => typedPanel({ ...LIST, ...rest });
const column = (rest: Loose) => ({ columns: [{ field: "number", ...rest }] });
const hint = (options: Loose) => column({ hint: options });
const footerLink = { label: "shop:today:all", screen: "orders" };
const onlyNarrow = { footerLink: { ...footerLink, narrowOnly: true } };
const line = (narrow: Loose = {}) => ({ footerLink, narrow: { layout: "line", ...narrow } });
const mainSide = { layout: "main-side" };

const STAT = { kind: "stat", id: "open", label: "shop:today:open", query, valueField: "total" };
const OTHER = { ...STAT, id: "other" };
const BARE_GROUP = { kind: "stat-group", id: "inbox", stats: [STAT, OTHER] };
const TITLED = { ...BARE_GROUP, label: "shop:today:inbox" };
const CARDS = { ...TITLED, layout: "cards" };
const STRIP = { ...TITLED, layout: "strip" };
const group = (base: Loose, rest: Loose) => panel({ ...base, ...rest });
const cardsOf = (...stats: Loose[]) => panel({ ...CARDS, stats });
const inApp = { ...STAT, hideInNativeApp: true };
const shortLabel = { stats: [{ ...STAT, narrowLabel: "shop:today:open-short" }] };

const text = { kind: "text", id: "tips" };
const blocks = [{ kind: "paragraph", text: "shop:today:tip" }];
const rowLink = (link: Loose) => list({ rowLink: link });
const typedRowLink = (link: Loose) => typedList({ rowLink: link });
const toDetail = { screen: "order-detail", paramField: "number" };
const rent = (rest: Loose) =>
  shop({ ...orders, columns: [{ field: "number" }, { field: "rent", ...rest }] });
const steps = (narrowLimit: number) =>
  shop(detail("shop", "order-detail", { steps: { field: "steps", narrowLimit } }));

const popupIntoOtherFeature = () => {
  const link = { screen: "other:screen:x-detail", paramField: "number", presentation: "popup" };
  validateBoot([
    defineFeature("shop", (r) => {
      registerQueries(r, "order:now");
      r.screen(screenFrom(overview({ ...LIST, rowLink: link })));
    }),
    defineFeature("other", (r) => {
      registerQueries(r, "order:detail");
      r.screen(screenFrom(detail("other", "x-detail")));
    }),
  ]);
};

describe("narrow rules", () => {
  test.each<[string, () => void]>(
    Object.entries({
      "a cards list with limit": list({ narrow: { layout: "cards", limit: 3 } }),
      "the line layout with a footerLink": list(line()),
      "the line layout with a narrowOnly footerLink": list({ ...line(), ...onlyNarrow }),
      "narrow.field naming a column": list(line({ field: "number" })),
      "narrow.field naming any field of the query output": typedList(line({ field: "extra" })),
      "narrow.titleField with a hint column": list({
        ...hint({ detailField: "number" }),
        narrow: { titleField: "number" },
      }),
      "narrow.titleField naming any field of the query output": typedList({
        ...hint({ detailField: "number" }),
        narrow: { titleField: "extra" },
      }),
      "icon and moreText in the line layout": list({
        icon: "clock",
        ...line({ moreText: "shop:more" }),
      }),
      "rowToneMarker dot": list({ rowToneMarker: "dot" }),
      "narrowOrder 2": list({ narrowOrder: 2 }),
      "column side with layout main-side": list({ column: "side" }, mainSide),
      "column top with layout main-side": list({ column: "top" }, mainSide),
      "a column variant with display button": list(
        column({ variant: "primary", display: "button", linkScreenField: "number" }),
      ),
      "showOnNarrowOnly in a dashboard list": list(column({ showOnNarrowOnly: true })),
      "narrowBlocks next to blocks": panel({ ...text, blocks, narrowBlocks: blocks }),
      "hint.narrowDetailField with detailField": list(
        hint({ detailField: "number", narrowDetailField: "number" }),
      ),
      "reasonOpenField with reasonField": list(
        hint({ reasonField: "number", reasonOpenField: "number" }),
      ),
      "showOnNarrowOnly in a projectionList": rent({ showOnNarrowOnly: true }),
      "showOnNarrowOnly with hideOnNarrow and hidden off": rent({
        showOnNarrowOnly: true,
        hideOnNarrow: false,
        hidden: false,
      }),
      "steps.narrowLimit 3": steps(3),
    }),
  )("accept %s", (_name, boot) => {
    expect(ruleIdsOf(boot)).toEqual([]);
  });

  describe.each(
    Object.entries<Record<string, () => void>>({
      "dashboard/list-narrow-invalid": {
        "limit 0": list({ narrow: { limit: 0 } }),
        "an unknown layout": list({ narrow: { layout: "grid" } }),
        "a narrowOnly footerLink without narrow": list(onlyNarrow),
        "a narrowOnly footerLink with the cards layout": list({
          ...onlyNarrow,
          narrow: { layout: "cards" },
        }),
        "moreText without the line layout": list({ narrow: { moreText: "shop:more" } }),
        "icon without the line layout": list({ icon: "clock" }),
      },
      "dashboard/list-narrow-line-without-footer-link": {
        "the line layout without a footerLink": list({ narrow: { layout: "line" } }),
      },
      "dashboard/list-narrow-field-unknown": {
        "narrow.field that is no column": list(line({ field: "notAColumn" })),
        "narrow.field in the cards layout": list({
          footerLink,
          narrow: { layout: "cards", field: "number" },
        }),
        "narrow.titleField without a hint column": list({ narrow: { titleField: "number" } }),
        "narrow.titleField in the line layout": list({
          ...hint({ detailField: "number" }),
          ...line({ titleField: "number" }),
        }),
      },
      "query/output-field-missing": {
        "narrow.field missing from the query output": typedList(line({ field: "nope" })),
        "narrow.titleField missing from the query output": typedList({
          ...hint({ detailField: "number" }),
          narrow: { titleField: "nope" },
        }),
      },
      "dashboard/list-row-tone-marker-invalid": {
        "rowToneMarker star": list({ rowToneMarker: "star" }),
      },
      "dashboard/narrow-order-invalid": {
        "narrowOrder -1": list({ narrowOrder: -1 }),
        "narrowOrder 1.5": list({ narrowOrder: 1.5 }),
      },
      "dashboard/layout-invalid": {
        "column side without a layout": list({ column: "side" }),
        "column top without a layout": list({ column: "top" }),
        "an unknown dashboard layout": list({ column: "side" }, { layout: "three-col" }),
      },
      "dashboard/list-column-variant-invalid": {
        "a column variant without display button": list(column({ variant: "primary" })),
      },
      "dashboard/text-narrow-blocks-without-blocks": {
        "narrowBlocks without blocks": panel({ ...text, narrowBlocks: blocks }),
      },
      "list/narrow-detail-field-without-detail-field": {
        "hint.narrowDetailField without detailField": list(hint({ narrowDetailField: "number" })),
      },
      "list/reason-option-without-reason-field": {
        "reasonTitleField without reasonField in a dashboard list": list(
          hint({ reasonTitleField: "number" }),
        ),
        "reasonOpenField without reasonField in a projectionList": shop({
          ...orders,
          ...hint({ reasonOpenField: "number" }),
        }),
      },
      "list/narrow-only-conflict": {
        "showOnNarrowOnly with hideOnNarrow": rent({ showOnNarrowOnly: true, hideOnNarrow: true }),
        "showOnNarrowOnly with a pin": rent({ showOnNarrowOnly: true, pinned: "left" }),
      },
      "projection-detail/steps-narrow-limit-invalid": {
        "steps.narrowLimit 0": steps(0),
      },
    }),
  )("%s", (rule, cases) => {
    test.each(Object.entries(cases))("rejects %s", (_name, boot) => {
      expect(ruleIdsOf(boot)).toContain(rule);
    });
  });
});

describe("dashboard stat-group", () => {
  test.each<[string, () => void]>(
    Object.entries({
      "3 columns in the cards layout": group(CARDS, { columns: 3 }),
      "one child hidden on narrow": cardsOf({ ...STAT, hideOnNarrow: true }, OTHER),
      "one child hidden in the native app": cardsOf(inApp, OTHER),
      "one child hidden in the app and the other on the web phone": cardsOf(inApp, {
        ...OTHER,
        hideOnNarrow: "web",
      }),
      "hideOnNarrow web on one child and native on the other": cardsOf(
        { ...STAT, hideOnNarrow: "web" },
        { ...OTHER, hideOnNarrow: "native" },
      ),
      "an icon on a titled strip": group(STRIP, { icon: "inbox" }),
      "narrowLabel in a titled strip": group(STRIP, shortLabel),
      "narrowOrder on the group": group(CARDS, { narrowOrder: 1 }),
      "narrow.tone on a titled strip": group(STRIP, { narrow: { tone: "accent" } }),
    }),
  )("accepts %s", (_name, boot) => {
    expect(ruleIdsOf(boot)).toEqual([]);
  });

  describe.each(
    Object.entries<Record<string, () => void>>({
      "dashboard/stat-group-columns-invalid": {
        "5 columns": group(CARDS, { columns: 5 }),
        "columns in the strip layout": group(STRIP, { columns: 3 }),
      },
      "dashboard/stat-group-child-hide-on-narrow": {
        "every child hidden on narrow": cardsOf({ ...STAT, hideOnNarrow: true }),
        "every child hidden in the native app": cardsOf(inApp, { ...OTHER, hideInNativeApp: true }),
      },
      "dashboard/layout-invalid": {
        "column on a child": cardsOf({ ...STAT, column: "side" }),
      },
      "dashboard/narrow-order-invalid": {
        "narrowOrder on a child": cardsOf({ ...STAT, narrowOrder: 1 }),
      },
      "dashboard/stat-group-icon-without-titled-strip": {
        "an icon without a label": group(BARE_GROUP, { icon: "inbox" }),
        "an icon in the cards layout": group(CARDS, { icon: "inbox" }),
        "an icon with layout undefined": group(STRIP, { layout: undefined, icon: "inbox" }),
      },
      "dashboard/stat-narrow-label-outside-group": {
        "narrowLabel on a stat without a group": panel({
          ...STAT,
          narrowLabel: "shop:today:open-short",
        }),
        "narrowLabel in a group without a label": group(BARE_GROUP, shortLabel),
        "narrowLabel in the cards layout": group(CARDS, shortLabel),
        "a blank narrowLabel": group(STRIP, { stats: [{ ...STAT, narrowLabel: " " }] }),
      },
      "dashboard/stat-group-narrow-without-titled-strip": {
        "narrow without a titled strip": group(BARE_GROUP, { narrow: { tone: "accent" } }),
      },
      "dashboard/stat-group-narrow-tone-invalid": {
        "an unknown tone": group(STRIP, { narrow: { tone: "info" } }),
      },
    }),
  )("%s", (rule, cases) => {
    test.each(Object.entries(cases))("rejects %s", (_name, boot) => {
      expect(ruleIdsOf(boot)).toContain(rule);
    });
  });
});

describe("rowLink of a dashboard list", () => {
  test.each<[string, () => void]>(
    Object.entries({
      "a screen with a known icon": rowLink({ screen: "orders", icon: "chevron" }),
      screenField: rowLink({ screenField: "number" }),
      "paramField of the query output": typedRowLink({ screen: "orders", paramField: "number" }),
      "screenField and paramsField of the query output": typedRowLink({
        screenField: "number",
        paramsField: "number",
      }),
      "a popup onto a projectionDetail": rowLink({ ...toDetail, presentation: "popup" }),
      "presentation page": rowLink({ ...toDetail, presentation: "page" }),
    }),
  )("accepts %s", (_name, boot) => {
    expect(ruleIdsOf(boot)).toEqual([]);
  });

  test.each<[string, () => void]>(
    Object.entries({
      "screen together with screenField": rowLink({ screen: "orders", screenField: "number" }),
      "neither screen nor screenField": rowLink({ icon: "arrow" }),
      "paramsField alone": rowLink({ paramsField: "number" }),
      "paramsField next to screen": rowLink({ screen: "orders", paramsField: "number" }),
      "a screenField that is no column": rowLink({ screenField: "notAColumn" }),
      "a blank paramField": rowLink({ screen: "orders", paramField: " " }),
      "an unknown icon": rowLink({ screen: "orders", icon: "star" }),
      "a popup with screenField": rowLink({ screenField: "number", presentation: "popup" }),
      "presentation page with screenField": rowLink({
        screenField: "number",
        presentation: "page",
      }),
      "a popup onto a projectionDetail of another feature": popupIntoOtherFeature,
      "a popup without paramField": rowLink({ screen: "order-detail", presentation: "popup" }),
      "a popup onto a screen that is no projectionDetail": rowLink({
        screen: "orders",
        paramField: "number",
        presentation: "popup",
      }),
      "an unknown presentation": rowLink({ ...toDetail, presentation: "modal" }),
    }),
  )("rejects %s", (_name, boot) => {
    expect(ruleIdsOf(boot)).toContain("dashboard/list-row-link-invalid");
  });

  test.each<[string, Loose]>([
    ["paramField", { screen: "orders", paramField: "nope" }],
    ["screenField", { screenField: "nope" }],
    ["paramsField", { screenField: "number", paramsField: "nope" }],
  ])("rejects a %s missing from the query output", (_name, link) => {
    expect(ruleIdsOf(typedRowLink(link))).toContain("query/output-field-missing");
  });

  test("reports an unknown screen once", () => {
    expect(ruleIdsOf(rowLink({ screen: "missing" }))).toEqual(["dashboard/panel-link-target"]);
  });
});
