// What the layout of a printed document decides: margins, type, frames, letterhead and print marks.

import { beforeAll, describe, expect, test } from "bun:test";
import { userOfNewTenant } from "@cosmicdrift/kumiko-testing/helpers";
import { pdf } from "../../template-resolver/__tests__/template-stage.ts";
import {
  DEFAULT_PDF_LAYOUT_SLUG_CONFIG_KEY,
  TemplateResolverHandlers,
} from "../../template-resolver/index.ts";
import { headed, LETTERHEAD, PRINTED_PDF, pdfLayout, pdfSuite } from "./pdf-stage.ts";

const { stack, service, saveSystem, saveOwn, linkImage, configure, print, ...suite } = pdfSuite({
  tenantEditable: [{ kind: "pdf-layout", slug: "own-default", access: { roles: ["TenantAdmin"] } }],
});

const BLEEDING = [
  '<div data-header><img data-resource="logo" data-bleed alt="Kopf"></div>',
  "<div data-content></div><div data-footer><p>Fuss</p></div>",
].join("");
const MARKS = { foldMarks: "din-a", cornerMarks: true, paperColor: "#f4f1e2" };
const BLEED_SHOWN = "img[data-bleed]{position:absolute;top:0";
const BLEED_HIDDEN = "img[data-bleed]{display:none}";

beforeAll(async () => {
  const styled = {
    margins: { top: 40, left: 30 },
    fontFamily: "calibri",
    fontSizePt: 10,
    textColor: "#223344",
    tableStyle: "lines",
    tableHeaderBackground: "#eeeeee",
  };
  const skippedFirstPage = {
    headerOnFirstPage: false,
    foldMarks: "din-a",
    tableLineColor: "#336699",
    tableStyle: "lines",
  };
  await saveSystem(pdfLayout("styled", LETTERHEAD, { meta: styled }));
  await saveSystem(pdfLayout("configured", LETTERHEAD, { meta: { fontFamily: "cambria" } }));
  await saveSystem(pdfLayout("default", headed("Standard Briefkopf")));
  const withFooter = headed("Briefkopf").replace("data-footer>", "data-footer><p>Fuss</p>");
  await saveSystem(pdfLayout("skipped-first-page", withFooter, { meta: skippedFirstPage }));
  for (const [slug, meta] of [
    ["bleeding", {}],
    ["marked", MARKS],
    ["marked-postal", { ...MARKS, postal: true }],
  ] as const) {
    const { id } = await saveSystem(pdfLayout(slug, BLEEDING, { meta }));
    await linkImage(id, "logo");
  }
  const meta = { layoutSlug: "marked", pageFormat: "A4" };
  await saveSystem(pdf("marked-sheet", { content: "<p>x</p>", meta }));
});

const printed = (meta: object, content = "<p>x</p>", user = userOfNewTenant()) =>
  suite.printedDraft({ content, meta, variableSchema: {} }, user);

test.each([
  ["the fallback for sides nobody sets", "letterhead", { left: 12 }, [30, 12, 20]],
  ["the layout's", "styled", undefined, [40, 30, 20]],
  ["the template's before the layout's, per side", "styled", { top: 50 }, [50, 30, 20]],
])("the margins are %s", async (_source, layoutSlug, margins, [top, left, bottom]) => {
  const { options } = await printed({ layoutSlug, ...(margins && { margins }) });
  expect(options.marginMm).toMatchObject({ top, left, bottom });
});

test("the layout's font, size, color and table style reach the CSS and the regions", async () => {
  const { html, options } = await printed({ layoutSlug: "styled" });
  const font = "font-family:Carlito,Calibri,sans-serif";
  const css = [font, "font-size:10pt", "color:#223344", "th{background-color:#eeeeee}"];
  for (const rule of css) expect(html).toContain(rule);
  expect(options.headerTemplate).toContain(font);
});

describe("a frame", () => {
  const LOWERED_FIRST_PAGE = "@page:first{margin-top:10mm}";
  const spacer = (height: string) => `class="kumiko-frame-flow" style="height:${height}"`;
  const printedFrame = async (y: number, flow = "") => {
    const position = `data-x="20" data-y="${y}" data-width="80" data-height="30"`;
    const frame = `<div data-frame ${position}${flow}><p>Adresse</p></div><p>Fliesstext</p>`;
    const { html } = await printed({ layoutSlug: "styled" }, frame);
    expect(html).toContain('class="kumiko-frame"');
    return html;
  };
  const OVER_TEXT = ' data-frame-flow="over"';

  test("above the top margin lowers the first page margin and reserves flow space", async () => {
    const html = await printedFrame(10);
    expect(html).toContain(LOWERED_FIRST_PAGE);
    expect(html).toContain(spacer("38mm"));
  });

  test("inside the margin area leaves the first page alone", async () => {
    expect(await printedFrame(60)).not.toContain("@page:first");
  });

  test("over the text in the top margin keeps the text at the margin", async () => {
    const html = await printedFrame(10, OVER_TEXT);
    expect(html).toContain(LOWERED_FIRST_PAGE);
    expect(html).toContain(spacer("30mm"));
  });

  test("over the text below the top margin adds no spacer", async () => {
    expect(await printedFrame(60, OVER_TEXT)).not.toContain('class="kumiko-frame-flow"');
  });
});

