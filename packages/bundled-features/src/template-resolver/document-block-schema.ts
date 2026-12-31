import * as z from "zod";
import { DOCUMENT_FONTS } from "./web/document-fonts.ts";
import {
  CELL_PADDING_MM_RANGE,
  COLWIDTH_PX_RANGE,
  DIVIDER_WEIGHT_PT_RANGE,
  DOCUMENT_IMAGE_ALIGNMENTS,
  DOCUMENT_TABLE_ALIGNMENTS,
  FRAME_MM_RANGE,
  FRAME_PRESETS,
  IMAGE_WIDTH_MM_RANGE,
  LINE_HEIGHT_RANGE,
  PARAGRAPH_SPACE_PT_RANGE,
  TABLE_WIDTH_MM_RANGE,
  TEXT_SIZE_PT_RANGE,
} from "./web/document-print-attributes.ts";
import { DOCUMENT_DATE_STYLES, DOCUMENT_TEXT_ALIGNMENTS } from "./web/document-schema.ts";
import { HEX_COLOR_PATTERN } from "./web/mail-layout-constants.ts";

export const DOCUMENT_BLOCK_INPUT_TYPES = [
  "paragraph",
  "heading",
  "list",
  "table",
  "frame",
  "image",
  "button",
  "divider",
  "pageBreak",
] as const;
export type DocumentBlockInputType = (typeof DOCUMENT_BLOCK_INPUT_TYPES)[number];

const singleLineText = z.string().max(2000);
const hexColor = z.string().regex(HEX_COLOR_PATTERN, "must be a #rrggbb color");
const rangeNumber = (range: { readonly min: number; readonly max: number }) =>
  z.number().min(range.min).max(range.max);
const alignSchema = z.enum(DOCUMENT_TEXT_ALIGNMENTS);

const textStyleSchema = z.object({
  font: z.enum(DOCUMENT_FONTS).optional(),
  sizePt: rangeNumber(TEXT_SIZE_PT_RANGE).optional(),
  color: hexColor.optional(),
});

const runSchema = textStyleSchema.extend({
  text: singleLineText,
  bold: z.boolean().optional(),
  italic: z.boolean().optional(),
  underline: z.boolean().optional(),
  dateStyle: z.enum(DOCUMENT_DATE_STYLES).optional(),
});
// A line break inside a paragraph or table cell; the lines around it keep their own formatting.
const hardBreakSchema = z.object({ hardBreak: z.literal(true) });
const runsSchema = z
  .array(z.union([runSchema, hardBreakSchema]))
  .min(1)
  .max(50);

const blockStyleSchema = z.object({
  lineHeight: rangeNumber(LINE_HEIGHT_RANGE).optional(),
  spaceBeforePt: rangeNumber(PARAGRAPH_SPACE_PT_RANGE).optional(),
  spaceAfterPt: rangeNumber(PARAGRAPH_SPACE_PT_RANGE).optional(),
});

const textFormatShape = {
  align: alignSchema.optional(),
  style: blockStyleSchema.optional(),
  textStyle: textStyleSchema.optional(),
};

// Either text or runs; the pair is checked when the node is built, because a refinement would hide the shape from a tool schema.
const inlineShape = { text: singleLineText.optional(), runs: runsSchema.optional() };

const cellSchema = z.object({
  ...inlineShape,
  background: hexColor.optional(),
  align: alignSchema.optional(),
});
// A rule over or under a row, e.g. the dark line under a table header or above a total.
const rowLineSchema = z.object({
  color: hexColor,
  weightPt: rangeNumber(DIVIDER_WEIGHT_PT_RANGE),
});
const rowSchema = z.object({
  cells: z.array(cellSchema).min(1).max(20),
  lineAbove: rowLineSchema.optional(),
  lineBelow: rowLineSchema.optional(),
});

const paragraphSchema = z.object({
  type: z.literal("paragraph"),
  ...inlineShape,
  ...textFormatShape,
});
const headingSchema = z.object({
  type: z.literal("heading"),
  level: z.number().int().min(1).max(3),
  ...inlineShape,
  ...textFormatShape,
});
const listSchema = z.object({
  type: z.literal("list"),
  ordered: z.boolean(),
  items: z
    .array(z.union([singleLineText, runsSchema]))
    .min(1)
    .max(100),
  ...textFormatShape,
});
const tableSchema = z.object({
  type: z.literal("table"),
  borders: z.literal("none").optional(),
  cellPaddingMm: rangeNumber(CELL_PADDING_MM_RANGE).optional(),
  widthMm: rangeNumber(TABLE_WIDTH_MM_RANGE).optional(),
  align: z.enum(DOCUMENT_TABLE_ALIGNMENTS).optional(),
  columnWidthsPx: z.array(rangeNumber(COLWIDTH_PX_RANGE)).min(1).max(20).optional(),
  header: rowSchema.optional(),
  rows: z.array(rowSchema).max(100),
  repeat: z.object({ each: z.string().min(1).max(100), row: rowSchema }).optional(),
  rowsAfterRepeat: z.array(rowSchema).max(100).optional(),
});
const imageSchema = z.object({
  type: z.literal("image"),
  resource: z.string().min(1).max(200),
  alt: z.string().max(500).optional(),
  widthMm: rangeNumber(IMAGE_WIDTH_MM_RANGE).optional(),
  align: z.enum(DOCUMENT_IMAGE_ALIGNMENTS).optional(),
  bleed: z.boolean().optional(),
});
const dividerSchema = z.object({
  type: z.literal("divider"),
  color: hexColor.optional(),
  weightPt: rangeNumber(DIVIDER_WEIGHT_PT_RANGE).optional(),
});

const frameSchema = z.object({
  type: z.literal("frame"),
  xMm: rangeNumber(FRAME_MM_RANGE),
  yMm: rangeNumber(FRAME_MM_RANGE),
  widthMm: rangeNumber(FRAME_MM_RANGE),
  heightMm: rangeNumber(FRAME_MM_RANGE),
  preset: z.enum(FRAME_PRESETS).optional(),
  reserveFlow: z.boolean().optional(),
  blocks: z
    .array(
      z.discriminatedUnion("type", [
        paragraphSchema,
        headingSchema,
        listSchema,
        tableSchema,
        imageSchema,
      ]),
    )
    .min(1)
    .max(30),
});

export const blockInputSchema = z.discriminatedUnion("type", [
  paragraphSchema,
  headingSchema,
  listSchema,
  tableSchema,
  frameSchema,
  imageSchema,
  z.object({ type: z.literal("button"), text: singleLineText, href: z.string().max(300) }),
  dividerSchema,
  z.object({ type: z.literal("pageBreak") }),
]);

export type BlockInput = z.infer<typeof blockInputSchema>;
export const blockFormatSchema = z.object(textFormatShape);
export type TextFormat = z.infer<typeof blockFormatSchema>;
export type TextStyle = z.infer<typeof textStyleSchema>;
export type Run = z.infer<typeof runSchema>;
export type RunOrBreak = z.infer<typeof runsSchema>[number];
export type Row = z.infer<typeof rowSchema>;
