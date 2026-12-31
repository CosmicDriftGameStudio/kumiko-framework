// Tiptap-free on purpose: the web barrel imports this, a tiptap import would ship the editor at app start.
import { isOneOf, isPlainObject } from "@cosmicdrift/kumiko-types/type-guards";
import { DOCUMENT_FONTS, type DocumentFont } from "./document-fonts.ts";
import type {
  DocumentBlockStyle,
  DocumentFrameBox,
  DocumentRowLine,
  DocumentTextStyle,
} from "./document-style-css.ts";
import { HEX_COLOR_PATTERN } from "./mail-layout-constants.ts";

export const TEXT_SIZE_PT_RANGE = { min: 4, max: 72 } as const;
export const LINE_HEIGHT_RANGE = { min: 0.8, max: 3 } as const;
export const PARAGRAPH_SPACE_PT_RANGE = { min: 0, max: 200 } as const;
export const FRAME_MM_RANGE = { min: 0, max: 1000 } as const;
export const COLWIDTH_PX_RANGE = { min: 1, max: 5000 } as const;
export const IMAGE_WIDTH_MM_RANGE = { min: 0.1, max: 210 } as const;
export const DIVIDER_WEIGHT_PT_RANGE = { min: 0.25, max: 4 } as const;
export const CELL_PADDING_MM_RANGE = { min: 0, max: 10 } as const;
export const TABLE_WIDTH_MM_RANGE = IMAGE_WIDTH_MM_RANGE;

export const DOCUMENT_IMAGE_ALIGNMENTS = ["left", "center", "right"] as const;
export type DocumentImageAlignment = (typeof DOCUMENT_IMAGE_ALIGNMENTS)[number];

export const DOCUMENT_TABLE_ALIGNMENTS = DOCUMENT_IMAGE_ALIGNMENTS;
export type DocumentTableAlignment = DocumentImageAlignment;

export const FRAME_PRESETS = ["address", "text"] as const;
export type DocumentFramePreset = (typeof FRAME_PRESETS)[number];

export type AttributeSource = { getAttribute(name: string): string | null };

export type Range = { readonly min: number; readonly max: number };

const PLAIN_DECIMAL = /^\d+(\.\d+)?$/;

export function readNumber(raw: string | null, range: Range): number | null {
  if (raw === null || !PLAIN_DECIMAL.test(raw)) return null;
  const value = Number(raw);
  return Number.isFinite(value) && value >= range.min && value <= range.max ? value : null;
}

function readHexColor(raw: string | null): string | null {
  return raw !== null && HEX_COLOR_PATTERN.test(raw) ? raw : null;
}

export function readEnumAttribute<const T extends readonly string[]>(
  element: AttributeSource,
  attribute: string,
  allowed: T,
): T[number] | null {
  const raw = element.getAttribute(attribute);
  return isOneOf(allowed, raw) ? raw : null;
}

export function renderEnumAttribute<const T extends readonly string[]>(
  attributes: Record<string, unknown>,
  key: string,
  dataAttribute: string,
  allowed: T,
): Record<string, string> {
  const value = attributes[key];
  return isOneOf(allowed, value) ? { [dataAttribute]: value } : {};
}

function readFont(raw: string | null): DocumentFont | null {
  return isOneOf(DOCUMENT_FONTS, raw) ? raw : null;
}

export function readTextStyleAttributes(element: AttributeSource): Required<DocumentTextStyle> {
  return {
    color: readHexColor(element.getAttribute("data-color")),
    font: readFont(element.getAttribute("data-font")),
    sizePt: readNumber(element.getAttribute("data-size-pt"), TEXT_SIZE_PT_RANGE),
  };
}

export function readBlockStyleAttributes(element: AttributeSource): Required<DocumentBlockStyle> {
  return {
    lineHeight: readNumber(element.getAttribute("data-line-height"), LINE_HEIGHT_RANGE),
    spaceBeforePt: readNumber(element.getAttribute("data-space-before"), PARAGRAPH_SPACE_PT_RANGE),
    spaceAfterPt: readNumber(element.getAttribute("data-space-after"), PARAGRAPH_SPACE_PT_RANGE),
  };
}

export type DocumentFrameAttributes = DocumentFrameBox & {
  readonly preset: DocumentFramePreset | null;
  readonly reserveFlow: boolean;
};

