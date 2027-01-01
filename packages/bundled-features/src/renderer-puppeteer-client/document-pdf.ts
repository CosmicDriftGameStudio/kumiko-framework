// Turns a document-pdf request into the HTML + Chromium options the
// puppeteer-service prints. Everything the page needs (images, fonts-free CSS)
// is embedded here: the service performs no network fetches at all.

import { sanitizePdfAttachmentFileName } from "@cosmicdrift/kumiko-bundled-features/delivery";
import {
  type DocumentPdfDraft,
  type DocumentPreview,
  type DocumentPreviewRequest,
  type PdfOptions,
  type RenderedTemplateRef,
  type RendererContext,
  RendererError,
  type RenderRequest,
} from "@cosmicdrift/kumiko-bundled-features/renderer-foundation";
import {
  addressParagraphCss,
  compileDocumentBodyToHandlebars,
  createTemplateResolverApi,
  DOCUMENT_LINE_VARIABLE,
  documentLinePt,
  flattenAddressSenderLine,
  flattenFramesForPreview,
  PARAGRAPH_DEFAULT_LINE_HEIGHT,
  PDF_DEFAULT_FONT_SIZE_PT,
  type PdfFoldMarks,
  type PdfTemplateMeta,
  prepareDocumentForPrint,
  readTopLevelFrames,
  resolveTemplateVariables,
} from "@cosmicdrift/kumiko-bundled-features/template-resolver";
import { escapeHtml } from "@cosmicdrift/kumiko-renderer/headless";
import {
  compileDocumentSource,
  createDocumentHandlebars,
  readBrandingAccentColor,
  readCompanyName,
  readDocumentFormat,
} from "../renderer-mail-html/index.ts";
import {
  loadLinkedImages,
  type RecordImages,
  resolveImageVariables,
} from "./document-pdf-images.ts";
import {
  chromiumRegionHtml,
  flowSpacerHtml,
  layoutAppearanceCss,
  type PageMarginsMm,
  planFirstPage,
  resolvePageMargins,
  TEXT_ALIGN_CSS_RULES,
} from "./document-pdf-style.ts";
import {
  type DocumentInput,
  type DocumentSources,
  loadDocumentSources,
  messageOf,
} from "./document-pdf-template.ts";
import { readCompanyData } from "./document-tenant-config.ts";

export type DocumentPdfRequest = {
  readonly html: string;
  readonly options: PdfOptions;
  readonly fileName: string;
  readonly template: RenderedTemplateRef;
  readonly layout: RenderedTemplateRef | null;
  /** Chromium prints one header and footer for all pages, so a letterhead that skips page 1 is a second print of page 1 swapped in. */
  readonly firstPageOptions: PdfOptions | null;
  readonly foldMarks: PdfFoldMarks;
  readonly cornerMarks: boolean;
  /** Tinted paper (#rrggbb) filled behind the whole page after printing, so margins, header and footer are covered whatever Chromium does with them. */
  readonly paperColor: string | null;
};

const LINE_BREAKS = /[\r\n]+/g;
const PREVIEW_PAGE_NUMBER = "1";
const EMPTY_CHROMIUM_REGION = "<span></span>";
const PAGE_NUMBER_HTML = '<span class="pageNumber"></span>';
const TOTAL_PAGES_HTML = '<span class="totalPages"></span>';

// Short tables stay whole; longer ones split between rows so a big table never jumps
// to the next page and leaves a gap.
const SHORT_TABLE_MAX_ROWS = 8;

export const PRINT_CSS = [
  `body{font-family:Helvetica,Arial,sans-serif;font-size:${PDF_DEFAULT_FONT_SIZE_PT}pt;line-height:${PARAGRAPH_DEFAULT_LINE_HEIGHT};color:#222;margin:0;${DOCUMENT_LINE_VARIABLE}:${documentLinePt(PDF_DEFAULT_FONT_SIZE_PT)}pt}`,
  `p,table,ul,ol{margin:0 0 var(${DOCUMENT_LINE_VARIABLE})}`,
  `h1,h2,h3{margin:0 0 var(${DOCUMENT_LINE_VARIABLE})}`,
  "td p,th p,li p{margin:0}",
  "td>:last-child,th>:last-child,li>:last-child,.kumiko-frame>:last-child,body>:last-child{margin-bottom:0}",
  "table{width:100%;border-collapse:collapse}",
  "th,td{padding:4px 6px;text-align:left;vertical-align:top}",
  "tr>:first-child{padding-left:0}",
  "tr>:last-child{padding-right:0}",
  "thead{display:table-header-group}",
  "tr{page-break-inside:avoid;break-inside:avoid}",
  `table:not(:has(tr:nth-child(${SHORT_TABLE_MAX_ROWS + 1}))){page-break-inside:avoid;break-inside:avoid}`,
  "[data-page-break]{page-break-before:always;break-before:page}",
  ...TEXT_ALIGN_CSS_RULES,
  "[data-size=small]{font-size:8pt;color:#555}",
  "img{max-width:100%}",
  ".kumiko-frame p{white-space:pre-line}",
  `.kumiko-frame[data-frame-preset=address]>p{${addressParagraphCss(false)}}`,
  ".kumiko-doc-images{display:grid;grid-template-columns:1fr 1fr;gap:6px;margin:8px 0}",
  ".kumiko-doc-images:empty{display:none}",
  ".kumiko-doc-images figure,.kumiko-doc-images img{width:100%;break-inside:avoid;page-break-inside:avoid}",
  ".kumiko-doc-image{margin:0}",
  ".kumiko-doc-image figcaption{font-size:8pt;color:#555;margin-top:2px;line-height:1.3}",
  "h1,h2,h3,h4{break-after:avoid;page-break-after:avoid}",
  "p,li,figure{break-inside:avoid;page-break-inside:avoid}",
  "p,li{orphans:3;widows:3}",
].join("");

