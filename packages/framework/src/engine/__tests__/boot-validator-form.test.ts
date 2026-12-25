import { describe, expect, test } from "bun:test";
import type {
  EditFieldSpec,
  EntityEditScreenDefinition,
  FormFieldDerivation,
  ScreenDefinition,
} from "@cosmicdrift/kumiko-types/screen";
import * as z from "zod";
import { createDateField, createEmbeddedListField, createEntity } from "../factories.ts";
import { withFormDerivations } from "../with-form-derivations.ts";
import {
  booting,
  editScreen,
  rawBooting,
  ruleIdsOf,
  stubQuery,
  stubWrite,
  textEntity,
  translate,
} from "./boot-fixtures.ts";
import { plaintextText } from "./plaintext-fields.ts";

type Obj = Record<string, unknown>;
type Fields = readonly (string | Obj)[];

// One cast for all forms, because many cases feed the validator deliberately invalid shapes.
const form = (id: string, handler: string, fields: Obj, sections: readonly Obj[], rest: Obj = {}) =>
  ({
    id,
    type: "actionForm",
    handler: `shop:write:${handler}`,
    fields,
    layout: { sections },
    ...rest,
  }) as ScreenDefinition;

describe("validateBoot — actionForm blocks", () => {
  const FIELDS = {
    note: { type: "text" },
    count: { type: "number" },
    hints: { type: "jsonb" },
    plan: { type: "select", options: ["a", "b"] },
    day: { type: "date" },
    memo: { type: "longText" },
  };
  const quick = (field: string, ...addDays: number[]) => ({
    field,
    quickChoices: addDays.map((n) => ({ label: "k.in", addDays: n })),
  });
  const textChips = (field: string, text = "k.text") => ({
    field,
    textChips: [{ label: "k.chip", text }],
  });
  const approveRules = (fields: Fields, rest: Obj = {}, ...more: Obj[]) =>
    ruleIdsOf(
      booting("shop", (r) => {
        const outputSchema = z.object({ buyerName: z.string() });
        r.queryHandler(stubQuery("draft", { result: {} }));
        r.queryHandler(stubQuery("order:detail", { outputSchema }));
        r.writeHandler(stubWrite("approve"));
        const sections = [{ id: "recipients", title: "s", fields }, ...more];
        r.screen(form("approve-form", "approve", FIELDS, sections, rest));
      }),
    );

  const query = "shop:query:draft";
  const chips = [{ label: "k.short", params: { style: "short" } }];
  const assist = (rest: Obj = {}, field = "note") => ({
    field,
    aiAssist: { query, resultField: "message", chips, ...rest },
  });
  const helpWith = (who: string) => ({
    fieldDescriptions: { note: { key: "k.help", params: { who } } },
  });
  const editor = (rest: Obj = {}) => ({ field: "note", editor: "document", ...rest });
  const LONG_NOTE = { fields: { ...FIELDS, note: { type: "longText" } } };
  const preview = (rest: Obj) => ({ preview: { query, ...rest } });
  const facts = [{ field: "n", label: "k.n" }];
  const FILE_LIST = { field: "rows", columns: [{ field: "doc", label: "k.doc", type: "file" }] };
  const badge = (field: string) => ({
    fieldBadges: { [field]: { label: "k.open", tone: "warn" } },
  });
  const summary = (field: string) => ({
    load: { query: "shop:query:order:detail" },
    summary: { title: "k.title", paramsFromLoad: [field] },
  });

  test.each<[Fields, Obj]>([
    [["note", "count"], helpWith("count")],
    [[assist({ prompt: { param: "instruction" } })], { fieldDescriptions: { note: "k.help" } }],
    [[{ field: "count", valueChips: { from: "hints" } }, "hints"], {}],
    [[assist({ contextFields: ["count"] }), "count"], {}],
    [[editor(), "count"], LONG_NOTE],
    [["note"], preview({ facts, section: "recipients" })],
    [["note"], preview({ list: FILE_LIST })],
    [[{ field: "plan", emptyLabel: "No plan" }], {}],
    [["note"], badge("note")],
    [["note"], summary("buyerName")],
    [[quick("day", 1, 7)], {}],
    [[textChips("memo")], {}],
    [[{ field: "day", prefill: { kind: "today", addDays: 3 } }], {}],
  ])("accepts %j with %j", (fields, rest) => {
    expect(approveRules(fields, rest)).toEqual([]);
  });

  test.each<[string, Fields, Obj]>([
    ["form/field-text-param-unknown-field", ["note", "count"], helpWith("nope")],
    ["form/field-description-unknown-field", ["note"], { fieldDescriptions: { ghost: "k" } }],
    ["form/ai-assist-field-type", [assist({}, "count")], {}],
    [
      "form/ai-assist-sensitive-field",
      [assist()],
      { fields: { note: { type: "text", sensitive: true } } },
    ],
    ["form/ai-assist-empty", [assist({ chips: undefined })], {}],
    ["form/ai-assist-chip-invalid", [assist({ chips: [{ label: "k.short", params: {} }] })], {}],
    ["form/ai-assist-result-field-empty", [assist({ resultField: "" })], {}],
    ["form/ai-assist-prompt-param-empty", [assist({ prompt: { param: " " } })], {}],
    ["form/ai-assist-context-field-unknown", [assist({ contextFields: ["ghost"] })], {}],
    ["query/not-registered", [assist({ query: "shop:query:ghost" })], {}],
    ["form/editor-field-type", [editor(), "count"], {}],
    [
      "form/editor-field-type",
      [editor({ fillAction: { query, label: "k.fill", resultField: "x" } }), "count"],
      LONG_NOTE,
    ],
    ["form/editor-field-type", [editor({ valueChips: { from: "count" } }), "count"], LONG_NOTE],
    ["action-form-preview/section-unknown", ["note"], preview({ facts, section: "ghost" })],
    [
      "form/value-chips-field-type",
      [{ field: "note", valueChips: { from: "hints" } }, "hints"],
      {},
    ],
    ["form/value-chips-unknown-field", [{ field: "count", valueChips: { from: "ghost" } }], {}],
    ["form/empty-label-field-type", [{ field: "note", emptyLabel: "No plan" }], {}],
    ["form/field-badge-unknown-field", ["note"], badge("ghost")],
    ["query/output-field-missing", ["note"], summary("ghost")],
    ["form/quick-choices-invalid", [quick("note", 1)], {}],
    ["form/quick-choices-invalid", [quick("day")], {}],
    ["form/quick-choices-invalid", [quick("day", 1, 1)], {}],
    ["form/quick-choices-invalid", [quick("day", 1.5)], {}],
    ["form/text-chips-invalid", [textChips("note")], {}],
    ["form/text-chips-invalid", [textChips("memo", " ")], {}],
  ])("%s: rejects %j with %j", (ruleId, fields, rest) => {
    expect(approveRules(fields, rest)).toEqual([ruleId]);
  });

  test.each([
    ["form/step-list-section-unsupported", { kind: "stepList" }],
    ["form/chart-section-unsupported", { kind: "chart", chart: { chart: "timeseries" } }],
  ])("%s", (ruleId, section) => {
    expect(approveRules(["note"], {}, { title: "Steps", field: "note", ...section })).toEqual([
      ruleId,
    ]);
  });
});

