import { describe, expect, test } from "bun:test";
import { compileDocumentBodyToHandlebars } from "@cosmicdrift/kumiko-bundled-features/template-resolver";
import { templateVariable } from "@cosmicdrift/kumiko-framework/engine";
import type { RendererContext } from "../../renderer-foundation/index.ts";
import {
  compileDocumentSource,
  createDocumentHandlebars,
  readCompanyName,
  withTextLineBreaks,
} from "../document-kit";

function renderInvoiceLine(locale: string): string {
  const hbs = createDocumentHandlebars({ locale, currency: "EUR" });
  return compileDocumentSource(
    hbs,
    "{{date invoiceDate}} | {{money total}}",
  )({
    invoiceDate: "2026-10-01",
    total: 78000,
  });
}

describe("renderer-mail-html :: document format", () => {
  test("a German template prints the long German date and German money", () => {
    expect(renderInvoiceLine("de")).toBe("1. Oktober 2026 | 780,00 €");
  });

  test("an English template prints the long English date and English money", () => {
    expect(renderInvoiceLine("en")).toBe("October 1, 2026 | €780.00");
  });
});

describe("renderer-mail-html :: date helper", () => {
  const hbs = createDocumentHandlebars({ locale: "de", currency: "EUR" });
  const renderDate = (value: unknown) => compileDocumentSource(hbs, "{{date value}}")({ value });

  test("a datetime with an offset keeps the calendar date of its wall clock", () => {
    expect(renderDate("2026-10-18T00:30:00+02:00")).toBe("18. Oktober 2026");
    expect(renderDate("2026-10-17T23:30:00-05:00")).toBe("17. Oktober 2026");
  });

  test("a UTC datetime and epoch milliseconds use the UTC date", () => {
    expect(renderDate("2026-10-18T00:30:00Z")).toBe("18. Oktober 2026");
    expect(renderDate(Date.UTC(2026, 9, 18, 0, 30))).toBe("18. Oktober 2026");
  });
});

describe("renderer-mail-html :: date helper dateStyle", () => {
  const hbs = createDocumentHandlebars({ locale: "de", currency: "EUR" });
  const render = (source: string) => compileDocumentSource(hbs, source)({ value: "2026-10-18" });

  test("short prints the numeric date, long and an unknown style print the long date", () => {
    expect(render('{{date value dateStyle="short"}}')).toBe("18.10.2026");
    expect(render('{{date value dateStyle="long"}}')).toBe("18. Oktober 2026");
    expect(render('{{date value dateStyle="medium"}}')).toBe("18. Oktober 2026");
  });
});

describe("renderer-mail-html :: date helper with time", () => {
  const renderWith = (timeZone: string | undefined, value: unknown) =>
    compileDocumentSource(
      createDocumentHandlebars({
        locale: "de",
        currency: "EUR",
        ...(timeZone !== undefined && { timeZone }),
      }),
      "{{date value time=true}}",
    )({ value });

  test("a call without a value or with a stray argument renders instead of throwing", () => {
    const hbs = createDocumentHandlebars({ locale: "de", currency: "EUR" });
    expect(() => compileDocumentSource(hbs, "{{date}}")({})).not.toThrow();
    expect(compileDocumentSource(hbs, '{{date value "x"}}')({ value: "2026-10-18" })).toBe(
      "18. Oktober 2026",
    );
  });

  test("an instant prints its time in the tenant zone, UTC without one", () => {
    expect(renderWith("Europe/Berlin", "2026-10-18T00:30:00Z")).toBe("18. Oktober 2026 um 02:30");
    expect(renderWith(undefined, "2026-10-18T00:30:00Z")).toBe("18. Oktober 2026 um 00:30");
  });

  test("an offset datetime keeps its own wall clock, a date-only value has no time", () => {
    expect(renderWith("Asia/Tokyo", "2026-10-18T00:30:00+02:00")).toBe("18. Oktober 2026 um 00:30");
    expect(renderWith("Europe/Berlin", "2026-10-18")).toBe("18. Oktober 2026");
  });

  test("without time=true the zone changes nothing", () => {
    const hbs = createDocumentHandlebars({ locale: "de", currency: "EUR", timeZone: "Asia/Tokyo" });
    expect(compileDocumentSource(hbs, "{{date value}}")({ value: "2026-10-18T20:30:00Z" })).toBe(
      "18. Oktober 2026",
    );
  });
});