type Hbs = ReturnType<typeof createDocumentHandlebars>;

function renderRegion(
  hbs: Hbs,
  region: string,
  context: Readonly<Record<string, unknown>>,
  resourceSrc: (key: string) => string | undefined,
): string {
  if (region.trim() === "") return "";
  const source = compileDocumentBodyToHandlebars(region, {}, { resourceSrc });
  return prepareDocumentForPrint(compileDocumentSource(hbs, source)(context));
}

function frameDocument(args: {
  readonly locale: string;
  readonly title: string;
  readonly bodyHtml: string;
  readonly signatureHtml: string;
  readonly extraCss: string;
  readonly leadingHtml: string;
}): string {
  const signatureBlockHtml =
    args.signatureHtml === "" ? "" : `<div class="kumiko-signature">${args.signatureHtml}</div>`;
  // html-ok: extraCss is layoutAppearanceCss and planFirstPage output, built only from enum stacks, #rrggbb colors and numbers
  return `<!DOCTYPE html><html lang="${escapeHtml(args.locale)}"><head><meta charset="utf-8"><title>${escapeHtml(args.title)}</title><style>${PRINT_CSS}${args.extraCss}</style></head><body>${args.leadingHtml}${args.bodyHtml}${signatureBlockHtml}</body></html>`;
}

function resolveOptions(meta: PdfTemplateMeta | null, margins: PageMarginsMm): PdfOptions {
  return {
    format: meta?.pageFormat ?? "A4",
    printBackground: meta?.printBackground ?? true,
    ...(meta?.orientation === "landscape" && { landscape: true }),
    marginMm: margins,
  };
}

type PageMarkers = "chromium" | "preview";

export type AssembledDocument = DocumentSources & {
  readonly bodyHtml: string;
  readonly signatureHtml: string;
  readonly headerHtml: string;
  readonly footerHtml: string;
  readonly title: string;
  readonly fileName: string;
  readonly missingResourceKeys: readonly string[];
};

async function assembleDocument(
  input: DocumentInput,
  ctx: RendererContext,
  markers: PageMarkers,
  recordImages: RecordImages = "placeholder",
): Promise<AssembledDocument> {
  const { slug, locale } = input;
  const tplApi = createTemplateResolverApi(ctx.db, ctx.registry);
  const sources = await loadDocumentSources(tplApi, ctx, input);
  const { template, meta, layout } = sources;

  try {
    const [format, tenantName, accentColor, companyData] = await Promise.all([
      readDocumentFormat(ctx, locale),
      readCompanyName(ctx),
      readBrandingAccentColor(ctx),
      readCompanyData(ctx),
    ]);
    const hbs = createDocumentHandlebars(format);
    const definitions = resolveTemplateVariables(ctx.registry, slug, template.variableSchema);
    const { recordImageUris, textVariables } = await resolveImageVariables(ctx, {
      content: template.content,
      variables: input.variables,
      definitions,
      recordImages,
    });
    const context = {
      ...textVariables,
      tenantName,
      ...companyData,
      signature: "",
      imprint: "",
      page: "",
      pages: "",
    };
    const { resourceSrc, missingResourceKeys } = await loadLinkedImages(
      tplApi,
      ctx,
      template,
      layout,
    );

    const bodySource = compileDocumentBodyToHandlebars(template.content, definitions, {
      resourceSrc,
      recordImagesSrc: (variable) => recordImageUris.get(variable) ?? [],
      recordImagesPlaceholder: recordImages === "placeholder",
      ...(accentColor !== undefined && { stepsColor: accentColor }),
    });
    const printableBodyHtml = prepareDocumentForPrint(
      compileDocumentSource(hbs, bodySource)(context),
    );
    const pagedContext =
      markers === "chromium"
        ? {
            ...context,
            page: new hbs.SafeString(PAGE_NUMBER_HTML),
            pages: new hbs.SafeString(TOTAL_PAGES_HTML),
          }
        : { ...context, page: PREVIEW_PAGE_NUMBER, pages: PREVIEW_PAGE_NUMBER };
    const renderLine = (pattern: string): string =>
      compileDocumentSource(hbs, pattern, { noEscape: true })(context).replace(LINE_BREAKS, "");
    return {
      ...sources,
      bodyHtml:
        markers === "preview" ? flattenFramesForPreview(printableBodyHtml) : printableBodyHtml,
      signatureHtml: renderRegion(hbs, layout.regions.signature, context, resourceSrc),
      headerHtml: renderRegion(hbs, layout.regions.header, pagedContext, resourceSrc),
      footerHtml: renderRegion(hbs, layout.regions.footer, pagedContext, resourceSrc),
      title: meta?.metadata?.title === undefined ? slug : renderLine(meta.metadata.title),
      fileName: sanitizePdfAttachmentFileName(
        meta?.fileName === undefined ? "" : renderLine(meta.fileName),
        slug,
      ),
      missingResourceKeys,
    };
  } catch (e) {
    if (e instanceof RendererError) throw e;
    throw new RendererError(
      `renderer-puppeteer-client: rendering "${slug}" failed — ${messageOf(e)}`,
      "other",
    );
  }
}

