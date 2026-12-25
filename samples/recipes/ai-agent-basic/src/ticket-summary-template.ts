// The service desk's PDF templates: the ticket summary letter (DIN 5008) plus a service report and a monthly
// SLA report. Tenants edit them in the same template editor as the mails; the system rows are their starting point.

import {
  DEFAULT_PDF_LAYOUT_SLUG,
  type TemplateBundle,
  type TemplateKind,
  templateBundleSchema,
} from "@cosmicdrift/kumiko-bundled-features/template-resolver";
import { BRAND_COLOR } from "./company-profile.ts";
import { mailLayoutBundle, pdfLayoutBundle } from "./letterhead-layouts.ts";
import { colored, NO_SPACING, variable } from "./template-html.ts";

export const TICKET_SUMMARY_SLUG = "service-desk:ticket-summary";
export const SERVICE_REPORT_SLUG = "service-desk:service-report";
export const SLA_REPORT_SLUG = "service-desk:sla-report";
export const PDF_DOCUMENT_KIND = "document-pdf" satisfies TemplateKind;

const HIGHLIGHT = "#E3EEF2";
const ZEBRA = "#F4F6F7";
const BAND_LABEL = "#cfe0e6";

const greyLabel = (text: string): string => colored(text, "#5b6773", 7);

function infoRow(label: string, value: string): string {
  return `<tr><td><p ${NO_SPACING}>${greyLabel(label)}</p></td><td><p ${NO_SPACING}>${colored(value, "#1f2933", 8.5)}</p></td></tr>`;
}

function metricCell(label: string, value: string): string {
  return `<td data-colwidth="156" data-background="${BRAND_COLOR}"><p ${NO_SPACING}>${colored(label, BAND_LABEL, 7)}</p><p ${NO_SPACING}><strong>${colored(value, "#ffffff", 11)}</strong></p></td>`;
}

const metricBand = (cells: readonly (readonly [string, string])[]): string =>
  `<table data-borders="none" data-cell-padding-mm="3"><tbody><tr>${cells.map(([label, value]) => metricCell(label, value)).join("")}</tr></tbody></table>`;

const calloutBox = (text: string): string =>
  `<table data-borders="none" data-cell-padding-mm="3"><tbody><tr><td data-background="${HIGHLIGHT}"><p ${NO_SPACING}><strong>${colored(text, BRAND_COLOR, 9)}</strong></p></td></tr></tbody></table>`;

const heading = (text: string): string =>
  `<p data-space-after="10"><strong>${colored(text, BRAND_COLOR, 11)}</strong></p>`;
const subheading = (text: string): string =>
  `<p data-space-before="10" data-space-after="4"><strong>${colored(text, BRAND_COLOR, 10)}</strong></p>`;

function addressAndInfoFrames(infoRows: string, withSender = true): string {
  const sender = withSender ? `<p data-size="small">${greyLabel(variable("senderName"))}</p>` : "";
  const address = `<div data-frame="" data-x="20" data-y="45" data-width="85" data-height="45" data-frame-preset="address">${sender}<p>${variable("customerName")}</p><p>${variable("customerStreet")}</p><p>${variable("customerPostalCity")}</p></div>`;
  const info = `<div data-frame="" data-x="120" data-y="45" data-width="70" data-height="45" data-frame-preset="text"><table data-borders="none" data-cell-padding-mm="0.8"><tbody>${infoRows}</tbody></table></div>`;
  return address + info;
}

function gridTable(header: readonly string[], rows: readonly (readonly string[])[]): string {
  const head = `<tr>${header.map((cell) => `<th><p>${cell}</p></th>`).join("")}</tr>`;
  const body = rows
    .map((row, index) => {
      const background = index % 2 === 1 ? ` data-background="${ZEBRA}"` : "";
      return `<tr>${row.map((cell) => `<td${background}><p>${cell}</p></td>`).join("")}</tr>`;
    })
    .join("");
  return `<table data-cell-padding-mm="1.5"><tbody>${head}${body}</tbody></table>`;
}

// The overview shows the German row's title; an i18n key lets it follow the UI language.
function localeEntry(listTitleKey: string, title: string, body: string, fileName: string) {
  return {
    title: listTitleKey,
    body,
    meta: {
      layoutSlug: DEFAULT_PDF_LAYOUT_SLUG,
      pageFormat: "A4",
      fileName,
      metadata: { title },
    },
  };
}

const textVariable = (label: string, example: string) =>
  ({ type: "text", label, required: true, example }) as const;
const dateVariable = (label: string, example: string) =>
  ({ type: "date", label, required: true, example }) as const;

