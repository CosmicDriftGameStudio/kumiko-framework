import { describe, expect, test } from "bun:test";
import { templateVariable } from "@cosmicdrift/kumiko-framework/engine";
import { validateTemplatePlaceholders, variablesFromSchema } from "../template-validation";

const variables = {
  name: templateVariable.text({ required: true }),
  total: templateVariable.money(),
  lines: templateVariable.list({ label: templateVariable.text() }),
};

function validate(
  body: string,
  meta: {
    subject: string;
    previewText?: string;
    headerChip?: string;
    tone?: string;
    footerNote?: string;
  } | null = null,
) {
  return validateTemplatePlaceholders({ kind: "mail", body, meta, variables });
}

describe("validateTemplatePlaceholders", () => {
  test("declared variables are used, system placeholders and logo are always allowed", () => {
    const result = validate(
      '<p><span data-variable="name"></span> <span data-variable="tenantName"></span></p><img data-resource="logo" src="x">',
    );
    expect(result).toEqual({
      unknown: [],
      missingRequired: [],
      used: ["name"],
      unknownResources: [],
    });
  });

  test("unknown variables and link placeholders are reported", () => {
    const result = validate('<span data-variable="nope"></span><a href="{{gone}}">x</a>');
    expect(result.unknown).toEqual(["gone", "nope"]);
  });

  test("a dotted path under a declared variable or list item field is unknown", () => {
    const result = validate(
      '<span data-variable="total.amount"></span><a href="{{name.first}}">x</a><table><tr data-each="lines"><td><span data-variable="label.sub"></span></td></tr></table>',
    );
    expect(result.unknown).toEqual(["label.sub", "name.first", "total.amount"]);
  });

  test("a resource key without an uploaded file is a separate warning, not an unknown", () => {
    const result = validate('<img data-resource="other"><img data-resource="logo">');
    expect(result.unknown).toEqual([]);
    expect(result.unknownResources).toEqual(["other"]);
    const known = validateTemplatePlaceholders({
      kind: "mail",
      body: '<img data-resource="other">',
      meta: null,
      variables,
      resourceKeys: ["other"],
    });
    expect(known.unknownResources).toEqual([]);
  });

  test("missing required variables are listed", () => {
    expect(validate("<p>x</p>").missingRequired).toEqual(["name"]);
  });

  test("list rows count the list as used and item fields as known", () => {
    const result = validate(
      '<span data-variable="name"></span><table><tr data-each="lines"><td><span data-variable="label"></span></td></tr></table>',
    );
    expect(result.unknown).toEqual([]);
    expect(result.used).toEqual(["lines", "name"]);
  });

  test("an each row for a non-list is unknown", () => {
    expect(validate('<table><tr data-each="name"><td>x</td></tr></table>').unknown).toEqual([
      "name",
    ]);
  });

  test("meta placeholders are checked; only plain expressions are allowed", () => {
    expect(validate("<p>x</p>", { subject: "Hi {{name}}" }).used).toEqual(["name"]);
    expect(validate("<p>x</p>", { subject: "Hi {{nope}}" }).unknown).toEqual(["nope"]);
    expect(validate("<p>x</p>", { subject: "{{#each lines}}" }).unknown).not.toEqual([]);
    expect(validate("<p>x</p>", { subject: "{{{name}}}" }).unknown).not.toEqual([]);
  });

  test("a balanced if/else around known variables is allowed in meta, an unbalanced one is not", () => {
    const balanced = validate("<p>x</p>", {
      subject: "{{#if name}}For {{name}}{{else}}For you{{/if}}",
    });
    expect(balanced.unknown).toEqual([]);
    expect(balanced.used).toEqual(["name"]);
    expect(validate("<p>x</p>", { subject: "{{#if nope}}a{{/if}}" }).unknown).toEqual(["nope"]);
    expect(validate("<p>x</p>", { subject: "{{/if}} a" }).unknown).toEqual(["{{/if}}"]);
  });

  test("a closing if before its opening one is rejected", () => {
    const result = validate("<p>x</p>", { subject: "{{/if}} a {{#if name}}" });
    expect(result.unknown).toEqual(["{{#if name}}", "{{/if}}"]);
  });

  test("an else outside an if is rejected", () => {
    expect(validate("<p>x</p>", { subject: "a {{else}} b" }).unknown).toEqual(["{{else}}"]);
  });

  test("a second else in one if is rejected", () => {
    const result = validate("<p>x</p>", { subject: "{{#if name}}a{{else}}b{{else}}c{{/if}}" });
    expect(result.unknown).toEqual(["{{else}}"]);
  });

  test("chip, tone and footer note are checked like the subject", () => {
    const result = validate("<p>x</p>", {
      subject: "S",
      headerChip: "{{name}}",
      tone: "{{nope}}",
      footerNote: "{{#if name}}",
    });
    expect(result.used).toEqual(["name"]);
    expect(result.unknown).toContain("nope");
    expect(result.unknown).toContain("{{#if name}}");
  });

  test("a steps block counts its variable as used and reports an unknown one", () => {
    expect(validate('<div data-steps="name"><span data-step="a">A</span></div>').used).toEqual([
      "name",
    ]);
    expect(validate('<div data-steps="stage"><span data-step="a">A</span></div>').unknown).toEqual([
      "stage",
    ]);
  });

  test("a steps variable belongs to data-steps only", () => {
    const check = (body: string, subject = "S") =>
      validateTemplatePlaceholders({
        kind: "mail",
        body,
        meta: { subject },
        variables: { stage: templateVariable.steps({ required: true }) },
      });
    expect(check('<div data-steps="stage"><span data-step="a">A</span></div>').used).toEqual([
      "stage",
    ]);
    expect(check('<span data-variable="stage"></span>').unknown).toEqual(["stage"]);
    expect(check("<p>x</p>", "{{stage}}").unknown).toEqual(["stage"]);
  });

  test("prototype names are not declared variables", () => {
    expect(validate('<span data-variable="constructor"></span>').unknown).toEqual(["constructor"]);
  });
});