export async function buildDocumentPdfRequest(
  req: Extract<RenderRequest, { kind: "document-pdf" }>,
  ctx: RendererContext,
): Promise<DocumentPdfRequest> {
  return toPdfRequest(
    await assembleDocument(req.payload, ctx, "chromium", "resolve"),
    req.payload.locale,
  );
}

// Prints an unsaved draft; the stored template of the slug only supplies images and the variable schema.
export async function buildDocumentDraftPdfRequest(
  req: DocumentPreviewRequest & {
    readonly draft: DocumentPdfDraft;
    readonly draftScope?: "system" | "tenant";
  },
  ctx: RendererContext,
): Promise<DocumentPdfRequest> {
  return toPdfRequest(await assembleDocument(req, ctx, "chromium"), req.locale);
}

export function toPdfRequest(document: AssembledDocument, locale: string): DocumentPdfRequest {
  const showLayoutRegions = document.meta?.layoutHeaderFooter !== false;
  const hasHeader = showLayoutRegions && document.headerHtml.trim() !== "";
  const hasFooter = showLayoutRegions && document.footerHtml.trim() !== "";
  const margins = resolvePageMargins(document.meta, document.layoutMeta, hasHeader, hasFooter);
  const firstPage = planFirstPage(
    readTopLevelFrames(document.template.content),
    margins.top,
    margins.left,
  );
  const options = resolveOptions(document.meta, { ...margins, left: firstPage.pageLeftMm });
  const chromiumRegion = (position: "header" | "footer", regionHtml: string): string =>
    regionHtml.trim() === ""
      ? EMPTY_CHROMIUM_REGION
      : chromiumRegionHtml({
          regionHtml,
          position,
          marginLeftMm: margins.left,
          marginRightMm: margins.right,
          layoutMeta: document.layoutMeta,
        });
  const printOptions = (showHeader: boolean, showFooter: boolean): PdfOptions =>
    showHeader || showFooter
      ? {
          ...options,
          displayHeaderFooter: true,
          headerTemplate: chromiumRegion("header", showHeader ? document.headerHtml : ""),
          footerTemplate: chromiumRegion("footer", showFooter ? document.footerHtml : ""),
        }
      : { ...options, displayHeaderFooter: false };
  const isPostal = document.layoutMeta.postal === true;
  const skipsHeaderOnFirstPage = hasHeader && document.layoutMeta.headerOnFirstPage === false;
  const skipsFooterOnFirstPage = hasFooter && document.layoutMeta.footerOnFirstPage === false;
  return {
    html: frameDocument({
      locale,
      title: document.title,
      bodyHtml: flattenAddressSenderLine(document.bodyHtml),
      signatureHtml: document.signatureHtml,
      extraCss: layoutAppearanceCss(document.layoutMeta) + firstPage.css,
      leadingHtml: flowSpacerHtml(firstPage),
    }),
    options: printOptions(hasHeader, hasFooter),
    firstPageOptions:
      skipsHeaderOnFirstPage || skipsFooterOnFirstPage
        ? printOptions(hasHeader && !skipsHeaderOnFirstPage, hasFooter && !skipsFooterOnFirstPage)
        : null,
    foldMarks: isPostal ? "none" : (document.layoutMeta.foldMarks ?? "none"),
    cornerMarks: !isPostal && document.layoutMeta.cornerMarks === true,
    paperColor: isPostal ? null : (document.layoutMeta.paperColor ?? null),
    fileName: document.fileName,
    template: {
      templateId: document.template.id,
      templateVersion: document.template.version,
      scope: document.template.scope,
    },
    layout: document.layout.ref,
  };
}

// Same rendering as the PDF, stopped before the print service: an editor shows this.
export async function buildDocumentPreview(
  req: DocumentPreviewRequest,
  ctx: RendererContext,
): Promise<DocumentPreview> {
  const document = await assembleDocument(req, ctx, "preview");
  return {
    title: document.title,
    fileName: document.fileName,
    bodyHtml: document.bodyHtml,
    layout:
      document.layout.ref === null
        ? null
        : {
            slug: document.layoutSlug,
            scope: document.layout.ref.scope,
            headerHtml: document.headerHtml,
            signatureHtml: document.signatureHtml,
            footerHtml: document.footerHtml,
          },
    missingResourceKeys: document.missingResourceKeys,
  };
}
