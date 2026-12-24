import { describe, expect, test } from "bun:test";
import * as z from "zod";
import { stubQuery, stubWrite, validateBoot } from "../../__tests__/boot-fixtures.ts";
import { defineFeature } from "../../define-feature.ts";
import type { ActionFormScreenDefinition, RowFieldExtractor } from "../../types/screen.ts";

type ActionFormOverride = Partial<
  Pick<
    ActionFormScreenDefinition,
    | "redirect"
    | "successLinks"
    | "successFacts"
    | "successItems"
    | "cancelTarget"
    | "successMessage"
    | "undo"
  >
> & {
  readonly handler?: string;
  readonly fields?: Record<string, unknown>;
  readonly sections?: ReadonlyArray<object>;
  readonly queries?: readonly string[];
  readonly extraScreens?: readonly string[];
  readonly extraDetailScreens?: readonly string[];
  readonly mode?: "single" | "wizard";
  readonly draft?: boolean;
};

// The write handler is a direct stub: `defineEntityWriteHandler` would require an existing entity.
function makeFeature(override: ActionFormOverride = {}) {
  const {
    fields = { note: { type: "text" }, priority: { type: "number" } },
    sections = [{ title: "Approval", fields: ["note", "priority"] }],
    queries = [],
    extraScreens = [],
    extraDetailScreens = [],
    mode,
    draft,
    ...screen
  } = override;
  return defineFeature("shop", (r) => {
    r.writeHandler(stubWrite("invoice:approve", { schema: { _type: "stub" } as never }));
    for (const query of queries) {
      r.queryHandler(stubQuery(query, { access: { roles: ["Admin"] }, result: {} }));
    }
    r.screen({
      id: "approve-invoice",
      type: "actionForm",
      handler: "shop:write:invoice:approve",
      fields: fields as never,
      layout: {
        sections: sections as never,
        ...(mode !== undefined && { mode }),
        ...(draft !== undefined && { draft }),
      },
      ...screen,
    });
    for (const extra of extraScreens) {
      r.screen({ id: extra, type: "custom", renderer: { react: "stub" } });
    }
    if (extraDetailScreens.length) {
      r.queryHandler(stubQuery("order:detail", { access: { roles: ["Admin"] }, result: [] }));
    }
    for (const extra of extraDetailScreens) {
      r.screen({
        id: extra,
        type: "projectionDetail",
        query: "shop:query:order:detail",
        layout: { sections: [{ title: "s", fields: ["total"] }] },
      });
    }
  });
}

const boot =
  (override: ActionFormOverride = {}, ...others: ReturnType<typeof defineFeature>[]) =>
  () =>
    validateBoot([makeFeature(override), ...others]);

type Rejected = [string, ActionFormOverride, RegExp];
type Accepted = [string, ActionFormOverride];