describe("validateBoot — actionForm derive", () => {
  const money = { type: "money", currency: { kind: "literal", code: "EUR" } } as const;
  const fields = {
    note: plaintextText,
    lines: createEmbeddedListField({
      amount: { type: "money", required: true },
      label: { type: "text", allowPlaintext: "test fixture value, not personal data" },
    }),
    single: { type: "embedded", schema: { amount: { type: "money" } } },
    net: money,
    vat: money,
    gross: money,
    rate: { type: "decimal", precision: 5, scale: 2 },
    count: { type: "number" },
    plain: { type: "number" },
  } as const;
  type Derive = Record<string, FormFieldDerivation>;

  const sum = (...from: string[]) => ({ op: "sum" as const, from });
  const multiply = (...from: string[]) => ({ op: "multiply" as const, from });
  const percent = (...from: string[]) => ({ op: "percent" as const, from });
  const listSum = (list: string, cell: string) => ({ op: "listSum" as const, list, cell });
  const amounts = listSum("lines", "amount");
  const nested = { ...amounts, whenEmpty: amounts } as unknown as FormFieldDerivation;

  const receiving = (derive: Derive, wrap: "own" | "foreign" | "none" = "own") => {
    const sections = [{ fields: Object.keys(fields) }];
    const screen = form("receive", "receive", fields, sections, { derive });
    const base = z.object({});
    const schemas = {
      none: () => base,
      own: () => withFormDerivations(base, { fields, derive }),
      foreign: () => withFormDerivations(base, { fields, derive: { ...derive } }),
    };
    return booting("shop", (r) => {
      r.writeHandler(stubWrite("receive", { schema: schemas[wrap]() }));
      r.screen(screen);
    });
  };

  test("a valid listSum with whenEmpty and a sum boots", () => {
    const vat = { ...amounts, whenEmpty: percent("net", "rate") };
    expect(receiving({ net: amounts, vat, gross: sum("net", "vat") })).not.toThrow();
  });

  test.each([
    ["not wrapped with withFormDerivations", "none"],
    ["wrapped with another screen's derive", "foreign"],
  ] as const)("rejects a handler schema %s", (_case, wrap) => {
    expect(receiving({ net: amounts }, wrap)).toThrow(/withFormDerivations\(schema, screen\)/);
  });

  test.each<[RegExp, Derive]>([
    [/key "ghost" is not a field/, { ghost: sum("net") }],
    [/must be money, number or decimal/, { note: sum("net") }],
    [/unknown source field "ghost"/, { net: sum("ghost") }],
    [/exactly two sources/, { net: percent("vat", "gross", "vat") }],
    [/unknown list field/, { net: listSum("ghost", "amount") }],
    [/embedded list field/, { net: listSum("single", "amount") }],
    [/money, number or decimal sub-field/, { net: listSum("lines", "label") }],
    [/source "note" must be money, number or decimal/, { net: sum("note") }],
    [/all money or all number\/decimal/, { net: sum("vat", "plain") }],
    [/needs a money target/, { count: sum("vat", "gross") }],
    [/needs a number\/decimal target/, { net: sum("plain", "count") }],
    [/at most one money source/, { net: multiply("vat", "gross") }],
    [/not the rate/, { net: percent("rate", "vat") }],
    [/money exactly when/, { count: multiply("vat", "plain") }],
    [/needs a money target/, { count: amounts }],
    [/cycle/, { net: sum("vat"), vat: sum("net") }],
    [/whenEmpty must not be a listSum/, { net: nested }],
  ])("%p: rejects %j", (message, derive) => {
    expect(receiving(derive)).toThrow(message);
  });
});