describe("renderer-mail-html :: richText helper", () => {
  const hbs = createDocumentHandlebars({ locale: "de", currency: "EUR" });
  const render = (source: string, data: Record<string, unknown>) =>
    compileDocumentSource(hbs, source)(data);

  test("keeps bold, italic, lists and links", () => {
    const out = render("{{richText body}}", {
      body: '<p><strong>fett</strong> <em>kursiv</em></p><ul><li>eins</li></ul><p><a href="https://example.com/x">Link</a></p>',
    });
    expect(out).toContain("<strong>fett</strong>");
    expect(out).toContain("<em>kursiv</em>");
    expect(out).toContain("<ul><li>");
    expect(out).toContain('href="https://example.com/x"');
  });

  test.each([
    ["script element", "<p>hi</p><script>alert(1)</script>"],
    ["event handler", '<p onclick="alert(1)">hi</p>'],
    ["javascript link", '<p><a href="javascript:alert(1)">x</a></p>'],
  ])("hostile markup (%s) is never emitted as live HTML", (_label, body) => {
    const out = render("{{richText body}}", { body });
    expect(out).not.toContain("<script");
    expect(out).not.toContain("<p onclick");
    expect(out).not.toContain('href="javascript:');
    expect(out).toContain("&lt;");
  });

  test("tiptap output from the reply composer renders as HTML, not escaped text", () => {
    const out = render("{{richText body}}", {
      body: '<p>Hallo <strong>Frau Meier</strong>,</p><ul><li><p>eins</p></li><li><p>zwei</p></li></ul><p>Siehe <a target="_blank" rel="noopener noreferrer nofollow" href="https://example.com">Link</a>, <em>danke</em>.</p>',
    });
    expect(out).toContain("<strong>Frau Meier</strong>");
    expect(out).toContain("<li><p>zwei</p></li>");
    expect(out).toContain('href="https://example.com"');
    expect(out).not.toContain("&lt;");
  });

  test("tiptap paragraphs with a class attribute render as HTML", () => {
    const out = render("{{richText body}}", {
      body: '<p class="text-sm">Hallo <strong>Frau Meier</strong></p>',
    });
    expect(out).toContain("<strong>Frau Meier</strong>");
    expect(out).not.toContain("&lt;");
  });

  test("a plain variable carrying markup stays escaped", () => {
    expect(render("{{body}}", { body: "<b>x</b>" })).toBe("&lt;b&gt;x&lt;/b&gt;");
  });

  const variables = { body: templateVariable.richText() };
  const renderBody = (documentHtml: string, body: string) =>
    render(compileDocumentBodyToHandlebars(documentHtml, variables), { body });

  test("a paragraph holding only the value renders the value's paragraphs, never nested", () => {
    expect(renderBody('<p><span data-variable="body"></span></p>', "Wir prüfen das.")).toBe(
      "<div><p>Wir prüfen das.</p></div>",
    );
    expect(
      renderBody('<p><span data-variable="body"></span></p>', "<p>Erstens.</p><p>Zweitens.</p>"),
    ).toBe("<div><p>Erstens.</p><p>Zweitens.</p></div>");
  });

  test("inside a line of text the value's paragraphs become line breaks", () => {
    const out = renderBody(
      '<p>Hinweis: <span data-variable="body"></span></p>',
      "<p>Erstens.</p><p><strong>Zweitens.</strong></p>",
    );
    expect(out).toBe("<p>Hinweis: Erstens.<br><strong>Zweitens.</strong></p>");
  });

  test("a missing value leaves no empty block behind", () => {
    expect(renderBody('<p><span data-variable="body"></span></p><p>Danke</p>', "")).toBe(
      "<p>Danke</p>",
    );
  });

  test("a missing or non-string value renders nothing", () => {
    expect(render("{{richText body}}", {})).toBe("");
    expect(render("{{richText body}}", { body: 5 })).toBe("");
  });
});

