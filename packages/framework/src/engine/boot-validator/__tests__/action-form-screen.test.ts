import { describe, expect, test } from "bun:test";
import * as z from "zod";
import {
  booting,
  projectionDetail,
  projectionList,
  stubQuery,
  stubWrite,
  validateBoot,
} from "../../__tests__/boot-fixtures.ts";
import { defineFeature } from "../../define-feature.ts";
import {
  customScreen,
  customScreenFeature,
  type Loose,
  registerQueries,
  registerWrites,
  screenFrom,
} from "./_screen-fixtures.ts";

const NUMBER = { type: "number" };
const FIELDS = { note: { type: "text" }, priority: NUMBER };
const statements = customScreenFeature("statements", "statement-upload-list");
const formDraft = defineFeature("form-draft", () => {});

/** Boots an actionForm next to the custom screen "overview" and the record screen "order". */
const form = (screen: Loose) => () =>
  validateBoot([
    defineFeature("shop", (r) => {
      registerWrites(r, "invoice:approve");
      registerQueries(r, "suggest-note", "order:detail");
      r.screen(customScreen("overview"));
      r.screen(projectionDetail("order", "shop:query:order:detail", ["total"]));
      r.screen(
        screenFrom({
          id: "approve-invoice",
          type: "actionForm",
          handler: "shop:write:invoice:approve",
          fields: FIELDS,
          layout: { sections: [{ title: "Approval", fields: ["note", "priority"] }] },
          ...screen,
        }),
      );
    }),
    statements,
    formDraft,
  ]);
const sections = (...list: Loose[]) => form({ layout: { sections: list } });

describe("actionForm fields and layout", () => {
  const extension = (component: Loose) =>
    sections({ kind: "extension", title: "Custom", component });
  const groups = [{ title: "Priority", fields: ["priority"] }];
  const money = (currency?: Loose) =>
    form({
      fields: { amount: { type: "money", ...(currency !== undefined && { currency }) } },
      layout: { sections: [{ title: "Payment", fields: ["amount"] }] },
    });

  test.each<[RegExp, () => void]>([
    [
      /handler "shop:query:invoice:list" is not a registered write-handler/,
      form({ handler: "shop:query:invoice:list" }),
    ],
    [/has empty or non-string handler/, form({ handler: "" })],
    [/has empty fields map — declare at least one field/, form({ fields: {} })],
    [/field "note" has no `type` set/, form({ fields: { note: { required: true } } })],
    [/has an empty sections list/, sections()],
    [/section "Empty" with zero fields/, sections({ title: "Empty", fields: [] })],
    [/section "Empty" with zero fields/, sections({ title: "Empty", groups: [] })],
    [
      /section "Both" declares both fields and groups — remove `fields: \[\]`/,
      sections({ title: "Both", fields: [], groups }),
    ],
    [
      /section "Both" declares both fields and groups — remove `fields: \[\]`/,
      sections({ title: "Both", fields: ["note"], groups }),
    ],
    [/layout references unknown field "ghost"/, sections({ title: "x", fields: ["ghost"] })],
    [
      /layout references unknown field "ghost"/,
      sections({ title: "x", groups: [{ title: "Priority", fields: ["ghost"] }] }),
    ],
    // Without a react/native marker an extension section would render empty without an error.
    [/\(actionForm\) extension section "Custom" has no component/, extension({})],

    // An actionForm has no entity whose defaultCurrency a money field could inherit: undeclared,
    // the renderer seeds a bare `0` and the handler's zod schema rejects the submit.
    [
      /Screen "approve-invoice" \(actionForm\) money field "amount" must declare where its currency comes from/,
      money(),
    ],
    [/currency: \{ kind: "literal", code: "EUR" \}[\s\S]*currency: \{ kind: "tenant" \}/, money()],
    [/empty or non-string `code`/, money({ kind: "literal", code: "  " })],
    [/unknown currency kind "entityDefault"/, money({ kind: "entityDefault" })],
  ])("rejects %p", (message, boot) => {
    expect(boot).toThrow(message);
  });

  test.each<[string, () => void]>([
    ["consistent handler, fields and layout", form({})],
    [
      "groups",
      sections({ title: "x", groups: [{ title: "Basics", fields: ["note"] }, ...groups] }),
    ],
    ["an extension section with a react component", extension({ react: "Panel" })],
    ["money with a literal currency", money({ kind: "literal", code: "EUR" })],
    ["money with the tenant currency", money({ kind: "tenant" })],
  ])("accepts %s", (_name, boot) => {
    expect(boot).not.toThrow();
  });
});

