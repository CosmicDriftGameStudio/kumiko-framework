import type { FieldIssue } from "@cosmicdrift/kumiko-framework/errors";
import type { JSONContent } from "@tiptap/core";
import type {
  BlockInput,
  DocumentBlockInputType,
  Row,
  Run,
  RunOrBreak,
  TextFormat,
  TextStyle,
} from "./document-block-schema.ts";
import type { LayoutRegionName } from "./layout-regions.ts";
import type { DocumentOpsKind } from "./web/constants.ts";
import {
  type DocumentToolbarBlock,
  documentBlocksForKind,
  PDF_LAYOUT_DOCUMENT_BLOCKS,
} from "./web/document-blocks.ts";
import {
  isDocumentPlaceholderHref,
  isDocumentReferenceName,
  isDocumentResourceKey,
} from "./web/document-schema.ts";
import { lineToContent, singleLine } from "./web/placeholder-text.ts";

export const MAX_BODY_BLOCKS = 300;

type AllowedBlock = DocumentToolbarBlock | "frame";

// Text blocks and lists exist in every kind; every other input type needs its block in the kind's set.
const REQUIRED_BLOCK: Readonly<Record<DocumentBlockInputType, AllowedBlock | null>> = {
  paragraph: null,
  heading: null,
  list: null,
  table: "table",
  frame: "frame",
  image: "image",
  button: "button",
  divider: "divider",
  pageBreak: "pageBreak",
};

// A frame sits on the page of a PDF body; layout regions and mails have none.
export function allowedBlocksFor(kind: DocumentOpsKind): readonly AllowedBlock[] {
  if (kind === "pdf-layout") return PDF_LAYOUT_DOCUMENT_BLOCKS;
  const blocks = documentBlocksForKind(kind);
  return kind === "document-pdf" ? [...blocks, "frame"] : blocks;
}

function isBlockTypeAllowed(type: DocumentBlockInputType, kind: DocumentOpsKind): boolean {
  const required = REQUIRED_BLOCK[type];
  return required === null || allowedBlocksFor(kind).includes(required);
}

export function patchIssue(
  path: string,
  code: string,
  params?: Readonly<Record<string, unknown>>,
): FieldIssue {
  const camel = code.replace(/_([a-z])/g, (_match, letter: string) => letter.toUpperCase());
  return {
    path,
    code,
    i18nKey: `templateResolver.errors.patch.${camel}`,
    ...(params === undefined ? {} : { params }),
  };
}

type Mark = NonNullable<JSONContent["marks"]>[number];
type InlineSource = {
  readonly text?: string | undefined;
  readonly runs?: readonly RunOrBreak[] | undefined;
};
type TextBlock = InlineSource &
  TextFormat & {
    readonly type: "paragraph" | "heading";
    readonly level?: number;
  };

export type BuildContext = {
  readonly kind: DocumentOpsKind;
  readonly region?: LayoutRegionName | undefined;
  readonly issues: FieldIssue[];
};

function report(
  ctx: BuildContext,
  path: string,
  code: string,
  params?: Readonly<Record<string, unknown>>,
): void {
  ctx.issues.push(patchIssue(path, code, params));
}

export function countBlocks(blocks: readonly BlockInput[]): number {
  return blocks.reduce(
    (sum, block) => sum + 1 + (block.type === "frame" ? block.blocks.length : 0),
    0,
  );
}

function isTextStyleSet(style: TextStyle): boolean {
  return style.font !== undefined || style.sizePt !== undefined || style.color !== undefined;
}

function textStyleMarks(style: TextStyle): Mark[] {
  if (!isTextStyleSet(style)) return [];
  return [
    {
      type: "documentTextStyle",
      attrs: { color: style.color ?? null, font: style.font ?? null, sizePt: style.sizePt ?? null },
    },
  ];
}

function runMarks(run: Run): Mark[] {
  return [
    ...(run.bold === true ? [{ type: "bold" }] : []),
    ...(run.italic === true ? [{ type: "italic" }] : []),
    ...(run.underline === true ? [{ type: "underline" }] : []),
  ];
}

function withMarks(nodes: JSONContent[], marks: Mark[]): JSONContent[] {
  return marks.length === 0
    ? nodes
    : nodes.map((node) => ({ ...node, marks: [...(node.marks ?? []), ...marks] }));
}