describe("validateBoot — entityEdit embeddedList, prefill and readOnly", () => {
  type Spec = Exclude<EditFieldSpec, string>;
  type Extra = Pick<EntityEditScreenDefinition, "readOnly">;

  const editing = (spec: Spec, extra: Extra = {}) =>
    rawBooting("demo", (r) => {
      const fields = {
        inspector: plaintextText,
        day: createDateField(),
        checkpoints: createEmbeddedListField({
          text: { type: "text", allowPlaintext: "test fixture value, not personal data" },
          result: { type: "select", options: ["ok", "bad"], display: "radio" },
        }),
      };
      r.entity(createEntity({ name: "protocol", table: "Protocols", fields }));
      const layout = { sections: [{ fields: [spec] }] };
      r.screen(editScreen("protocol-edit", "protocol", [], { ...extra, layout }));
      const labels = Object.keys(fields).map((field) => `demo:entity:protocol:field:${field}`);
      translate(r, "screen:protocol-edit.title", ...labels);
    });
  const cells = (embeddedList: Spec["embeddedList"]): Spec => ({
    field: "checkpoints",
    embeddedList,
  });
  const inspector: Spec = { field: "inspector" };
  const user = (property: "displayName" | "email") => ({ kind: "currentUser", property }) as const;

  test.each<[Spec]>([
    [cells({ readOnlyCells: ["text"], fixedRows: true })],
    [cells({ readOnlyCells: ["text"], cardHiddenCells: ["text"] })],
    [{ field: "day", prefill: { kind: "today" } }],
    [{ field: "inspector", prefill: user("displayName") }],
  ])("accepts %j", (spec) => {
    expect(editing(spec)).not.toThrow();
  });

  test.each<[RegExp, Spec, Extra]>([
    [/embeddedList, which only applies/, { ...inspector, embeddedList: { fixedRows: true } }, {}],
    [/readOnlyCells names "nope"/, cells({ readOnlyCells: ["nope"] }), {}],
    [/cardHiddenCells names "nope"/, cells({ cardHiddenCells: ["nope"] }), {}],
    [/cardHiddenCells names "text", which is editable/, cells({ cardHiddenCells: ["text"] }), {}],
    [/prefill "today" needs a date field/, { ...inspector, prefill: { kind: "today" } }, {}],
    [
      /addDays must be a whole number/,
      { field: "day", prefill: { kind: "today", addDays: 0.5 } },
      {},
    ],
    [/currentUser\.email does not fit/, { field: "day", prefill: user("email") }, {}],
    [/readOnly condition field "ghost"/, inspector, { readOnly: { field: "ghost", eq: true } }],
    [/readOnly has an "all" condition with 0 entries/, inspector, { readOnly: { all: [] } }],
  ])("%p: rejects %j with %j", (message, spec, extra) => {
    expect(editing(spec, extra)).toThrow(message);
  });
});

