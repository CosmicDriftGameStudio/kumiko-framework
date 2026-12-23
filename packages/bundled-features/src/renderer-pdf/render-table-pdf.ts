import { type Color, PDFDocument, type PDFFont, type PDFPage, rgb, StandardFonts } from "pdf-lib";
import * as z from "zod";
import { RendererError } from "../renderer-foundation/index.ts";
import type { PdfPageFormat } from "../template-resolver/index.ts";
import {
  BODY_SIZE,
  CELL_PADDING_X,
  CELL_PADDING_Y,
  fitSingleLine,
  lineHeightFor,
  type marginMmSchema,
  resolveTableLayout,
  type TableLayout,
  wrapText,
} from "./table-layout.ts";

// Upper bounds keep a hostile or runaway payload from exhausting memory and CPU in layout.
const PDF_TABLE_MAX_ROWS = 10_000;
const PDF_TABLE_MAX_COLUMNS = 30;
const PDF_TABLE_MAX_CELL_LENGTH = 5_000;
const PDF_TABLE_MAX_META_ENTRIES = 500;
const PDF_TABLE_MAX_TEXT_LENGTH = 20_000;
const PDF_TABLE_MAX_PAGE_LABEL_LENGTH = 100;

const pdfTableColumnSchema = z
  .object({
    header: z.string().max(PDF_TABLE_MAX_TEXT_LENGTH),
    weight: z.number().positive().optional(),
    align: z.enum(["left", "right"]).optional(),
  })
  .readonly();

export const pdfTableDocumentSchema = z
  .object({
    title: z.string().max(PDF_TABLE_MAX_TEXT_LENGTH),
    subtitle: z.string().max(PDF_TABLE_MAX_TEXT_LENGTH).optional(),
    meta: z
      .array(
        z
          .object({
            label: z.string().max(PDF_TABLE_MAX_TEXT_LENGTH),
            value: z.string().max(PDF_TABLE_MAX_TEXT_LENGTH),
          })
          .readonly(),
      )
      .max(PDF_TABLE_MAX_META_ENTRIES)
      .readonly()
      .optional(),
    columns: z.array(pdfTableColumnSchema).min(1).max(PDF_TABLE_MAX_COLUMNS).readonly(),
    rows: z
      .array(z.array(z.string().max(PDF_TABLE_MAX_CELL_LENGTH)).readonly())
      .max(PDF_TABLE_MAX_ROWS)
      .readonly(),
    emptyText: z.string().max(PDF_TABLE_MAX_TEXT_LENGTH).optional(),
    footerText: z.string().max(PDF_TABLE_MAX_TEXT_LENGTH).optional(),
    // Template with `{page}` and `{pages}`; default `"{page} / {pages}"`.
    pageLabel: z.string().max(PDF_TABLE_MAX_PAGE_LABEL_LENGTH).optional(),
  })
  .readonly();

export type PdfTableColumn = z.infer<typeof pdfTableColumnSchema>;
export type PdfTableDocument = z.infer<typeof pdfTableDocumentSchema>;

export type PdfTableOptions = {
  readonly format?: PdfPageFormat;
  readonly marginMm?: z.input<typeof marginMmSchema>;
};

export type PdfTableResult = { readonly pdfBytes: Uint8Array; readonly pageCount: number };

const TITLE_SIZE = 16;
const SUBTITLE_SIZE = 11;
const FOOTER_SIZE = 8;
const META_LABEL_GAP = 10;
const BLOCK_GAP = 10;

const TEXT_COLOR = rgb(0.1, 0.1, 0.1);
const MUTED_COLOR = rgb(0.4, 0.4, 0.4);
const HEADER_FILL = rgb(0.92, 0.93, 0.95);
const RULE_COLOR = rgb(0.8, 0.8, 0.82);

function assertRowShape(doc: PdfTableDocument): void {
  doc.rows.forEach((row, index) => {
    if (row.length !== doc.columns.length) {
      throw new RendererError(
        `row ${index} has ${row.length} cells but the table has ${doc.columns.length} columns`,
        "invalid_payload",
      );
    }
  });
}

type TextStyle = { readonly font: PDFFont; readonly size: number; readonly color?: Color };

type PageFlow = ReturnType<typeof createPageFlow>;

