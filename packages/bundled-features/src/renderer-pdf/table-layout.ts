// Measuring a table document: page geometry, column widths and how text breaks into lines.

import type { PDFFont } from "pdf-lib";
import * as z from "zod";
import { RendererError } from "../renderer-foundation/index.ts";
import type { PdfPageFormat } from "../template-resolver/index.ts";
import type { PdfTableDocument, PdfTableOptions } from "./render-table-pdf.ts";

export const marginMmSchema = z
  .object({
    top: z.number().nonnegative().optional(),
    right: z.number().nonnegative().optional(),
    bottom: z.number().nonnegative().optional(),
    left: z.number().nonnegative().optional(),
  })
  .readonly();

const POINTS_PER_MM = 72 / 25.4;
const PAGE_SIZE_POINTS = {
  A4: { width: 595.28, height: 841.89 },
  Letter: { width: 612, height: 792 },
} as const satisfies Record<PdfPageFormat, { readonly width: number; readonly height: number }>;
const DEFAULT_MARGIN_MM = { top: 18, right: 15, bottom: 18, left: 15 } as const;

export const BODY_SIZE = 9;
const LINE_HEIGHT_FACTOR = 1.3;
export const CELL_PADDING_X = 4;
export const CELL_PADDING_Y = 3;
const FOOTER_RESERVE = 16;
export const FOOTER_SIZE = 8;
const FOOTER_MAX_LINES = 3;
const MIN_COLUMN_WIDTH = 20;
const REPLACEMENT_CHAR = "?";
const ELLIPSIS = "...";

export type Fonts = { readonly regular: PDFFont; readonly bold: PDFFont };

export function lineHeightFor(size: number): number {
  return size * LINE_HEIGHT_FACTOR;
}

function createEncodableText(font: PDFFont): (text: string) => string {
  const supported = new Set(font.getCharacterSet());
  return (text) => {
    let result = "";
    for (const char of text.replace(/\r\n?/g, "\n").replace(/\t/g, " ")) {
      const codePoint = char.codePointAt(0) ?? 0;
      result += codePoint === 0x0a || supported.has(codePoint) ? char : REPLACEMENT_CHAR;
    }
    return result;
  };
}

function breakLongWord(word: string, font: PDFFont, size: number, maxWidth: number): string[] {
  const pieces: string[] = [];
  let current = "";
  for (const char of word) {
    if (current !== "" && font.widthOfTextAtSize(current + char, size) > maxWidth) {
      pieces.push(current);
      current = char;
    } else {
      current += char;
    }
  }
  if (current !== "") pieces.push(current);
  return pieces;
}

export function wrapText(text: string, font: PDFFont, size: number, maxWidth: number): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split(/\r\n|\n|\r/)) {
    let current = "";
    for (const word of paragraph.split(" ").filter((w) => w !== "")) {
      const candidate = current === "" ? word : `${current} ${word}`;
      if (font.widthOfTextAtSize(candidate, size) <= maxWidth) {
        current = candidate;
        continue;
      }
      if (current !== "") lines.push(current);
      const pieces =
        font.widthOfTextAtSize(word, size) <= maxWidth
          ? [word]
          : breakLongWord(word, font, size, maxWidth);
      lines.push(...pieces.slice(0, -1));
      current = pieces[pieces.length - 1] ?? "";
    }
    lines.push(current);
  }
  return lines;
}

export function fitSingleLine(text: string, font: PDFFont, size: number, maxWidth: number): string {
  if (font.widthOfTextAtSize(text, size) <= maxWidth) return text;
  let fitted = text;
  while (fitted !== "" && font.widthOfTextAtSize(fitted + ELLIPSIS, size) > maxWidth) {
    fitted = fitted.slice(0, -1);
  }
  return fitted + ELLIPSIS;
}

function resolveColumnWidths(columns: PdfTableDocument["columns"], totalWidth: number): number[] {
  const totalWeight = columns.reduce((sum, column) => sum + (column.weight ?? 1), 0);
  return columns.map((column) => (totalWidth * (column.weight ?? 1)) / totalWeight);
}