describe("actionForm wizard and draft", () => {
  const first = { title: "Step 1", fields: ["note"] };
  const second = { title: "Step 2", fields: ["priority"] };
  const wizard = (steps: Loose[], rest: Loose = {}) =>
    form({ layout: { mode: "wizard", sections: steps, ...rest } });

  test("needs two titled sections", () => {
    expect(wizard([first, second])).not.toThrow();
    expect(wizard([first])).toThrow(/mode: "wizard" but only 1 section\(s\)/);
    expect(wizard([first, { ...second, title: "" }])).toThrow(/sections\[1\] has no title/);
  });

  test("draft needs a wizard and the form-draft feature", () => {
    expect(wizard([first, second], { draft: true })).not.toThrow();
    expect(form({ layout: { sections: [first], draft: true } })).toThrow(/mode is not "wizard"/);
    const withoutFormDraft = booting("shop", (r) => {
      registerWrites(r, "approve");
      const layout = { mode: "wizard", sections: [first, second], draft: true };
      const handler = "shop:write:approve";
      r.screen(screenFrom({ id: "approve", type: "actionForm", handler, fields: FIELDS, layout }));
    });
    expect(withoutFormDraft).toThrow(/"form-draft" is not mounted/);
  });
});

describe("actionForm redirect and cancelTarget", () => {
  const redirect = (screen: string, rest: Loose = {}) => form({ redirect: { screen, ...rest } });
  const foreign = "statements:screen:statement-upload-list";

  test.each<[string, () => void]>([
    ["a redirect to a screen of the feature", form({ redirect: "overview" })],
    ["a redirect to another feature", form({ redirect: foreign })],
    ["idFrom for a record screen", redirect("order", { idFrom: "leaseId" })],
    // A custom screen reads the id from the route.
    ["idFrom for a custom screen", redirect("overview", { idFrom: "leaseId" })],
    ["searchParams without idFrom", redirect("overview", { searchParams: { cmd: "threadId" } })],
    ["a cancelTarget in the feature", form({ cancelTarget: "overview" })],
    ["a cancelTarget in another feature", form({ cancelTarget: foreign })],
    ["cancelTarget false, which disables the button", form({ cancelTarget: false })],
  ])("accepts %s", (_name, boot) => {
    expect(boot).not.toThrow();
  });

  test.each<[RegExp, () => void]>([
    [
      /redirect "ghost-screen" does not resolve to a registered screen/,
      form({ redirect: "ghost-screen" }),
    ],
    [
      /redirect "ghost-screen" does not resolve to a registered screen/,
      redirect("ghost-screen", { idFrom: "leaseId" }),
    ],
    [
      /redirect "statements:screen:ghost-screen" does not resolve to a registered screen/,
      form({ redirect: "statements:screen:ghost-screen" }),
    ],
    [
      /redirect\.idFrom is set but target screen "approve-invoice" \(actionForm\) carries no id/,
      redirect("approve-invoice", { idFrom: "leaseId" }),
    ],
    [/redirect\.idFrom is empty/, redirect("overview", { idFrom: "  " })],
    [
      /redirect\.idFrom " leaseId" has leading\/trailing whitespace/,
      redirect("overview", { idFrom: " leaseId" }),
    ],
    [
      /redirect\.searchParams entry "cmd" has an empty param name or payload field/,
      redirect("overview", { searchParams: { cmd: " " } }),
    ],
    [
      /redirect\.searchParams entry "" has an empty param name or payload field/,
      redirect("overview", { searchParams: { "": "threadId" } }),
    ],
    [
      /cancelTarget "ghost-screen" does not resolve to a registered screen/,
      form({ cancelTarget: "ghost-screen" }),
    ],
  ])("rejects %p", (message, boot) => {
    expect(boot).toThrow(message);
  });
});

