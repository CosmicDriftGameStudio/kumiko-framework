// The single-line texts of a mail (subject, preview, chip, tone, footer note) from its meta.

import type { MailTemplateMeta } from "@cosmicdrift/kumiko-bundled-features/template-resolver";
import type { TemplateVariables } from "@cosmicdrift/kumiko-framework/engine";
import type Handlebars from "handlebars";
import { compileDocumentSource } from "./document-kit.ts";
import { readMailTone, type ToneColors, toneColors } from "./mail-chrome.ts";
import { rendering } from "./mail-render-failure.ts";

const LINE_BREAKS = /[\r\n]+/g;
const PLAIN_REFERENCE = /\{\{\s*([\w.]+)\s*\}\}/g;
// richText becomes plain text: meta lines render unescaped into subject and layout rows.
const META_FORMAT_HELPER_BY_TYPE: Readonly<Record<string, string>> = {
  money: "money",
  date: "date",
  percent: "percent",
  richText: "richTextPlain",
};

// Meta lines only hold plain {{name}} references (checked on save); typed values
// need the same format helpers the body compiler adds, or money renders as "[object Object]".
function withFormatHelpers(source: string, variables: TemplateVariables): string {
  return source.replace(PLAIN_REFERENCE, (reference, name: string) => {
    const type = variables[name]?.type;
    const helper =
      type !== undefined && Object.hasOwn(META_FORMAT_HELPER_BY_TYPE, type)
        ? META_FORMAT_HELPER_BY_TYPE[type]
        : undefined;
    return helper === undefined ? reference : `{{${helper} ${name}}}`;
  });
}

type LineRenderer = (source: string) => string;

// Subject, preview, chip and footer note are single lines: unescaped, line breaks stripped.
export function lineRenderer(
  hbs: typeof Handlebars,
  context: Readonly<Record<string, unknown>>,
  variables: TemplateVariables,
): LineRenderer {
  return (source) =>
    compileDocumentSource(hbs, withFormatHelpers(source, variables), { noEscape: true })(
      context,
    ).replace(LINE_BREAKS, "");
}

export function renderSubjectLines(
  renderLine: LineRenderer,
  meta: MailTemplateMeta,
  slug: string,
): { readonly subject: string; readonly previewText: string | undefined } {
  return rendering(`rendering subject or preview text of "${slug}" failed`, () => ({
    subject: renderLine(meta.subject),
    previewText: meta.previewText === undefined ? undefined : renderLine(meta.previewText),
  }));
}

// Chip and tone are author-chosen per mail; a chip without a known tone takes the accent tone.
export function renderMailChrome(
  renderLine: LineRenderer,
  meta: MailTemplateMeta,
  slug: string,
  brandColor: string | undefined,
): {
  readonly tone: ToneColors | undefined;
  readonly headerChip: string;
  readonly footerNote: string;
} {
  const render = (source: string | undefined): string =>
    source === undefined ? "" : renderLine(source).trim();
  return rendering(`rendering chip, tone or footer note of "${slug}" failed`, () => {
    const headerChip = render(meta.headerChip);
    const tone = readMailTone(render(meta.tone));
    const hasTone = tone !== undefined || headerChip !== "";
    return {
      tone: hasTone ? toneColors(tone ?? "accent", brandColor) : undefined,
      headerChip,
      footerNote: render(meta.footerNote),
    };
  });
}