function definedStyle(style: TextStyle): TextStyle {
  return {
    ...(style.font === undefined ? {} : { font: style.font }),
    ...(style.sizePt === undefined ? {} : { sizePt: style.sizePt }),
    ...(style.color === undefined ? {} : { color: style.color }),
  };
}

function inlineNodes(
  ctx: BuildContext,
  path: string,
  source: InlineSource & Pick<TextFormat, "textStyle">,
): JSONContent[] {
  const { text, runs, textStyle } = source;
  if ((text === undefined) === (runs === undefined)) {
    report(ctx, path, "text_or_runs_required");
    return [];
  }
  const base = textStyle === undefined ? {} : definedStyle(textStyle);
  if (runs === undefined) {
    return withMarks(lineToContent(singleLine(text ?? "")), textStyleMarks(base));
  }
  return runs.flatMap((run): JSONContent[] =>
    "hardBreak" in run
      ? [{ type: "hardBreak" }]
      : withMarks(lineToContent(singleLine(run.text), run.dateStyle), [
          ...runMarks(run),
          ...textStyleMarks({ ...base, ...definedStyle(run) }),
        ]),
  );
}

// An unset option stays out of the document instead of becoming an `undefined` attribute.
function definedOnly(values: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined));
}

function optionalAttrs(values: Record<string, unknown>): { attrs?: Record<string, unknown> } {
  const attrs = definedOnly(values);
  return Object.keys(attrs).length === 0 ? {} : { attrs };
}

function formatAttributes(
  ctx: BuildContext,
  path: string,
  format: TextFormat,
): Record<string, unknown> {
  if (format.align !== undefined && !allowedBlocksFor(ctx.kind).includes("align")) {
    report(ctx, `${path}.align`, "block_not_allowed", { type: "align", kind: ctx.kind });
  }
  return definedOnly({
    textAlign: format.align,
    lineHeight: format.style?.lineHeight,
    spaceBeforePt: format.style?.spaceBeforePt,
    spaceAfterPt: format.style?.spaceAfterPt,
  });
}

function textBlockNode(ctx: BuildContext, path: string, block: TextBlock): JSONContent {
  return {
    type: block.type,
    ...optionalAttrs({ level: block.level, ...formatAttributes(ctx, path, block) }),
    content: inlineNodes(ctx, path, block),
  };
}

function listNode(ctx: BuildContext, path: string, block: Extract<BlockInput, { type: "list" }>) {
  return {
    type: block.ordered ? "orderedList" : "bulletList",
    content: block.items.map((item, index): JSONContent => {
      const source: InlineSource = typeof item === "string" ? { text: item } : { runs: item };
      const paragraph = { ...block, ...source, type: "paragraph" as const };
      return {
        type: "listItem",
        content: [textBlockNode(ctx, `${path}.items.${index}`, paragraph)],
      };
    }),
  };
}

function rowNode(
  ctx: BuildContext,
  path: string,
  row: Row,
  options: {
    readonly header: boolean;
    readonly widths: readonly number[] | undefined;
    readonly attrs?: Record<string, unknown>;
  },
): JSONContent {
  if (options.widths !== undefined && options.widths.length !== row.cells.length) {
    report(ctx, `${path}.cells`, "invalid_table", {
      problem: "columnWidthsPx must match the cells per row",
    });
  }
  return {
    type: "tableRow",
    ...optionalAttrs({ ...options.attrs, lineAbove: row.lineAbove, lineBelow: row.lineBelow }),
    content: row.cells.map((cell, index): JSONContent => {
      const width = options.widths?.[index];
      const paragraph = { ...cell, type: "paragraph" as const };
      return {
        type: options.header ? "tableHeader" : "tableCell",
        ...optionalAttrs({
          background: cell.background,
          colwidth: width === undefined ? undefined : [width],
        }),
        content: [textBlockNode(ctx, `${path}.cells.${index}`, paragraph)],
      };
    }),
  };
}

function reportInvalidRepeat(
  ctx: BuildContext,
  path: string,
  repeat: Extract<BlockInput, { type: "table" }>["repeat"],
): void {
  if (repeat === undefined) return;
  if (!isDocumentReferenceName(repeat.each)) {
    report(ctx, `${path}.repeat.each`, "invalid_repeat_variable", { each: repeat.each });
  }
  if (!allowedBlocksFor(ctx.kind).includes("repeat")) {
    report(ctx, `${path}.repeat`, "block_not_allowed", { type: "repeat", kind: ctx.kind });
  }
}