// Boot checks handler, typed fields, layout consistency and redirect targets of an actionForm.
describe("actionForm screen", () => {
  test("happy path: handler + fields + layout consistent → no throw", () => {
    expect(boot()).not.toThrow();
  });

  test.each<Rejected>([
    [
      "handler not registered as a write-handler, with a hint",
      { handler: "shop:query:invoice:list" },
      /handler "shop:query:invoice:list" is not a registered write-handler/,
    ],
    ["empty handler", { handler: "" }, /has empty or non-string handler/],
    ["fields empty-Map", { fields: {} }, /has empty fields map — declare at least one field/],
    [
      "field without a type discriminator",
      { fields: { note: { required: true } } },
      /field "note" has no `type` set/,
    ],
    ["empty layout.sections", { sections: [] }, /has an empty sections list/],
    [
      "empty section.fields",
      { sections: [{ title: "Empty", fields: [] }] },
      /section "Empty" with zero fields/,
    ],
    [
      "section with empty groups (empty card)",
      { sections: [{ title: "Empty", groups: [] }] },
      /section "Empty" with zero fields/,
    ],
    [
      "section with fields: [] alongside groups; migration names fields: []",
      { sections: [{ title: "Both", fields: [], groups: [{ title: "G", fields: ["name"] }] }] },
      /section "Both" declares both fields and groups — remove `fields: \[\]`/,
    ],
    [
      "section with non-empty fields alongside groups; migration names fields: []",
      {
        sections: [{ title: "Both", fields: ["name"], groups: [{ title: "G", fields: ["name"] }] }],
      },
      /section "Both" declares both fields and groups — remove `fields: \[\]`/,
    ],
    [
      "section with fields AND groups",
      {
        sections: [
          {
            title: "Approval",
            fields: ["note"],
            groups: [{ title: "Priority", fields: ["priority"] }],
          },
        ],
      },
      /declares both fields and groups/,
    ],
    [
      "layout references unknown field",
      { sections: [{ title: "x", fields: ["ghost"] }] },
      /layout references unknown field "ghost"/,
    ],
    [
      "group references unknown field",
      { sections: [{ title: "Approval", groups: [{ title: "Priority", fields: ["ghost"] }] }] },
      /layout references unknown field "ghost"/,
    ],
  ])("%s → throws", (_name, override, message) => {
    expect(boot(override)).toThrow(message);
  });

  test("valid groups → no throw", () => {
    const groups = [
      { title: "Basics", fields: ["note"] },
      { title: "Priority", fields: ["priority"] },
    ];
    expect(boot({ sections: [{ title: "Approval", groups }] })).not.toThrow();
  });

  // An actionForm has no entity, so a money field can't inherit entity.defaultCurrency:
  // undeclared, the renderer seeds a bare `0` and the handler's zod schema rejects the submit.
  describe("money field currency source", () => {
    const money = (currency?: unknown): ActionFormOverride => ({
      fields: { amount: { type: "money", ...(currency !== undefined && { currency }) } },
      sections: [{ title: "Payment", fields: ["amount"] }],
    });

    test.each<Rejected>([
      [
        "money field without currency, naming the screen and field",
        money(),
        /Screen "approve-invoice" \(actionForm\) money field "amount" must declare where its currency comes from/,
      ],
      [
        "error message names both valid forms verbatim",
        money(),
        /currency: \{ kind: "literal", code: "EUR" \}[\s\S]*currency: \{ kind: "tenant" \}/,
      ],
      [
        "literal with an empty code",
        money({ kind: "literal", code: "  " }),
        /empty or non-string `code`/,
      ],
      ["unknown kind", money({ kind: "entityDefault" }), /unknown currency kind "entityDefault"/],
    ])("%s → throws", (_name, override, message) => {
      expect(boot(override)).toThrow(message);
    });

    test.each<Accepted>([
      ["currency: { kind: 'literal', code }", money({ kind: "literal", code: "EUR" })],
      ["currency: { kind: 'tenant' }", money({ kind: "tenant" })],
    ])("%s → no throw", (_name, override) => {
      expect(boot(override)).not.toThrow();
    });

    // The check sits in validateFormFieldsMap, the walk actionForm,
    // secretMint and secretMint's confirm step all share.
    function mintFeature(fields: Record<string, unknown>, confirmFields?: Record<string, unknown>) {
      const sectionFor = (title: string, names: Record<string, unknown>) => ({
        sections: [{ title, fields: Object.keys(names) }] as never,
      });
      return defineFeature("shop", (r) => {
        r.writeHandler(stubWrite("token:mint", { schema: { _type: "stub" } as never }));
        r.screen({
          id: "mint-token",
          type: "secretMint",
          handler: "shop:write:token:mint",
          fields: fields as never,
          layout: sectionFor("Mint", fields),
          reveal: { fields: [{ field: "token", label: "Token" }] },
          ...(confirmFields !== undefined && {
            confirm: {
              handler: "shop:write:token:mint",
              fields: confirmFields as never,
              layout: sectionFor("Confirm", confirmFields),
            },
          }),
        });
      });
    }
    const eurFee = { fee: { type: "money", currency: { kind: "literal", code: "EUR" } } };

    test("secretMint money field without currency → throws", () => {
      expect(() => validateBoot([mintFeature({ fee: { type: "money" } })])).toThrow(
        /Screen "mint-token" \(secretMint\) money field "fee" must declare where its currency comes from/,
      );
    });

    test("secretMint confirm-step money field without currency → throws", () => {
      expect(() => validateBoot([mintFeature(eurFee, { topUp: { type: "money" } })])).toThrow(
        /Screen "mint-token" \(secretMint confirm\) money field "topUp" must declare where its currency comes from/,
      );
    });

    test("secretMint with declared sources in both steps → no throw", () => {
      const topUp = { topUp: { type: "money", currency: { kind: "tenant" } } };
      expect(() => validateBoot([mintFeature(eurFee, topUp)])).not.toThrow();
    });
  });

  describe("redirect", () => {
    const afterForm = { extraScreens: ["after-form"] };
    const afterDetail = { extraDetailScreens: ["after-form"] };
    const leaseRedirect = { screen: "after-form", idFrom: "leaseId" };
    const statements = defineFeature("statements", (r) => {
      r.screen({ id: "statement-upload-list", type: "custom", renderer: { react: "stub" } });
    });

    test.each<Accepted>([
      ["existing screen-id in the same feature", { redirect: "after-form", ...afterForm }],
      ["object → existing id-carrying screen", { redirect: leaseRedirect, ...afterDetail }],
      [
        "object with idFrom → custom screen (reads id from route)",
        { redirect: leaseRedirect, ...afterForm },
      ],
      [
        "object with searchParams and no idFrom → custom screen",
        { redirect: { screen: "after-form", searchParams: { cmd: "threadId" } }, ...afterForm },
      ],
    ])("redirect %s → no throw", (_name, override) => {
      expect(boot(override)).not.toThrow();
    });

    test.each<Rejected>([
      [
        "unknown screen-id",
        { redirect: "ghost-screen" },
        /redirect "ghost-screen" does not resolve to a registered screen/,
      ],
      [
        "object with idFrom → screen without an ID (actionForm)",
        { redirect: { screen: "approve-invoice", idFrom: "leaseId" } },
        /redirect\.idFrom is set but target screen "approve-invoice" \(actionForm\) carries no id/,
      ],
      [
        "object → unknown screen-id (unwrap does not bypass validation)",
        { redirect: { screen: "ghost-screen", idFrom: "leaseId" } },
        /redirect "ghost-screen" does not resolve to a registered screen/,
      ],
      [
        "object with an empty idFrom",
        { redirect: { screen: "after-form", idFrom: "  " }, ...afterForm },
        /redirect\.idFrom is empty/,
      ],
      [
        "object with an idFrom containing whitespace",
        { redirect: { screen: "after-form", idFrom: " leaseId" }, ...afterForm },
        /redirect\.idFrom " leaseId" has leading\/trailing whitespace/,
      ],
      [
        "object with an empty searchParams field",
        { redirect: { screen: "after-form", searchParams: { cmd: " " } }, ...afterForm },
        /redirect\.searchParams entry "cmd" has an empty param name or payload field/,
      ],
      [
        "object with an empty searchParams key",
        { redirect: { screen: "after-form", searchParams: { "": "threadId" } }, ...afterForm },
        /redirect\.searchParams entry "" has an empty param name or payload field/,
      ],
      [
        "unknown cross-feature QN",
        { redirect: "statements:screen:ghost-screen" },
        /redirect "statements:screen:ghost-screen" does not resolve to a registered screen/,
      ],
    ])("redirect %s → throws", (_name, override, message) => {
      expect(boot(override)).toThrow(message);
    });

    test.each(["redirect", "cancelTarget"] as const)(
      "%s → fully qualified cross-feature QN → no throw",
      (key) => {
        const target = "statements:screen:statement-upload-list";
        expect(boot({ [key]: target }, statements)).not.toThrow();
      },
    );
  });

  describe("success outputs", () => {
    const overview = { extraScreens: ["overview"] };
    const successFacts = [{ field: "count", label: "shop.fact.count" }];
    const facts = { successFacts, ...overview };
    const link = (screen: string, idFrom?: string) => ({
      screen,
      ...(idFrom !== undefined && { idFrom }),
      label: "shop.link.x",
    });

    test.each<Accepted>([
      [
        "successLinks → existing screens",
        {
          successLinks: [link("after-form", "leaseId"), link("other-form", "id")],
          extraDetailScreens: ["after-form", "other-form"],
        },
      ],
      [
        "success* together with a redirect that sets onlyWith",
        {
          redirect: {
            screen: "overview",
            searchParams: { cmd: "commandId" },
            onlyWith: "commandId",
          },
          successItems: { field: "results" },
          successLinks: [link("overview")],
          ...facts,
        },
      ],
      [
        "successItems link → existing screen",
        { successItems: { field: "results", link: link("overview") }, ...overview },
      ],
      [
        "successLinks idFrom on a custom screen",
        { successLinks: [link("overview", "leaseId")], ...overview },
      ],
      [
        "successLinks without idFrom → screen that carries no id",
        { successLinks: [link("overview")], ...overview },
      ],
    ])("%s → no throw", (_name, override) => {
      expect(boot(override)).not.toThrow();
    });

    test.each<Rejected>([
      [
        "successLinks together with redirect",
        { redirect: "overview", successLinks: [link("overview", "id")], ...overview },
        /sets both redirect and successLinks/,
      ],
      [
        "successFacts together with redirect",
        { redirect: "overview", ...facts },
        /sets both redirect and successFacts/,
      ],
      [
        "successItems together with redirect",
        { redirect: "overview", successItems: { field: "results" }, ...overview },
        /sets both redirect and successItems/,
      ],
      [
        "redirect without onlyWith still rejects success*, naming onlyWith as the way out",
        { redirect: { screen: "overview", searchParams: { cmd: "commandId" } }, ...facts },
        /sets both redirect and successFacts.*redirect\.onlyWith/,
      ],
      [
        "redirect.onlyWith empty",
        { redirect: { screen: "overview", onlyWith: "" }, ...facts },
        /redirect\.onlyWith is empty/,
      ],
      [
        "redirect.onlyWith with surrounding whitespace",
        { redirect: { screen: "overview", onlyWith: " commandId" }, ...facts },
        /redirect\.onlyWith " commandId" has leading or trailing whitespace/,
      ],
      [
        "successItems link → unknown screen, naming the link",
        { successItems: { field: "results", link: link("ghost-screen") } },
        /successItems\.link "ghost-screen" does not resolve to a registered screen/,
      ],
      [
        "successLinks → unknown screen, naming the link",
        { successLinks: [link("ghost-screen", "id")] },
        /successLinks\[0\] "ghost-screen" does not resolve to a registered screen/,
      ],
      [
        "successLinks idFrom on a screen without id",
        { successLinks: [link("approve-invoice", "leaseId")] },
        /successLinks\[0\]\.idFrom is set but target screen "approve-invoice" \(actionForm\)/,
      ],
      [
        "successLinks without idFrom → record screen, naming the link",
        { successLinks: [link("after-form")], extraDetailScreens: ["after-form"] },
        /successLinks\[0\] targets "after-form" \(projectionDetail\), a record screen/,
      ],
      [
        "successLinks without idFrom → unknown screen",
        { successLinks: [link("ghost-screen")] },
        /successLinks\[0\] "ghost-screen" does not resolve to a registered screen/,
      ],
    ])("%s → throws", (_name, override, message) => {
      expect(boot(override)).toThrow(message);
    });
  });

  describe("field prefix / suffix / fillAction", () => {
    const fillSections = (field: Record<string, unknown>) => [
      { title: "Approval", fields: [{ field: "note", ...field }, "priority"] },
    ];
    const fillAction = {
      label: "shop.fill.roll",
      query: "shop:query:suggest-note",
      field: "suggestion",
    };
    // fillAction with its query registered; `extra` adds params or visible.
    const filling = (extra: object = {}): ActionFormOverride => ({
      queries: ["suggest-note"],
      sections: fillSections({ fillAction: { ...fillAction, ...extra } }),
    });
    const fillingNote = (note: object): ActionFormOverride => ({
      ...filling(),
      fields: { note, priority: { type: "number" } },
    });

    test.each<Accepted>([
      [
        "fillAction with a registered query, form-field affix and pick params",
        {
          queries: ["suggest-note"],
          sections: fillSections({
            prefix: "https://",
            suffix: { field: "priority" },
            fillAction: { ...fillAction, params: { pick: ["priority"] } },
          }),
        },
      ],
      ["fillAction on a date field", fillingNote({ type: "date" })],
      ["fillAction on a number field", fillingNote({ type: "number" })],
    ])("%s → no throw", (_name, override) => {
      expect(boot(override)).not.toThrow();
    });

    test.each<Rejected>([
      [
        "fillAction → unregistered query, naming the field",
        { sections: fillSections({ fillAction }) },
        /Screen "approve-invoice" \(actionForm\) field "note" fillAction query "shop:query:suggest-note" is not a registered query-handler/,
      ],
      [
        "suffix { field } naming a field outside the form",
        { sections: fillSections({ suffix: { field: "ghost" } }) },
        /field "note" suffix references unknown field "ghost"/,
      ],
      [
        "prefix { field } naming a field outside the form",
        { sections: fillSections({ prefix: { field: "ghost" } }) },
        /field "note" prefix references unknown field "ghost"/,
      ],
      [
        "fillAction params.pick reading a field outside the form",
        filling({ params: { pick: ["ghost"] } }),
        /fillAction\.params reads unknown field "ghost"/,
      ],
      [
        "fillAction params.map reading a field outside the form",
        filling({ params: { map: { to: "ghost" } } }),
        /fillAction\.params reads unknown field "ghost"/,
      ],
      [
        "fillAction on a password field",
        fillingNote({ type: "text", format: "password" }),
        /sensitive, writeOnly or password/,
      ],
      [
        "fillAction on a sensitive field",
        fillingNote({ type: "text", sensitive: true }),
        /sensitive, writeOnly or password/,
      ],
      [
        "fillAction on a boolean field",
        fillingNote({ type: "boolean" }),
        /fillAction needs a text, number, decimal, bigInt, date field/,
      ],
    ])("%s → throws", (_name, override, message) => {
      expect(boot(override)).toThrow(message);
    });

    test("optionDescriptions needs a checkbox multiSelect and own option keys", () => {
      expect(boot({ sections: fillSections({ optionDescriptions: { a: "shop.opt.a" } }) })).toThrow(
        /optionDescriptions needs a multiSelect field with display: "checkboxes"/,
      );
      const multi = (optionDescriptions: Record<string, string>) =>
        boot({
          fields: {
            note: { type: "multiSelect", options: ["a", "b"], display: "checkboxes" },
            priority: { type: "number" },
          },
          sections: fillSections({ optionDescriptions }),
        });
      expect(multi({ a: "shop.opt.a" })).not.toThrow();
      expect(multi({ ghost: "shop.opt.ghost" })).toThrow(
        /optionDescriptions has key "ghost", which is not an option/,
      );
    });

    test("fillAction.visible reading a field outside the form → throws, a form field passes", () => {
      const withVisible = (visible: object) => boot(filling({ visible }));
      const unknown = /fillAction\.visible reads unknown field "ghost"/;

      expect(withVisible({ field: "ghost", eq: 1 })).toThrow(unknown);
      const all = [
        { field: "priority", eq: 1 },
        { field: "ghost", eq: 2 },
      ];
      expect(withVisible({ all })).toThrow(unknown);
      expect(withVisible({ field: "priority", eq: 1 })).not.toThrow();
    });
  });

  test("cancelTarget → existing screen-id → no throw", () => {
    expect(boot({ cancelTarget: "after-form", extraScreens: ["after-form"] })).not.toThrow();
  });

  test("cancelTarget → unknown screen-id → throws", () => {
    expect(boot({ cancelTarget: "ghost-screen" })).toThrow(
      /cancelTarget "ghost-screen" does not resolve to a registered screen/,
    );
  });

  test("cancelTarget=false (button disabled) → no throw", () => {
    expect(boot({ cancelTarget: false })).not.toThrow();
  });

  // Without a react/native marker an extension section would render empty without an error.
  test("extension section without a component → throws (parity with entityEdit)", () => {
    const section = { kind: "extension", title: "Custom", component: {} };
    expect(boot({ sections: [section] })).toThrow(
      /\(actionForm\) extension section "Custom" has no component/,
    );
  });

  test("extension section with a react component → no throw", () => {
    const section = { kind: "extension", title: "Custom", component: { react: "Panel" } };
    expect(boot({ sections: [section] })).not.toThrow();
  });

  describe("wizard and draft", () => {
    const twoSteps = [
      { title: "Step 1", fields: ["note"] },
      { title: "Step 2", fields: ["priority"] },
    ];
    const wizard: ActionFormOverride = { mode: "wizard", sections: twoSteps };

    test.each<Rejected>([
      [
        "mode: wizard with only 1 section",
        { mode: "wizard", sections: [{ title: "Step 1", fields: ["note"] }] },
        /mode: "wizard" but only 1 section\(s\)/,
      ],
      [
        "mode: wizard with a section without a title",
        { mode: "wizard", sections: [twoSteps[0] ?? {}, { title: "", fields: ["priority"] }] },
        /sections\[1\] has no title/,
      ],
      [
        "draft: true without a mounted form-draft feature",
        { ...wizard, draft: true },
        /"form-draft" is not mounted/,
      ],
      ["draft: true without mode: 'wizard'", { draft: true }, /mode is not "wizard"/],
    ])("%s → throws", (_name, override, message) => {
      expect(boot(override)).toThrow(message);
    });

    test("mode: wizard with >= 2 titled sections → no throw", () => {
      expect(boot(wizard)).not.toThrow();
    });

    test("draft: true with a mounted form-draft feature → no throw", () => {
      const formDraft = defineFeature("form-draft", () => {});
      expect(boot({ ...wizard, draft: true }, formDraft)).not.toThrow();
    });
  });
});