describe("actionForm success outputs", () => {
  const link = (screen: string, rest: Loose = {}) => ({ screen, label: "shop.link.x", ...rest });
  const links = (...successLinks: Loose[]) => ({ successLinks });
  const facts = { successFacts: [{ field: "count", label: "shop.fact.count" }] };
  const items = (rest: Loose = {}) => ({ successItems: { field: "results", ...rest } });
  const factsAfter = (redirect: Loose) =>
    form({ redirect: { screen: "overview", ...redirect }, ...facts });
  const byCommand = { searchParams: { cmd: "commandId" } };

  test.each<[string, () => void]>([
    [
      "links to record screens and to a custom screen with an id",
      form(links(link("order", { idFrom: "id" }), link("overview", { idFrom: "leaseId" }))),
    ],
    ["a link without idFrom to a screen without an id", form(links(link("overview")))],
    ["an items link", form(items({ link: link("overview") }))],
    [
      "all outputs together with a redirect that sets onlyWith",
      form({
        redirect: { screen: "overview", ...byCommand, onlyWith: "commandId" },
        ...items(),
        ...links(link("overview")),
        ...facts,
      }),
    ],
  ])("accepts %s", (_name, boot) => {
    expect(boot).not.toThrow();
  });

  test.each<[RegExp, () => void]>([
    [
      /sets both redirect and successLinks/,
      form({ redirect: "overview", ...links(link("overview", { idFrom: "id" })) }),
    ],
    [/sets both redirect and successFacts/, form({ redirect: "overview", ...facts })],
    [/sets both redirect and successItems/, form({ redirect: "overview", ...items() })],
    [/sets both redirect and successFacts.*redirect\.onlyWith/, factsAfter(byCommand)],
    [/redirect\.onlyWith is empty/, factsAfter({ onlyWith: "" })],
    [
      /redirect\.onlyWith " commandId" has leading or trailing whitespace/,
      factsAfter({ onlyWith: " commandId" }),
    ],
    [
      /successItems\.link "ghost-screen" does not resolve to a registered screen/,
      form(items({ link: link("ghost-screen") })),
    ],
    [
      /successLinks\[0\] "ghost-screen" does not resolve to a registered screen/,
      form(links(link("ghost-screen", { idFrom: "id" }))),
    ],
    [
      /successLinks\[0\] "ghost-screen" does not resolve to a registered screen/,
      form(links(link("ghost-screen"))),
    ],
    [
      /successLinks\[0\]\.idFrom is set but target screen "approve-invoice" \(actionForm\)/,
      form(links(link("approve-invoice", { idFrom: "leaseId" }))),
    ],
    [
      /successLinks\[0\] targets "order" \(projectionDetail\), a record screen/,
      form(links(link("order"))),
    ],
  ])("rejects %p", (message, boot) => {
    expect(boot).toThrow(message);
  });
});