function tableNode(ctx: BuildContext, path: string, block: Extract<BlockInput, { type: "table" }>) {
  const { header, repeat, rowsAfterRepeat } = block;
  if (rowsAfterRepeat !== undefined && repeat === undefined) {
    report(ctx, `${path}.rowsAfterRepeat`, "invalid_table", {
      problem: "rowsAfterRepeat needs a repeat row to follow",
    });
  }
  reportInvalidRepeat(ctx, path, repeat);
  const rowAt = (
    row: Row,
    at: string,
    extra?: { readonly header?: boolean; readonly attrs?: Record<string, unknown> },
  ) =>
    rowNode(ctx, `${path}.${at}`, row, { header: false, widths: block.columnWidthsPx, ...extra });
  const rows = [
    ...(header === undefined
      ? []
      : [rowAt(header, "header", { header: true, attrs: { repeatHeader: true } })]),
    ...block.rows.map((row, index) => rowAt(row, `rows.${index}`)),
    ...(repeat === undefined
      ? []
      : [rowAt(repeat.row, "repeat.row", { attrs: { each: repeat.each } })]),
    ...(rowsAfterRepeat ?? []).map((row, index) => rowAt(row, `rowsAfterRepeat.${index}`)),
  ];
  const cellCounts = new Set(rows.map((row) => row.content?.length ?? 0));
  if (rows.length === 0 || cellCounts.size > 1) {
    report(ctx, path, "invalid_table", {
      problem: "needs a row and the same number of cells in every row",
    });
  }
  return {
    type: "table",
    ...optionalAttrs({
      borders: block.borders,
      cellPaddingMm: block.cellPaddingMm,
      widthMm: block.widthMm,
      align: block.align,
    }),
    content: rows,
  };
}

function frameNode(
  ctx: BuildContext,
  path: string,
  input: Extract<BlockInput, { type: "frame" }>,
): JSONContent {
  return {
    type: "documentFrame",
    attrs: {
      xMm: input.xMm,
      yMm: input.yMm,
      widthMm: input.widthMm,
      heightMm: input.heightMm,
      preset: input.preset ?? null,
      reserveFlow: input.reserveFlow ?? true,
    },
    content: input.blocks.map((inner, index) => blockNode(ctx, `${path}.blocks.${index}`, inner)),
  };
}

// Only the header and footer print outside the page margins, so only they can reach the paper edge.
function isBleedRegion(region: LayoutRegionName | undefined): boolean {
  return region === "header" || region === "footer";
}

function dividerNode(input: Extract<BlockInput, { type: "divider" }>): JSONContent {
  return { type: "divider", ...optionalAttrs({ color: input.color, weightPt: input.weightPt }) };
}

function imageNode(
  ctx: BuildContext,
  path: string,
  input: Extract<BlockInput, { type: "image" }>,
): JSONContent {
  if (!isDocumentResourceKey(input.resource)) {
    report(ctx, `${path}.resource`, "invalid_resource_key", { resource: input.resource });
  }
  if (input.bleed === true && !(ctx.kind === "pdf-layout" && isBleedRegion(ctx.region))) {
    report(ctx, `${path}.bleed`, "bleed_not_allowed", { kind: ctx.kind });
  }
  return {
    type: "resource",
    attrs: definedOnly({
      resource: input.resource,
      alt: input.alt ?? null,
      widthMm: input.widthMm,
      align: input.align,
      bleed: input.bleed === true ? true : undefined,
    }),
  };
}

function buttonNode(
  ctx: BuildContext,
  path: string,
  input: Extract<BlockInput, { type: "button" }>,
): JSONContent {
  if (!isDocumentPlaceholderHref(input.href)) {
    report(ctx, `${path}.href`, "invalid_button_href", { href: input.href });
  }
  return {
    type: "button",
    attrs: { href: input.href },
    content: lineToContent(singleLine(input.text)),
  };
}