const customerVariables = {
  customerName: textVariable("service-desk:letter.variable.customer-name", "Mia Example"),
  customerStreet: textVariable("service-desk:letter.variable.customer-street", "Garden Way 3"),
  customerPostalCity: textVariable(
    "service-desk:letter.variable.customer-postal-city",
    "10247 Berlin",
  ),
  senderName: textVariable("service-desk:letter.variable.sender", "Nordwind Service GmbH"),
  letterDate: dateVariable("service-desk:letter.variable.letter-date", "2026-07-01"),
};

type SummaryWords = {
  readonly infoNumber: string;
  readonly infoDate: string;
  readonly heading: string;
  readonly greeting: string;
  readonly intro: string;
  readonly eyebrow: string;
  readonly labelNumber: string;
  readonly labelStatus: string;
  readonly labelReceived: string;
  readonly labelAnswered: string;
  readonly historyHeading: string;
  readonly historyHead: readonly [string, string];
  readonly steps: readonly [string, string, string];
  readonly closingNote: string;
  readonly responseTime: string;
  readonly farewell: string;
};

function summaryBody(words: SummaryWords): string {
  const history = gridTable(words.historyHead, [
    [variable("receivedOn"), words.steps[0]],
    [variable("startedOn"), words.steps[1]],
    [variable("answeredOn"), words.steps[2]],
  ]);
  return [
    addressAndInfoFrames(
      infoRow(words.infoNumber, variable("number")) +
        infoRow(words.infoDate, variable("letterDate")),
    ),
    `<p data-space-after="2"><strong>${colored(words.eyebrow, BRAND_COLOR, 8)}</strong></p>`,
    `<p data-space-after="2"><strong>${colored(words.heading, "#1f2933", 20)}</strong></p>`,
    `<p data-space-after="12">${colored(variable("title"), "#5b6773", 11)}</p>`,
    metricBand([
      [words.labelNumber, variable("number")],
      [words.labelStatus, variable("status")],
      [words.labelReceived, variable("receivedOn")],
      [words.labelAnswered, variable("answeredOn")],
    ]),
    `<p data-space-before="12">${words.greeting} ${variable("customerName")},</p>`,
    `<p>${words.intro}</p>`,
    subheading(words.historyHeading),
    history,
    `<p data-space-before="10" data-space-after="6">${words.closingNote}</p>`,
    calloutBox(words.responseTime),
    `<p data-space-before="10">${words.farewell}</p>`,
    `<p>${variable("senderName")}</p>`,
  ].join("");
}

const summaryBundle: TemplateBundle = templateBundleSchema.parse({
  slug: TICKET_SUMMARY_SLUG,
  kind: PDF_DOCUMENT_KIND,
  contentFormat: "html",
  variableSchema: {
    number: textVariable("service-desk:mail.variable.number", "T-1042"),
    title: textVariable("service-desk:mail.variable.title", "service-desk:mail.example.title"),
    status: textVariable("service-desk:mail.variable.status", "service-desk:mail.example.status"),
    receivedOn: dateVariable("service-desk:letter.variable.received-on", "2026-06-29"),
    startedOn: dateVariable("service-desk:letter.variable.started-on", "2026-06-30"),
    answeredOn: dateVariable("service-desk:letter.variable.answered-on", "2026-07-01"),
    ...customerVariables,
  },
  locales: {
    de: localeEntry(
      "service-desk:pdf.ticket-summary",
      "Ticket-Zusammenfassung",
      summaryBody({
        infoNumber: "Ticket",
        infoDate: "Datum",
        heading: "Ihr Ticket im Überblick",
        eyebrow: "SERVICE-ZUSAMMENFASSUNG",
        greeting: "Guten Tag",
        intro: "wir fassen den aktuellen Stand Ihrer Anfrage für Sie zusammen.",
        labelNumber: "TICKET",
        labelStatus: "STATUS",
        labelReceived: "EINGEGANGEN",
        labelAnswered: "ANTWORT",
        historyHeading: "Bisheriger Verlauf",
        historyHead: ["Datum", "Schritt"],
        steps: ["Ticket eingegangen", "In Bearbeitung genommen", "Rückmeldung an Sie gesendet"],
        closingNote: "Bitte nennen Sie bei Rückfragen die Ticket-Nummer.",
        responseTime: "Unsere Reaktionszeit: in der Regel innerhalb von 4 Stunden.",
        farewell: "Mit freundlichen Grüßen",
      }),
      "Ticket-Zusammenfassung-{{number}}.pdf",
    ),
    en: localeEntry(
      "service-desk:pdf.ticket-summary",
      "Ticket summary",
      summaryBody({
        infoNumber: "Ticket",
        infoDate: "Date",
        heading: "Your ticket at a glance",
        eyebrow: "SERVICE SUMMARY",
        greeting: "Dear",
        intro: "here is the current state of your request.",
        labelNumber: "TICKET",
        labelStatus: "STATUS",
        labelReceived: "RECEIVED",
        labelAnswered: "REPLIED",
        historyHeading: "History so far",
        historyHead: ["Date", "Step"],
        steps: ["Ticket received", "Work started", "Reply sent to you"],
        closingNote: "Please quote the ticket number if you have any questions.",
        responseTime: "Our response time: usually within 4 hours.",
        farewell: "Kind regards",
      }),
      "Ticket-summary-{{number}}.pdf",
    ),
  },
});