describe("actionForm load", () => {
  function makeLoadFeature(opts: {
    readonly loadQuery: string;
    readonly submitPrefilled?: boolean;
    readonly drawerParams?: RowFieldExtractor;
  }) {
    return defineFeature("shop", (r) => {
      r.queryHandler(stubQuery("products"));
      r.queryHandler(
        stubQuery("product:detail", {
          schema: z.object({ id: z.string() }),
          result: { id: "p1", name: "Pen" },
        }),
      );
      r.writeHandler(
        stubWrite("rename", {
          schema: z.object({ id: z.string(), name: z.string() }),
          access: { roles: ["Admin"] },
          data: null,
        }),
      );
      r.screen({
        id: "product-projection",
        type: "projectionList",
        query: "shop:query:products",
        columns: ["name"],
        rowActions: [
          {
            kind: "drawer",
            id: "rename",
            label: "actions.rename",
            screen: "rename-form",
            params: opts.drawerParams ?? { pick: ["id"] },
          },
        ],
      });
      r.screen({
        id: "rename-form",
        type: "actionForm",
        handler: "shop:write:rename",
        fields: { id: { type: "text", required: true }, name: { type: "text", required: true } },
        layout: { sections: [{ fields: [{ field: "id", visible: false }, "name"] }] },
        load: { query: opts.loadQuery },
        ...(opts.submitPrefilled !== undefined && { submitPrefilled: opts.submitPrefilled }),
      });
    });
  }
  const loadQuery = "shop:query:product:detail";

  test("a registered load query passes boot", () => {
    expect(() => validateBoot([makeLoadFeature({ loadQuery })])).not.toThrow();
  });

  test("an unknown load query is rejected", () => {
    expect(() => validateBoot([makeLoadFeature({ loadQuery: "shop:query:nope" })])).toThrow(
      /Screen "rename-form" \(actionForm\) load query "shop:query:nope"/,
    );
  });

  test("a load form with submitPrefilled needs no navigate source for a hidden field", () => {
    expect(() =>
      validateBoot([makeLoadFeature({ loadQuery, submitPrefilled: true })]),
    ).not.toThrow();
  });

  test("a drawer passes only the row id: other params keys still need a form field", () => {
    const drawerParams = { pick: ["id", "nope"] };
    expect(() => validateBoot([makeLoadFeature({ loadQuery, drawerParams })])).toThrow(
      /params prefills "nope"/,
    );
  });
});

describe("actionForm undo and grouped multiSelect", () => {
  const undo = { handler: "shop:write:invoice:approve", payloadField: "id" };
  const grouped = (extra: object) => ({
    fields: { members: { type: "multiSelect", options: [], display: "grouped", ...extra } },
    sections: [{ title: "Members", fields: ["members"] }],
  });

  test("undo with a registered handler and successMessage boots", () => {
    expect(boot({ undo, successMessage: "shop.approved" })).not.toThrow();
  });

  test("grouped with optionsQuery boots", () => {
    expect(
      boot({
        ...grouped({ optionsQuery: "shop:query:member:options" }),
        queries: ["member:options"],
      }),
    ).not.toThrow();
  });

  test.each<Rejected>([
    [
      "an unregistered undo handler",
      { undo: { ...undo, handler: "shop:write:ghost" }, successMessage: "shop.approved" },
      /handler "shop:write:ghost" is not a registered write-handler/,
    ],
    ["undo without successMessage", { undo }, /sets undo without successMessage/],
    ["grouped without optionsQuery", grouped({}), /sets display "grouped" without optionsQuery/],
  ])("%s throws", (_name, override, message) => {
    expect(boot(override)).toThrow(message);
  });
});