export function blockNode(ctx: BuildContext, path: string, input: BlockInput): JSONContent {
  if (!isBlockTypeAllowed(input.type, ctx.kind)) {
    report(ctx, `${path}.type`, "block_not_allowed", { type: input.type, kind: ctx.kind });
  }
  switch (input.type) {
    case "paragraph":
    case "heading":
      return textBlockNode(ctx, path, input);
    case "list":
      return listNode(ctx, path, input);
    case "table":
      return tableNode(ctx, path, input);
    case "frame":
      return frameNode(ctx, path, input);
    case "image":
      return imageNode(ctx, path, input);
    case "button":
      return buttonNode(ctx, path, input);
    case "divider":
      return dividerNode(input);
    case "pageBreak":
      return { type: input.type };
  }
}

const PRINT_ATTRIBUTES = [
  "lineHeight",
  "spaceBeforePt",
  "spaceAfterPt",
  "background",
  "colwidth",
  "borders",
  "cellPaddingMm",
  "lineAbove",
  "lineBelow",
] as const;

function isPresent(value: unknown): boolean {
  return value !== undefined && value !== null;
}

// An image's bleed defaults to false, so a present attribute alone says nothing there.
function hasPrintOnlyBoxAttributes(node: JSONContent): boolean {
  const attrs = node.attrs;
  if (node.type === "resource") {
    return (
      attrs?.["bleed"] === true || isPresent(attrs?.["widthMm"]) || isPresent(attrs?.["align"])
    );
  }
  if (node.type === "table") return isPresent(attrs?.["widthMm"]) || isPresent(attrs?.["align"]);
  return node.type === "divider" && (isPresent(attrs?.["color"]) || isPresent(attrs?.["weightPt"]));
}

// Frames are refused as blocks, so only the styling that would ride along in other blocks counts here.
export function usesPrintStyling(node: JSONContent): boolean {
  if (node.marks?.some((mark) => mark.type === "documentTextStyle")) return true;
  if (PRINT_ATTRIBUTES.some((name) => isPresent(node.attrs?.[name]))) return true;
  if (hasPrintOnlyBoxAttributes(node)) return true;
  return (node.content ?? []).some(usesPrintStyling);
}

// Only a PDF applies print styling; a mail would keep it through the rebuild and the sanitizer refuses it on write.
export function refusePrintStyling(
  kind: DocumentOpsKind,
  node: JSONContent,
  path: string,
): FieldIssue | null {
  return kind === "mail" && usesPrintStyling(node)
    ? patchIssue(path, "print_style_not_allowed", { kind })
    : null;
}

const TEXT_BLOCK_NODE_TYPES: ReadonlySet<string> = new Set(["paragraph", "heading"]);
const INLINE_NODE_TYPES: ReadonlySet<string> = new Set(["text", "variable"]);

function mergeTextStyleMark(node: JSONContent, style: TextStyle): JSONContent {
  const existing = node.marks?.find((mark) => mark.type === "documentTextStyle");
  const merged = {
    color: null,
    font: null,
    sizePt: null,
    ...existing?.attrs,
    ...definedStyle(style),
  };
  return {
    ...node,
    marks: [
      ...(node.marks ?? []).filter((mark) => mark.type !== "documentTextStyle"),
      { type: "documentTextStyle", attrs: merged },
    ],
  };
}

function mapNodesOfTypes(
  node: JSONContent,
  types: ReadonlySet<string>,
  change: (match: JSONContent) => JSONContent,
): JSONContent {
  if (types.has(node.type ?? "")) return change(node);
  return node.content === undefined
    ? node
    : { ...node, content: node.content.map((child) => mapNodesOfTypes(child, types, change)) };
}

export const FORMATTABLE_NODE_TYPES: ReadonlySet<string> = new Set([
  "paragraph",
  "heading",
  "bulletList",
  "orderedList",
]);

// Applies the given format to a paragraph, heading or list, keeping everything it does not mention.
export function formatNode(
  ctx: BuildContext,
  path: string,
  node: JSONContent,
  format: TextFormat,
): JSONContent {
  const attrs = formatAttributes(ctx, path, format);
  const withAttrs =
    Object.keys(attrs).length === 0
      ? node
      : mapNodesOfTypes(node, TEXT_BLOCK_NODE_TYPES, (block) => ({
          ...block,
          attrs: { ...block.attrs, ...attrs },
        }));
  const { textStyle } = format;
  return textStyle === undefined
    ? withAttrs
    : mapNodesOfTypes(withAttrs, INLINE_NODE_TYPES, (inline) =>
        mergeTextStyleMark(inline, textStyle),
      );
}