describe("variablesFromSchema", () => {
  test("keeps a stored richText variable with its label and example", () => {
    expect(
      variablesFromSchema({ body: { type: "richText", label: "Body", example: "<p>x</p>" } }),
    ).toEqual({ body: { type: "richText", label: "Body", example: "<p>x</p>" } });
  });

  test("bare strings are legacy text variables, junk is dropped", () => {
    expect(variablesFromSchema({ a: "string", b: { type: "money" }, c: 42 })).toEqual({
      a: { type: "text" },
      b: { type: "money" },
    });
  });

  test("label and example survive, so the preview can use them as sample values", () => {
    expect(
      variablesFromSchema({
        number: { type: "text", label: "Nummer", example: "R-77" },
        total: { type: "money", example: { amount: 12, currency: "EUR" } },
        rows: { type: "list", item: { name: { type: "text" } }, example: [{ name: "A" }] },
      }),
    ).toEqual({
      number: { type: "text", label: "Nummer", example: "R-77" },
      total: { type: "money", example: { amount: 12, currency: "EUR" } },
      rows: { type: "list", item: { name: { type: "text" } }, example: [{ name: "A" }] },
    });
  });
});

describe("validateTemplatePlaceholders :: data-if", () => {
  test("a condition on an undeclared variable is reported, a declared one counts as used", () => {
    const result = validate('<p data-if="total">x</p><p data-if="vanished">y</p>');
    expect(result.unknown).toEqual(["vanished"]);
    expect(result.used).toEqual(["total"]);
  });

  test("a condition inside a list row checks item fields, on the row itself the root", () => {
    const result = validate(
      '<table><tr data-each="lines" data-if="label"><td><p data-if="label">x</p></td></tr></table>',
    );
    expect(result.unknown).toEqual(["label"]);
  });
});

describe("validateTemplatePlaceholders :: images", () => {
  const withPhotos = { ...variables, photos: templateVariable.images() };
  const run = (body: string) =>
    validateTemplatePlaceholders({ kind: "document-pdf", body, meta: null, variables: withPhotos });

  test("an images block counts a declared images variable as used", () => {
    expect(run('<div data-images="photos"></div>')).toMatchObject({
      used: ["photos"],
      unknown: [],
    });
  });

  test("an images block bound to a text or undeclared variable is unknown", () => {
    expect(run('<div data-images="name"></div>').unknown).toEqual(["name"]);
    expect(run('<div data-images="gone"></div>').unknown).toEqual(["gone"]);
  });

  test("an images variable used as text is unknown", () => {
    expect(run('<span data-variable="photos"></span>').unknown).toEqual(["photos"]);
  });
});

describe("company placeholders by kind", () => {
  const body = '<span data-variable="companyIban"></span><span data-variable="imprint"></span>';
  const run = (kind: string) =>
    validateTemplatePlaceholders({ kind, body, meta: null, variables: {} }).unknown;

  test("PDF kinds offer company data but not imprint", () => {
    for (const kind of ["document-pdf", "pdf-layout"]) {
      expect(run(kind)).toEqual(["imprint"]);
    }
  });

  test("mail keeps imprint and has no company data", () => {
    expect(run("mail")).toEqual(["companyIban"]);
  });
});