type ReportWords = {
  readonly infoNumber: string;
  readonly infoDate: string;
  readonly heading: string;
  readonly greeting: string;
  readonly intro: string;
  readonly head: readonly string[];
  readonly rows: readonly (readonly string[])[];
  readonly farewell: string;
};

function reportBody(words: ReportWords): string {
  return [
    addressAndInfoFrames(
      infoRow(words.infoNumber, variable("reportNumber")) +
        infoRow(words.infoDate, variable("letterDate")),
    ),
    heading(words.heading),
    `<p>${words.greeting} ${variable("customerName")},</p>`,
    `<p>${words.intro}</p>`,
    gridTable(words.head, words.rows),
    `<p data-space-before="10">${words.farewell}</p>`,
    `<p>${variable("senderName")}</p>`,
  ].join("");
}

function reportBundle(
  slug: string,
  listTitleKey: string,
  de: ReportWords & TitleOf,
  en: ReportWords & TitleOf,
) {
  return templateBundleSchema.parse({
    slug,
    kind: PDF_DOCUMENT_KIND,
    contentFormat: "html",
    variableSchema: {
      reportNumber: textVariable("service-desk:letter.variable.report-number", "SB-2026-031"),
      ...customerVariables,
    },
    locales: {
      de: localeEntry(
        listTitleKey,
        de.title,
        reportBody(de),
        `${de.fileSlug}-{{reportNumber}}.pdf`,
      ),
      en: localeEntry(
        listTitleKey,
        en.title,
        reportBody(en),
        `${en.fileSlug}-{{reportNumber}}.pdf`,
      ),
    },
  });
}

type TitleOf = { readonly title: string; readonly fileSlug: string };

const serviceReportBundle = reportBundle(
  SERVICE_REPORT_SLUG,
  "service-desk:pdf.service-report",
  {
    title: "Servicebericht",
    fileSlug: "Servicebericht",
    infoNumber: "Bericht",
    infoDate: "Datum",
    heading: "Servicebericht zu Ihrem Einsatz",
    greeting: "Guten Tag",
    intro: "wir haben bei Ihnen folgende Arbeiten durchgeführt:",
    head: ["Tätigkeit", "Dauer"],
    rows: [
      ["Drucker im 3. Stock neu angebunden", "45 min"],
      ["Treiber aktualisiert, Testseite gedruckt", "20 min"],
      ["Einweisung für das Team", "15 min"],
    ],
    farewell: "Mit freundlichen Grüßen",
  },
  {
    title: "Service report",
    fileSlug: "Service-report",
    infoNumber: "Report",
    infoDate: "Date",
    heading: "Service report for your visit",
    greeting: "Dear",
    intro: "we carried out the following work on site:",
    head: ["Task", "Duration"],
    rows: [
      ["Printer on floor 3 reconnected", "45 min"],
      ["Driver updated, test page printed", "20 min"],
      ["Briefing for the team", "15 min"],
    ],
    farewell: "Kind regards",
  },
);

const slaReportBundle = reportBundle(
  SLA_REPORT_SLUG,
  "service-desk:pdf.sla-report",
  {
    title: "SLA-Monatsbericht",
    fileSlug: "SLA-Monatsbericht",
    infoNumber: "Bericht",
    infoDate: "Datum",
    heading: "SLA-Monatsbericht",
    greeting: "Guten Tag",
    intro: "so haben wir im vergangenen Monat Ihre Service-Ziele erreicht:",
    head: ["Kennzahl", "Ziel", "Erreicht"],
    rows: [
      ["Erste Antwort", "4 Std.", "2,1 Std."],
      ["Lösung Priorität hoch", "1 Tag", "0,6 Tage"],
      ["Tickets gelöst", "95 %", "98 %"],
    ],
    farewell: "Mit freundlichen Grüßen",
  },
  {
    title: "Monthly SLA report",
    fileSlug: "SLA-report",
    infoNumber: "Report",
    infoDate: "Date",
    heading: "Monthly SLA report",
    greeting: "Dear",
    intro: "this is how we met your service targets last month:",
    head: ["Measure", "Target", "Achieved"],
    rows: [
      ["First response", "4 h", "2.1 h"],
      ["Resolution, high priority", "1 day", "0.6 days"],
      ["Tickets resolved", "95 %", "98 %"],
    ],
    farewell: "Kind regards",
  },
);

export const TICKET_PDF_BUNDLES: readonly TemplateBundle[] = [
  pdfLayoutBundle,
  mailLayoutBundle,
  summaryBundle,
  serviceReportBundle,
  slaReportBundle,
];
