// The demo's letterhead: one PDF layout (brand-colored header band with logo and contact, footer in four columns plus page count)
// and one mail layout (logo head, company footer). Both are system rows the tenant admins may override.

import {
  DEFAULT_PDF_LAYOUT_SLUG,
  type TemplateBundle,
  templateBundleSchema,
} from "@cosmicdrift/kumiko-bundled-features/template-resolver";
import { BRAND_COLOR, COMPANY_NAME, LOGO_RESOURCES } from "./company-profile.ts";
import { colored, NO_SPACING, variable } from "./template-html.ts";

function line(content: string, size: number, color: string, options: string = ""): string {
  return `<p ${options} ${NO_SPACING}>${colored(content, color, size)}</p>`;
}

function conditionalLine(name: string, prefix: string, size: number, color: string, options = "") {
  return `<p data-if="${name}" ${options} ${NO_SPACING}>${colored(`${prefix}${variable(name)}`, color, size)}</p>`;
}

const GREY = "#5b6773";
const BAND_TEXT = "#E3EEF2";
const BAND_SUBTLE_TEXT = "#cfe0e6";

type FooterWords = {
  readonly phone: string;
  readonly vatId: string;
  readonly managing: string;
  readonly page: (page: string, pages: string) => string;
};

function pdfLayoutBody(words: FooterWords): string {
  const cell = (width: number, content: string): string =>
    `<td data-colwidth="${width}" data-background="${BRAND_COLOR}">${content}</td>`;
  const contact = [
    conditionalLine("companyPhone", words.phone, 7.5, BAND_TEXT, 'data-align="right"'),
    conditionalLine("companyEmail", "", 7.5, BAND_TEXT, 'data-align="right"'),
    conditionalLine("companyWebsite", "", 7.5, BAND_TEXT, 'data-align="right"'),
  ].join("");
  const name = `<p ${NO_SPACING}><strong>${colored(variable("tenantName"), "#ffffff", 15)}</strong></p>${line("Service Desk", 8, BAND_SUBTLE_TEXT)}`;
  const logo = '<img data-resource="logo" data-width-mm="14" alt="Logo">';
  const header = `<div data-header><table data-borders="none" data-cell-padding-mm="3"><tbody><tr>${cell(80, logo)}${cell(290, name)}${cell(254, contact)}</tr></tbody></table></div>`;
  const footer = `<div data-footer><hr data-color="#d9d4c7" data-weight-pt="0.5"><table data-borders="none" data-cell-padding-mm="0"><tbody><tr><td><p ${NO_SPACING}><strong>${colored(variable("tenantName"), GREY, 7)}</strong></p>${conditionalLine("companyAddress", "", 7, GREY)}${conditionalLine("companyManagement", words.managing, 7, GREY)}</td><td>${conditionalLine("companyPhone", words.phone, 7, GREY)}${conditionalLine("companyEmail", "", 7, GREY)}${conditionalLine("companyWebsite", "", 7, GREY)}</td><td>${conditionalLine("companyBank", "", 7, GREY)}${conditionalLine("companyIban", "IBAN ", 7, GREY)}${conditionalLine("companyBic", "BIC ", 7, GREY)}</td><td>${conditionalLine("companyRegister", "", 7, GREY, 'data-align="right"')}${conditionalLine("companyVatId", words.vatId, 7, GREY, 'data-align="right"')}${line(words.page(variable("page"), variable("pages")), 7, GREY, 'data-align="right"')}</td></tr></tbody></table></div>`;
  return `${header}<div data-content></div>${footer}`;
}

const pdfLayoutMeta = {
  margins: { top: 40, right: 20, bottom: 30, left: 25 },
  fontFamily: "arial",
  fontSizePt: 10,
  textColor: "#1f2933",
  tableStyle: "header",
  tableHeaderBackground: "#E3EEF2",
  tableLineColor: "#d9d4c7",
  foldMarks: "din-b",
} as const;

export const pdfLayoutBundle: TemplateBundle = templateBundleSchema.parse({
  slug: DEFAULT_PDF_LAYOUT_SLUG,
  kind: "pdf-layout",
  contentFormat: "html",
  locales: {
    de: {
      title: "Standard",
      body: pdfLayoutBody({
        phone: "Tel. ",
        vatId: "USt-IdNr. ",
        managing: "Geschäftsführung: ",
        page: (page, pages) => `Seite ${page} von ${pages}`,
      }),
      meta: pdfLayoutMeta,
    },
    en: {
      title: "Standard",
      body: pdfLayoutBody({
        phone: "Phone ",
        vatId: "VAT ID ",
        managing: "Managing directors: ",
        page: (page, pages) => `Page ${page} of ${pages}`,
      }),
      meta: pdfLayoutMeta,
    },
  },
  resources: LOGO_RESOURCES,
});

// Mail regions take no print styling (colors, tables, rules); the branding accent line and button color carry the brand.
function mailLayoutBody(registerLine: string): string {
  const header = `<div data-header><img data-resource="logo" alt="Logo"><p><strong>${variable("tenantName")}</strong></p></div>`;
  const footer = `<div data-footer><p>${COMPANY_NAME} · Hafenstraße 14 · 20457 Hamburg</p><p>${registerLine}</p></div>`;
  return `${header}<div data-content></div>${footer}`;
}

const mailLayoutMeta = {
  width: 600,
  outerBackground: "#E9EEF0",
  accentLine: "branding",
  buttonStyle: "filled-rounded",
  font: "sans",
} as const;

export const mailLayoutBundle: TemplateBundle = templateBundleSchema.parse({
  slug: "default",
  kind: "mail-layout",
  contentFormat: "html",
  locales: {
    de: {
      title: "Standard",
      body: mailLayoutBody(
        "Amtsgericht Hamburg, HRB 123456 · Geschäftsführung: Jana Berger, Timo Voss",
      ),
      meta: mailLayoutMeta,
    },
    en: {
      title: "Standard",
      body: mailLayoutBody(
        "Hamburg district court, HRB 123456 · Managing directors: Jana Berger, Timo Voss",
      ),
      meta: mailLayoutMeta,
    },
  },
  resources: LOGO_RESOURCES,
});