test("header and footer have no Chromium padding, a bleed image reaches the edge", async () => {
  const { options } = await printed({ layoutSlug: "bleeding" });
  expect(options.headerTemplate).toContain("#header,#footer{padding:0!important}");
  expect(options.headerTemplate).toContain(BLEED_SHOWN);
  expect(options.footerTemplate).toContain("padding:0mm");
});

test("a header that skips page 1 is a second print without it", async () => {
  await suite.previewPdf({
    content: "<table><tr><td>Zelle</td></tr></table>",
    meta: { layoutSlug: "skipped-first-page" },
    variableSchema: {},
  });
  const [allPages, firstPage, ...more] = service.requests;
  if (!allPages || !firstPage) throw new Error("expected two prints");
  expect(more).toEqual([]);
  expect(allPages.options.headerTemplate).toContain("Briefkopf");
  expect(firstPage.options.headerTemplate).not.toContain("Briefkopf");
  for (const { options } of [allPages, firstPage]) expect(options.footerTemplate).toContain("Fuss");
  expect(allPages.options.pageRanges).toBeUndefined();
  expect(firstPage.options.pageRanges).toBe("1");
  expect(firstPage.html).toBe(allPages.html);
  expect(allPages.html).toContain("1px solid #336699");
});

describe("marks, paper colour and bleed images", () => {
  test.each([
    ["marked", "are printed", false, BLEED_SHOWN],
    ["marked-postal", "are left out of a postal layout", true, BLEED_HIDDEN],
  ])("layout %s: they %s", async (layoutSlug, _outcome, isUnmarked, bleedRule) => {
    const { pdfBase64 } = await suite.previewPdf({
      content: "<p>x</p>",
      meta: { layoutSlug },
      variableSchema: {},
    });
    expect(service.takePrint().options.headerTemplate).toContain(bleedRule);
    expect(Buffer.from(pdfBase64, "base64").equals(PRINTED_PDF)).toBe(isUnmarked);
  });

  test("a print with postal: true leaves them out and the layout as it is", async () => {
    const admin = userOfNewTenant();
    await print("marked-sheet", {}, admin, { postal: true });
    expect(service.takePrint().options.headerTemplate).toContain(BLEED_HIDDEN);

    await print("marked-sheet", {}, admin);
    expect(service.takePrint().options.headerTemplate).toContain(BLEED_SHOWN);
  });
});

describe("a template that names no layout", () => {
  const NO_LAYOUT = { fileName: "x.pdf" };

  test("gets the tenant's default layout", async () => {
    const admin = userOfNewTenant();
    await configure(DEFAULT_PDF_LAYOUT_SLUG_CONFIG_KEY, "configured", admin);
    const { html } = await printed(NO_LAYOUT, "<p>x</p>", admin);
    expect(html).toContain("font-family:Caladea,Cambria,serif");
  });

  test("gets the built-in layout once the tenant's default is archived", async () => {
    const admin = userOfNewTenant();
    const own = pdfLayout("own-default", headed("Eigener Briefkopf"), { status: "active" });
    const { id } = await saveOwn(own, admin);
    await configure(DEFAULT_PDF_LAYOUT_SLUG_CONFIG_KEY, "own-default", admin);
    const before = await printed(NO_LAYOUT, "<p>x</p>", admin);
    expect(before.options.headerTemplate).toContain("Eigener Briefkopf");

    await stack.http.writeOk(TemplateResolverHandlers.archive, { id }, admin);
    const { options } = await printed(NO_LAYOUT, "<p>x</p>", admin);
    expect(options.headerTemplate).not.toContain("Eigener Briefkopf");
    expect(options.headerTemplate).toContain("Standard Briefkopf");
  });
});

test("company data from the tenant config fills its placeholders", async () => {
  const admin = userOfNewTenant();
  await configure("tenant:config:company-iban", "DE02 1203 0000 0000 2020 51", admin);
  const placeholder = (name: string) => `<span data-variable="${name}"></span>`;
  const content = `<p>IBAN ${placeholder("companyIban")} Fax ${placeholder("companyPhone")}.</p>`;
  const { html } = await printed({ layoutSlug: "letterhead" }, content, admin);
  expect(html).toContain("IBAN DE02 1203 0000 0000 2020 51 Fax .");
});