describe("validateBoot — actionForm prefill fields and redirect handOff", () => {
  const paying = (rest: Obj) =>
    booting("shop", (r) => {
      const step = (id: string, extra: Obj = {}) => {
        const schema = z.object({ code: z.string() });
        r.writeHandler(stubWrite(id, { schema }));
        const sections = [{ title: "x", fields: ["code"] }];
        const fields = { code: { type: "text" } };
        r.screen(form(id, id, fields, sections, { dormant: true, ...extra }));
      };
      step("step-two");
      step("record-payment", rest);
    });
  const redirect = { screen: "step-two", handOff: true };

  test("handOff with searchParams boots", () => {
    expect(paying({ redirect: { ...redirect, searchParams: { code: "code" } } })).not.toThrow();
  });

  test.each<[RegExp, Obj]>([
    // The builder derives urlPrefillFields, an author must not set it.
    [
      /Screen "record-payment" \(actionForm\) sets urlPrefillFields/,
      { urlPrefillFields: ["code"] },
    ],
    [/linkPrefillFields names unknown field "nope"/, { linkPrefillFields: ["nope"] }],
    [/handOff.*no searchParams/, { redirect }],
  ])("%p: rejects %j", (message, rest) => {
    expect(paying(rest)).toThrow(message);
  });
});

describe("validateBoot — wizard layout options", () => {
  const editing = (sections: Obj[], wizard?: Obj, mode?: string) =>
    booting("shop", (r) => {
      r.entity(textEntity("product", ["name", "note"]));
      const layout = { mode, sections, ...(wizard && { wizard }) };
      r.screen({ id: "product-edit", type: "entityEdit", entity: "product", layout } as never);
    });
  const steps = (first: Obj = {}) => [
    { title: "Step 1", fields: ["name"], ...first },
    { title: "Step 2", fields: ["note"] },
  ];
  // An actionForm whose steps are all extensions: the names come from the screen's own fields.
  const extending = (first: Obj, wizard: Obj = {}) =>
    booting("shop", (r) => {
      r.writeHandler(stubWrite("create", { schema: z.object({ name: z.string() }) }));
      const component = { react: { __component: "demo-step" } };
      const sections = [{ title: "Step 1", ...first }, { title: "Step 2" }].map((step) => ({
        kind: "extension",
        component,
        ...step,
      }));
      const layout = { mode: "wizard", sections, wizard };
      r.screen(form("create-form", "create", { name: plaintextText }, [], { layout }));
    });
  const disabledWhen = (field: string) => ({ submitDisabledWhen: { field, eq: "x" } });

  test("valid wizard options boot, on an entityEdit and on an actionForm of extension steps", () => {
    const aside = { upNext: true, finishDescription: "shop.finish" };
    const wizard = { aside, saveAndCloseOnCreate: true, ...disabledWhen("note") };
    expect(editing(steps({ summaryField: "name" }), wizard, "wizard")).not.toThrow();
    const step = { summaryField: "name", subtitle: "shop.s1", description: "d" };
    expect(extending(step, disabledWhen("name"))).not.toThrow();
  });

  const NOT_WIZARD = /wizard-only layout option but mode is not "wizard"/;

  test.each<[string, RegExp, () => void]>([
    [
      "summaryField outside the section",
      /summaryField "note", which is not a field of that section/,
      editing(steps({ summaryField: "note" }), undefined, "wizard"),
    ],
    [
      "submitDisabledWhen on an unknown field",
      /submitDisabledWhen names field "ghost"/,
      editing(steps(), disabledWhen("ghost"), "wizard"),
    ],
    ["wizard options elsewhere", NOT_WIZARD, editing(steps(), { saveAndCloseOnCreate: true })],
    ["summaryField elsewhere", NOT_WIZARD, editing(steps({ summaryField: "name" }))],
    [
      "submitDisabledWhen outside the actionForm's fields",
      /submitDisabledWhen names field "ghost"/,
      extending({}, disabledWhen("ghost")),
    ],
    [
      "an extension summaryField outside the actionForm's fields",
      /extension section "Step 1" sets summaryField "ghost"/,
      extending({ summaryField: "ghost" }),
    ],
  ])("rejects %s", (_name, message, boot) => {
    expect(boot).toThrow(message);
  });
});