describe("renderer-mail-html :: steps block", () => {
  const body =
    '<div data-steps="stage"><span data-step="reported">Gemeldet</span><span data-step="investigating">Untersucht</span><span data-step="resolved">Behoben</span></div>';

  function renderSteps(stage: unknown): string {
    const hbs = createDocumentHandlebars({ locale: "de", currency: "EUR" });
    const source = compileDocumentBodyToHandlebars(body, {}, { stepsColor: "#F2B53A" });
    return compileDocumentSource(hbs, source)({ stage });
  }

  function barColors(html: string): readonly string[] {
    return [...html.matchAll(/border-radius:2px;background-color:(#[0-9A-Fa-f]{6})/g)].map(
      (match) => match[1] ?? "",
    );
  }

  test("stages up to the current one are filled, the current label is bold", () => {
    const html = renderSteps("investigating");
    expect(barColors(html)).toEqual(["#F2B53A", "#F2B53A", "#ECEDEA"]);
    expect(html).toMatch(/color:#0B0D12;font-weight:600">Untersucht/);
    expect(html).toMatch(/color:#5A6170;font-weight:400">Behoben/);
  });

  test("a list of passed keys drops the earlier stages that were never reported", () => {
    const html = renderSteps(["reported", "resolved"]);
    expect(html).not.toContain("Untersucht");
    expect(html).toContain("Gemeldet");
    expect(barColors(html)).toEqual(["#F2B53A", "#F2B53A"]);

    const open = renderSteps(["reported"]);
    expect(open).toContain("Behoben");
    expect(barColors(open)).toEqual(["#F2B53A", "#ECEDEA", "#ECEDEA"]);
  });

  test("an unknown or missing stage leaves every stage open", () => {
    expect(barColors(renderSteps("closed"))).toEqual(["#ECEDEA", "#ECEDEA", "#ECEDEA"]);
    expect(barColors(renderSteps(undefined))).toEqual(["#ECEDEA", "#ECEDEA", "#ECEDEA"]);
    expect(barColors(renderSteps({ toString: () => "resolved" }))).toEqual([
      "#ECEDEA",
      "#ECEDEA",
      "#ECEDEA",
    ]);
  });
});

describe("renderer-mail-html :: author conditions and percent", () => {
  const variables = {
    discount: templateVariable.percent(),
    note: templateVariable.text(),
    lines: templateVariable.list({
      label: templateVariable.text(),
      extra: templateVariable.text(),
    }),
  };
  const body =
    '<p>Total</p><p data-if="discount">Discount <span data-variable="discount"></span> applies.</p><p data-if="note">Note</p><table><tbody><tr data-each="lines"><td><p><span data-variable="label"></span></p><p data-if="extra">+</p></td></tr></tbody></table>';

  function render(locale: string, values: Record<string, unknown>): string {
    const source = compileDocumentBodyToHandlebars(body, variables);
    return compileDocumentSource(
      createDocumentHandlebars({ locale, currency: "EUR" }),
      source,
    )(values);
  }

  test("a conditional block shows only with a value, a percent of 0 still counts", () => {
    expect(render("en", { discount: 12, lines: [] })).toContain("Discount 12% applies.");
    expect(render("en", { discount: 0, lines: [] })).toContain("Discount 0% applies.");
    const withoutValues = render("en", { lines: [] });
    expect(withoutValues).not.toContain("Discount");
    expect(withoutValues).not.toContain("Note");
    expect(withoutValues).toContain("Total");
  });

  test("percent follows the mail locale", () => {
    expect(render("de", { discount: 12, lines: [] })).toContain("Discount 12 % applies.");
    expect(render("de", { discount: 7.5, lines: [] })).toContain("7,5 %");
  });

  test("a condition inside a list row checks the row field", () => {
    const html = render("en", { lines: [{ label: "A", extra: "y" }, { label: "B" }] });
    expect(html.match(/<p>\+<\/p>/g)?.length).toBe(1);
  });
});

describe("renderer-mail-html :: richTextPlain helper", () => {
  const hbs = createDocumentHandlebars({ locale: "de", currency: "EUR" });

  test("strips markup and link targets", () => {
    const out = compileDocumentSource(
      hbs,
      "{{richTextPlain note}}",
    )({ note: '<p>Hallo <strong>Frau Meier</strong> <a href="https://x.example">Link</a></p>' });
    expect(out).toBe("Hallo Frau Meier Link");
  });

  test("a non-string value renders empty", () => {
    expect(compileDocumentSource(hbs, "{{richTextPlain note}}")({ note: 5 })).toBe("");
  });
});

describe("renderer-mail-html :: line breaks in text variables", () => {
  const variables = { text: templateVariable.text(), url: templateVariable.link() };
  const hbs = createDocumentHandlebars({ locale: "en", currency: "EUR" });
  const source = compileDocumentBodyToHandlebars(
    '<p><span data-variable="text"></span></p>',
    variables,
  );

  test("a blank line and markup in the value stay escaped and come out as breaks", () => {
    const html = compileDocumentSource(
      hbs,
      source,
    )(withTextLineBreaks(hbs, { text: "Hello,\r\n\r\n<b>two</b>\nBye" }, variables));
    expect(html).toContain("Hello,<br><br>&lt;b&gt;two&lt;/b&gt;<br>Bye");
    expect(html).not.toContain("<b>");
  });

  test("a single-line value and a link variable stay untouched", () => {
    const context = { text: "one line", url: "https://example.com/a\nb" };
    expect(withTextLineBreaks(hbs, context, variables)).toEqual(context);
  });
});

describe("renderer-mail-html :: company name", () => {
  const context = (entered: string): RendererContext => {
    // Stubs only what readCompanyName touches: the company key, and a branding title as fallback.
    const registry = {
      getConfigKey: () => ({}),
      getFeature: () => undefined,
    } as unknown as RendererContext["registry"];
    return {
      db: {} as RendererContext["db"],
      registry,
      tenantId: "00000000-0000-4000-8000-000000000001" as RendererContext["tenantId"],
      config: (async (key: string) =>
        key === "tenant:config:company-name"
          ? entered
          : key.endsWith(":title")
            ? "Fallback GmbH"
            : "") as RendererContext["config"],
    };
  };

  test("the entered company name wins", async () => {
    expect(await readCompanyName(context("Maler Müller"))).toBe("Maler Müller");
  });

  test("an empty company name falls back to the tenant's name", async () => {
    expect(await readCompanyName(context("  "))).toBe("Fallback GmbH");
  });
});