describe("actionForm field prefix, suffix, fillAction and optionDescriptions", () => {
  const noteWith = (extras: Loose, note: Loose = FIELDS.note) =>
    form({
      fields: { note, priority: NUMBER },
      layout: {
        sections: [{ title: "Approval", fields: [{ field: "note", ...extras }, "priority"] }],
      },
    });
  const suggest = {
    label: "shop.fill.roll",
    query: "shop:query:suggest-note",
    field: "suggestion",
  };
  const filling = (extra: Loose = {}, note?: Loose) =>
    noteWith({ fillAction: { ...suggest, ...extra } }, note);
  const ghost = { field: "ghost", eq: 1 };
  const priority = { field: "priority", eq: 1 };
  const described = (key: string) =>
    noteWith(
      { optionDescriptions: { [key]: "shop.opt" } },
      { type: "multiSelect", options: ["a", "b"], display: "checkboxes" },
    );

  test.each<[string, () => void]>([
    [
      "a text prefix and a field suffix",
      noteWith({ prefix: "https://", suffix: { field: "priority" } }),
    ],
    ["fillAction params of a form field", filling({ params: { pick: ["priority"] } })],
    ["fillAction visible by a form field", filling({ visible: priority })],
    ["fillAction on a date field", filling({}, { type: "date" })],
    ["fillAction on a number field", filling({}, NUMBER)],
    ["a description for an option of a checkbox multiSelect", described("a")],
  ])("accepts %s", (_name, boot) => {
    expect(boot).not.toThrow();
  });

  test.each<[RegExp, () => void]>([
    [
      /Screen "approve-invoice" \(actionForm\) field "note" fillAction query "shop:query:nope" is not a registered query-handler/,
      filling({ query: "shop:query:nope" }),
    ],
    [
      /field "note" suffix references unknown field "ghost"/,
      noteWith({ suffix: { field: "ghost" } }),
    ],
    [
      /field "note" prefix references unknown field "ghost"/,
      noteWith({ prefix: { field: "ghost" } }),
    ],
    [/fillAction\.params reads unknown field "ghost"/, filling({ params: { pick: ["ghost"] } })],
    [
      /fillAction\.params reads unknown field "ghost"/,
      filling({ params: { map: { to: "ghost" } } }),
    ],
    [/fillAction\.visible reads unknown field "ghost"/, filling({ visible: ghost })],
    [
      /fillAction\.visible reads unknown field "ghost"/,
      filling({ visible: { all: [priority, ghost] } }),
    ],
    [/sensitive, writeOnly or password/, filling({}, { type: "text", format: "password" })],
    [/sensitive, writeOnly or password/, filling({}, { type: "text", sensitive: true })],
    [
      /fillAction needs a text, number, decimal, bigInt, date field/,
      filling({}, { type: "boolean" }),
    ],
    [
      /optionDescriptions needs a multiSelect field with display: "checkboxes"/,
      noteWith({ optionDescriptions: { a: "shop.opt" } }),
    ],
    [/optionDescriptions has key "ghost", which is not an option/, described("ghost")],
  ])("rejects %p", (message, boot) => {
    expect(boot).toThrow(message);
  });
});

describe("actionForm load", () => {
  const text = { type: "text", required: true };
  /** Boots a row drawer onto a form that loads its record and hides the required "id". */
  const loading = (form: Loose = {}, pick: string[] = ["id"]) =>
    booting("shop", (r) => {
      registerQueries(r, "products");
      const id = z.string();
      r.queryHandler(stubQuery("product:detail", { schema: z.object({ id }) }));
      r.writeHandler(stubWrite("rename", { schema: z.object({ id, name: z.string() }) }));
      const drawer = { kind: "drawer", label: "actions.rename", screen: "rename-form" } as const;
      r.screen(
        projectionList("products", "shop:query:products", ["name"], {
          rowActions: [{ ...drawer, id: "rename", params: { pick } }],
        }),
      );
      r.screen(
        screenFrom({
          id: "rename-form",
          type: "actionForm",
          handler: "shop:write:rename",
          fields: { id: text, name: text },
          layout: { sections: [{ fields: [{ field: "id", visible: false }, "name"] }] },
          load: { query: "shop:query:product:detail" },
          ...form,
        }),
      );
    });

  test("the load query must be registered", () => {
    expect(loading()).not.toThrow();
    expect(loading({ load: { query: "shop:query:nope" } })).toThrow(
      /Screen "rename-form" \(actionForm\) load query "shop:query:nope"/,
    );
  });

  test("with submitPrefilled a hidden field needs no navigate source", () => {
    expect(loading({ submitPrefilled: true })).not.toThrow();
  });

  test("the id param of the load needs no form field", () => {
    const load = { query: "shop:query:product:detail", idParam: "productId" };
    expect(loading({ load }, ["productId"])).not.toThrow();
  });

  test("the generic id stays valid for a load with its own id param", () => {
    const load = { query: "shop:query:product:detail", idParam: "productId" };
    const withoutIdField = { fields: { name: text }, layout: { sections: [{ fields: ["name"] }] } };
    expect(loading({ load, ...withoutIdField }, ["id"])).not.toThrow();
  });

  test("a drawer passes only the row id: other params keys still need a form field", () => {
    expect(loading({}, ["id", "nope"])).toThrow(/params prefills "nope"/);
  });
});