export function readFrameAttributes(element: AttributeSource): DocumentFrameAttributes | null {
  const xMm = readNumber(element.getAttribute("data-x"), FRAME_MM_RANGE);
  const yMm = readNumber(element.getAttribute("data-y"), FRAME_MM_RANGE);
  const widthMm = readNumber(element.getAttribute("data-width"), FRAME_MM_RANGE);
  const heightMm = readNumber(element.getAttribute("data-height"), FRAME_MM_RANGE);
  if (xMm === null || yMm === null || widthMm === null || heightMm === null) return null;
  const preset = element.getAttribute("data-frame-preset");
  return {
    xMm,
    yMm,
    widthMm,
    heightMm,
    preset: isOneOf(FRAME_PRESETS, preset) ? preset : null,
    reserveFlow: element.getAttribute("data-frame-flow") !== "over",
  };
}

export function readImageWidthMm(element: AttributeSource): number | null {
  return readNumber(element.getAttribute("data-width-mm"), IMAGE_WIDTH_MM_RANGE);
}

export function readImageAlign(element: AttributeSource): DocumentImageAlignment | null {
  return readEnumAttribute(element, "data-align", DOCUMENT_IMAGE_ALIGNMENTS);
}

export function readDividerColor(element: AttributeSource): string | null {
  return readHexColor(element.getAttribute("data-color"));
}

export function readDividerWeightPt(element: AttributeSource): number | null {
  return readNumber(element.getAttribute("data-weight-pt"), DIVIDER_WEIGHT_PT_RANGE);
}

export function readCellPaddingMm(element: AttributeSource): number | null {
  return readNumber(element.getAttribute("data-cell-padding-mm"), CELL_PADDING_MM_RANGE);
}

export function readTableWidthMm(element: AttributeSource): number | null {
  return readNumber(element.getAttribute("data-table-width-mm"), TABLE_WIDTH_MM_RANGE);
}

export function readTableAlign(element: AttributeSource): DocumentTableAlignment | null {
  return readEnumAttribute(element, "data-table-align", DOCUMENT_TABLE_ALIGNMENTS);
}

export const ROW_LINE_ABOVE_ATTRIBUTE = "data-line-above";
export const ROW_LINE_BELOW_ATTRIBUTE = "data-line-below";

// Serialized as "#rrggbb 0.75": one attribute per edge keeps the data-* allowlist small.
export function readRowLine(element: AttributeSource, attribute: string): DocumentRowLine | null {
  const raw = element.getAttribute(attribute);
  if (raw === null) return null;
  const [color, weight, ...rest] = raw.split(" ");
  const weightPt = readNumber(weight ?? null, DIVIDER_WEIGHT_PT_RANGE);
  const hexColor = readHexColor(color ?? null);
  return rest.length === 0 && hexColor !== null && weightPt !== null
    ? { color: hexColor, weightPt }
    : null;
}

export function isRowLine(value: unknown): value is DocumentRowLine {
  if (!isPlainObject(value)) return false;
  const { color, weightPt } = value;
  return (
    typeof color === "string" &&
    HEX_COLOR_PATTERN.test(color) &&
    typeof weightPt === "number" &&
    weightPt >= DIVIDER_WEIGHT_PT_RANGE.min &&
    weightPt <= DIVIDER_WEIGHT_PT_RANGE.max
  );
}

export function readCellBackground(element: AttributeSource): string | null {
  return readHexColor(element.getAttribute("data-background"));
}

export function readColwidth(element: AttributeSource): number[] | null {
  const raw = element.getAttribute("data-colwidth");
  if (raw === null) return null;
  const widths = raw.split(",").map((part) => readNumber(part.trim(), COLWIDTH_PX_RANGE));
  return widths.length > 0 && widths.every((width): width is number => width !== null)
    ? widths
    : null;
}

export function readRowLineAttributes(attrs: Readonly<Record<string, unknown>>): {
  readonly lineAbove: DocumentRowLine | null;
  readonly lineBelow: DocumentRowLine | null;
} {
  const { lineAbove, lineBelow } = attrs;
  return {
    lineAbove: isRowLine(lineAbove) ? lineAbove : null,
    lineBelow: isRowLine(lineBelow) ? lineBelow : null,
  };
}