// The current page and the write position on it, moving from top to bottom.
function createPageFlow(pdf: PDFDocument, layout: TableLayout) {
  const { pageSize, margin, contentBottom } = layout;
  const addPage = (): PDFPage => pdf.addPage([pageSize.width, pageSize.height]);
  const flow = {
    page: addPage(),
    y: pageSize.height - margin.top,
    startBlankPage(): void {
      flow.page = addPage();
      flow.y = pageSize.height - margin.top;
    },
    ensureRoom(height: number): void {
      if (flow.y - height < contentBottom) flow.startBlankPage();
    },
    drawLines(
      lines: readonly string[],
      { font, size, color = TEXT_COLOR }: TextStyle,
      box: {
        readonly left: number;
        readonly width: number;
        readonly topY: number;
        readonly align?: "left" | "right";
      },
    ): void {
      lines.forEach((line, index) => {
        const lineWidth = font.widthOfTextAtSize(line, size);
        const x = box.align === "right" ? box.left + box.width - lineWidth : box.left;
        const y = box.topY - size - index * lineHeightFor(size);
        flow.page.drawText(line, { x, y, size, font, color });
      });
    },
    // Line by line, so a block taller than one page continues on the next.
    flowText(text: string, style: TextStyle, left: number, width: number): void {
      const lineHeight = lineHeightFor(style.size);
      for (const line of wrapText(layout.clean(text), style.font, style.size, width)) {
        flow.ensureRoom(lineHeight);
        flow.drawLines([line], style, { left, width, topY: flow.y });
        flow.y -= lineHeight;
      }
    },
  };
  return flow;
}

function drawIntroBlock(flow: PageFlow, doc: PdfTableDocument, layout: TableLayout): void {
  const { fonts, margin, contentWidth } = layout;
  flow.flowText(doc.title, { font: fonts.bold, size: TITLE_SIZE }, margin.left, contentWidth);
  if (doc.subtitle !== undefined) {
    const style = { font: fonts.regular, size: SUBTITLE_SIZE, color: MUTED_COLOR };
    flow.flowText(doc.subtitle, style, margin.left, contentWidth);
  }

  const meta = doc.meta ?? [];
  if (meta.length > 0) {
    flow.y -= BLOCK_GAP / 2;
    const labels = meta.map((entry) => layout.clean(entry.label));
    const labelWidth =
      Math.max(...labels.map((label) => fonts.bold.widthOfTextAtSize(label, BODY_SIZE))) +
      META_LABEL_GAP;
    meta.forEach((entry, index) => {
      flow.ensureRoom(layout.bodyLineHeight);
      flow.drawLines(
        [labels[index] ?? ""],
        { font: fonts.bold, size: BODY_SIZE },
        { left: margin.left, width: labelWidth, topY: flow.y },
      );
      flow.flowText(
        entry.value,
        { font: fonts.regular, size: BODY_SIZE },
        margin.left + labelWidth,
        contentWidth - labelWidth,
      );
    });
  }
  flow.y -= BLOCK_GAP;
}