describe("actionForm undo and grouped multiSelect", () => {
  const undo = { handler: "shop:write:invoice:approve", payloadField: "id" };
  const successMessage = "shop.approved";
  const grouped = (extra: Loose = {}) =>
    form({
      fields: { members: { type: "multiSelect", options: [], display: "grouped", ...extra } },
      layout: { sections: [{ title: "Members", fields: ["members"] }] },
    });

  test.each<[string, () => void]>([
    ["undo with a registered handler and successMessage", form({ undo, successMessage })],
    ["grouped with optionsQuery", grouped({ optionsQuery: "shop:query:suggest-note" })],
  ])("accepts %s", (_name, boot) => {
    expect(boot).not.toThrow();
  });

  test.each<[RegExp, () => void]>([
    [
      /handler "shop:write:ghost" is not a registered write-handler/,
      form({ undo: { ...undo, handler: "shop:write:ghost" }, successMessage }),
    ],
    [/sets undo without successMessage/, form({ undo })],
    [/sets display "grouped" without optionsQuery/, grouped()],
  ])("rejects %p", (message, boot) => {
    expect(boot).toThrow(message);
  });
});

describe("actionForm fillOnChange, mailto and formLink", () => {
  const fields = { to: { type: "text" }, note: { type: "text" }, priority: NUMBER };
  const layout = { sections: [{ title: "Message", fields: ["to", "note", "priority"] }] };
  const boot = (screen: Loose) => form({ fields, layout, ...screen });
  const mailto = { to: "to", subject: "note", body: "note" };
  const fillOnChange = {
    query: "shop:query:suggest-note",
    params: { pick: ["priority"] },
    fields: { note: "text" },
  };

  test("accepts all three together", () => {
    expect(
      boot({ mailto, fillOnChange, formLink: { label: "shop:list", screen: "overview" } }),
    ).not.toThrow();
  });

  test.each<[RegExp, Loose]>([
    [/mailto: no text field: \[priority\]/, { mailto: { ...mailto, to: "priority" } }],
    [
      /confirmFields missing in the layout: \[ghost\]/,
      { mailto: { ...mailto, confirmFields: ["ghost"] } },
    ],
    [
      /targets that are no text field: \[priority\]/,
      { fillOnChange: { ...fillOnChange, fields: { priority: "n" } } },
    ],
    [
      /Unknown params: \[ghost\]/,
      { fillOnChange: { ...fillOnChange, params: { pick: ["ghost"] } } },
    ],
    [
      /mailto: no text field: \[secret\]/,
      {
        fields: { ...fields, secret: { type: "text", sensitive: true } },
        layout: { sections: [{ title: "Message", fields: ["to", "note", "priority", "secret"] }] },
        mailto: { ...mailto, body: "secret" },
      },
    ],
    [
      /targets that are no text field: \[secret\]/,
      {
        fields: { ...fields, secret: { type: "text", format: "password" } },
        layout: { sections: [{ title: "Message", fields: ["to", "note", "priority", "secret"] }] },
        fillOnChange: { ...fillOnChange, fields: { secret: "text" } },
      },
    ],
    [/nowhere/, { formLink: { label: "shop:list", screen: "nowhere" } }],
  ])("rejects %s", (message, screen) => {
    expect(boot(screen)).toThrow(message);
  });
});