export function pageLabelFor(doc: PdfTableDocument, page: number, pages: number): string {
  return (doc.pageLabel ?? "{page} / {pages}")
    .replaceAll("{page}", String(page))
    .replaceAll("{pages}", String(pages));
}

function wrapFooter(
  doc: PdfTableDocument,
  font: PDFFont,
  clean: (text: string) => string,
  contentWidth: number,
): readonly string[] {
  if (doc.footerText === undefined) return [];
  // The page count is not known yet, so room is left for a three-digit one.
  const labelWidth = font.widthOfTextAtSize(clean(pageLabelFor(doc, 999, 999)), FOOTER_SIZE);
  const width = contentWidth - labelWidth - 2 * CELL_PADDING_X;
  const lines = doc.footerText
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter((line) => line !== "")
    .flatMap((line) => wrapText(clean(line), font, FOOTER_SIZE, width));
  if (lines.length <= FOOTER_MAX_LINES) return lines;
  const rest = lines.slice(FOOTER_MAX_LINES - 1).join(" ");
  return [...lines.slice(0, FOOTER_MAX_LINES - 1), fitSingleLine(rest, font, FOOTER_SIZE, width)];
}

export type TableLayout = ReturnType<typeof resolveTableLayout>;

/** Fixes all measures up front and rejects documents that could never fit a page. */
export function resolveTableLayout(
  doc: PdfTableDocument,
  options: PdfTableOptions | undefined,
  fonts: Fonts,
) {
  const clean = createEncodableText(fonts.regular);
  const marginMm = marginMmSchema.safeParse(options?.marginMm ?? {});
  if (!marginMm.success) {
    throw new RendererError("margins must be non-negative numbers", "invalid_payload");
  }
  const pageSize = PAGE_SIZE_POINTS[options?.format ?? "A4"];
  const points = (side: keyof typeof DEFAULT_MARGIN_MM): number =>
    (marginMm.data[side] ?? DEFAULT_MARGIN_MM[side]) * POINTS_PER_MM;
  const margin = {
    top: points("top"),
    right: points("right"),
    bottom: points("bottom"),
    left: points("left"),
  };
  const contentWidth = pageSize.width - margin.left - margin.right;
  if (contentWidth < MIN_COLUMN_WIDTH * doc.columns.length) {
    throw new RendererError("margins leave no room for table columns", "invalid_payload");
  }
  const footerLines = wrapFooter(doc, fonts.regular, clean, contentWidth);
  const contentBottom =
    margin.bottom +
    FOOTER_RESERVE +
    Math.max(0, footerLines.length - 1) * lineHeightFor(FOOTER_SIZE);
  const columnWidths = resolveColumnWidths(doc.columns, contentWidth);
  const bodyLineHeight = lineHeightFor(BODY_SIZE);

  const rowSpaceOnEmptyPage = pageSize.height - margin.top - contentBottom;
  if (rowSpaceOnEmptyPage < 4 * bodyLineHeight) {
    throw new RendererError("margins leave no room for table rows", "invalid_payload");
  }

  const wrapCells = (cells: readonly string[], font: PDFFont): string[][] =>
    cells.map((cell, index) =>
      wrapText(
        clean(cell),
        font,
        BODY_SIZE,
        (columnWidths[index] ?? contentWidth) - 2 * CELL_PADDING_X,
      ),
    );
  const headerLines = wrapCells(
    doc.columns.map((column) => column.header),
    fonts.bold,
  );
  const headerHeight =
    Math.max(...headerLines.map((lines) => lines.length)) * bodyLineHeight + 2 * CELL_PADDING_Y;
  // A header this tall would leave every continuation page without room for a row.
  if (rowSpaceOnEmptyPage - headerHeight < bodyLineHeight + 2 * CELL_PADDING_Y) {
    throw new RendererError("table header leaves no room for rows", "invalid_payload");
  }
  return {
    footerLines,
    fonts,
    clean,
    wrapCells,
    pageSize,
    margin,
    contentWidth,
    contentBottom,
    columnWidths,
    bodyLineHeight,
    headerLines,
    headerHeight,
  };
}