function drawTable(flow: PageFlow, doc: PdfTableDocument, layout: TableLayout): void {
  const { fonts, pageSize, margin, contentWidth, contentBottom, headerHeight, bodyLineHeight } =
    layout;

  function drawCells(cellLines: readonly (readonly string[])[], font: PDFFont): void {
    let x = margin.left;
    doc.columns.forEach((column, index) => {
      const width = layout.columnWidths[index] ?? 0;
      flow.drawLines(
        cellLines[index] ?? [],
        { font, size: BODY_SIZE },
        {
          left: x + CELL_PADDING_X,
          width: width - 2 * CELL_PADDING_X,
          topY: flow.y - CELL_PADDING_Y,
          align: column.align,
        },
      );
      x += width;
    });
  }

  function drawHeader(): void {
    flow.page.drawRectangle({
      x: margin.left,
      y: flow.y - headerHeight,
      width: contentWidth,
      height: headerHeight,
      color: HEADER_FILL,
    });
    drawCells(layout.headerLines, fonts.bold);
    flow.y -= headerHeight;
  }

  function startContinuationPage(): void {
    flow.startBlankPage();
    drawHeader();
  }

  function drawRowSlice(
    cellLines: readonly (readonly string[])[],
    from: number,
    count: number,
  ): void {
    const height = count * bodyLineHeight + 2 * CELL_PADDING_Y;
    drawCells(
      cellLines.map((lines) => lines.slice(from, from + count)),
      fonts.regular,
    );
    flow.page.drawLine({
      start: { x: margin.left, y: flow.y - height },
      end: { x: margin.left + contentWidth, y: flow.y - height },
      thickness: 0.5,
      color: RULE_COLOR,
    });
    flow.y -= height;
  }

  function drawRow(cellLines: readonly (readonly string[])[]): void {
    const lineCount = Math.max(...cellLines.map((lines) => lines.length));
    const rowHeight = lineCount * bodyLineHeight + 2 * CELL_PADDING_Y;
    const emptyPageSpace = pageSize.height - margin.top - headerHeight - contentBottom;

    if (rowHeight > flow.y - contentBottom && rowHeight <= emptyPageSpace) {
      startContinuationPage();
    }
    let drawn = 0;
    while (drawn < lineCount) {
      const fitting = Math.floor((flow.y - contentBottom - 2 * CELL_PADDING_Y) / bodyLineHeight);
      if (fitting < 1) {
        startContinuationPage();
        continue;
      }
      const count = Math.min(fitting, lineCount - drawn);
      drawRowSlice(cellLines, drawn, count);
      drawn += count;
    }
  }

  flow.ensureRoom(headerHeight + bodyLineHeight + 2 * CELL_PADDING_Y);
  drawHeader();

  if (doc.rows.length === 0 && doc.emptyText !== undefined) {
    const width = contentWidth - 2 * CELL_PADDING_X;
    drawRow([wrapText(layout.clean(doc.emptyText), fonts.regular, BODY_SIZE, width)]);
  }
  for (const row of doc.rows) {
    drawRow(layout.wrapCells(row, fonts.regular));
  }
}

// Runs last: the page label needs the final page count.
function drawFooters(pages: readonly PDFPage[], doc: PdfTableDocument, layout: TableLayout): void {
  const { fonts, clean, margin, contentWidth } = layout;
  const pageLabelTemplate = doc.pageLabel ?? "{page} / {pages}";
  const style = { y: margin.bottom, size: FOOTER_SIZE, font: fonts.regular, color: MUTED_COLOR };
  pages.forEach((page, index) => {
    const label = clean(
      pageLabelTemplate
        .replaceAll("{page}", String(index + 1))
        .replaceAll("{pages}", String(pages.length)),
    );
    const labelWidth = fonts.regular.widthOfTextAtSize(label, FOOTER_SIZE);
    if (doc.footerText !== undefined) {
      const footerText = fitSingleLine(
        clean(doc.footerText.replace(/\s+/g, " ")),
        fonts.regular,
        FOOTER_SIZE,
        contentWidth - labelWidth - 2 * CELL_PADDING_X,
      );
      page.drawText(footerText, { x: margin.left, ...style });
    }
    page.drawText(label, { x: margin.left + contentWidth - labelWidth, ...style });
  });
}

export async function renderTablePdf(
  untrustedDoc: PdfTableDocument,
  options?: PdfTableOptions,
): Promise<PdfTableResult> {
  // Direct callers bypass renderTablePdfRequest, so the size caps are enforced here too.
  const parsed = pdfTableDocumentSchema.safeParse(untrustedDoc);
  if (!parsed.success) {
    throw new RendererError(
      `table document is invalid: ${parsed.error.message}`,
      "invalid_payload",
    );
  }
  const doc = parsed.data;
  assertRowShape(doc);

  const pdf = await PDFDocument.create({ updateMetadata: false });
  const layout = resolveTableLayout(doc, options, {
    regular: await pdf.embedFont(StandardFonts.Helvetica),
    bold: await pdf.embedFont(StandardFonts.HelveticaBold),
  });

  const flow = createPageFlow(pdf, layout);
  drawIntroBlock(flow, doc, layout);
  drawTable(flow, doc, layout);
  const pages = pdf.getPages();
  drawFooters(pages, doc, layout);

  const pdfBytes = await pdf.save();
  return { pdfBytes, pageCount: pages.length };
}
