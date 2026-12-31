// Print-only styling of the document model: character and paragraph styles, absolutely placed
// frames, table borders and cell backgrounds. Serialized as data-* attributes (never style) so
// the sanitizer keeps its guarantee that no CSS comes from the input; compile-document-styles.ts
// turns the validated values into CSS. The read* functions in document-print-attributes.ts are the
// single place that validates a raw attribute, used by the tiptap parse rules here and the compile step.
import { isOneOf } from "@cosmicdrift/kumiko-types/type-guards";
import { Extension, Mark, mergeAttributes, Node } from "@tiptap/core";
import {
  type AttributeSource,
  DOCUMENT_IMAGE_ALIGNMENTS,
  DOCUMENT_TABLE_ALIGNMENTS,
  FRAME_PRESETS,
  isRowLine,
  LINE_HEIGHT_RANGE,
  PARAGRAPH_SPACE_PT_RANGE,
  type Range,
  ROW_LINE_ABOVE_ATTRIBUTE,
  ROW_LINE_BELOW_ATTRIBUTE,
  readCellBackground,
  readCellPaddingMm,
  readColwidth,
  readFrameAttributes,
  readNumber,
  readRowLine,
  readTableAlign,
  readTableWidthMm,
  readTextStyleAttributes,
  renderEnumAttribute,
} from "./document-print-attributes.ts";
import { HEX_COLOR_PATTERN } from "./mail-layout-constants.ts";

function definedAttributes(entries: ReadonlyArray<readonly [string, unknown]>) {
  return Object.fromEntries(
    entries.filter(([, value]) => value !== null && value !== undefined && value !== false),
  );
}

export const DocumentTextStyleMark = Mark.create({
  name: "documentTextStyle",
  addAttributes() {
    return { color: { default: null }, font: { default: null }, sizePt: { default: null } };
  },
  parseHTML() {
    return [
      {
        tag: "span[data-text-style]",
        getAttrs: (element) => {
          const style = readTextStyleAttributes(element);
          return style.color === null && style.font === null && style.sizePt === null
            ? false
            : style;
        },
      },
    ];
  },
  renderHTML({ mark }) {
    return [
      "span",
      {
        "data-text-style": "",
        ...definedAttributes([
          ["data-color", mark.attrs["color"]],
          ["data-font", mark.attrs["font"]],
          ["data-size-pt", mark.attrs["sizePt"]],
        ]),
      },
      0,
    ];
  },
});

function numberAttribute(attribute: string, range: Range, key: string) {
  return {
    default: null,
    parseHTML: (element: AttributeSource) => readNumber(element.getAttribute(attribute), range),
    renderHTML: (attributes: Record<string, unknown>) => {
      const value: unknown = attributes[key];
      return typeof value === "number" ? { [attribute]: String(value) } : {};
    },
  };
}

export const DocumentBlockStyleAttributes = Extension.create({
  name: "documentBlockStyle",
  addGlobalAttributes() {
    return [
      {
        types: ["paragraph", "heading"],
        attributes: {
          lineHeight: numberAttribute("data-line-height", LINE_HEIGHT_RANGE, "lineHeight"),
          spaceBeforePt: numberAttribute(
            "data-space-before",
            PARAGRAPH_SPACE_PT_RANGE,
            "spaceBeforePt",
          ),
          spaceAfterPt: numberAttribute(
            "data-space-after",
            PARAGRAPH_SPACE_PT_RANGE,
            "spaceAfterPt",
          ),
        },
      },
    ];
  },
});

export const documentTablePrintAttributes = {
  borders: {
    default: null,
    parseHTML: (element: AttributeSource) =>
      element.getAttribute("data-borders") === "none" ? "none" : null,
    renderHTML: (attributes: Record<string, unknown>) =>
      attributes["borders"] === "none" ? { "data-borders": "none" } : {},
  },
  cellPaddingMm: {
    default: null,
    parseHTML: (element: AttributeSource) => readCellPaddingMm(element),
    renderHTML: (attributes: Record<string, unknown>) => {
      const value: unknown = attributes["cellPaddingMm"];
      return typeof value === "number" ? { "data-cell-padding-mm": String(value) } : {};
    },
  },
  widthMm: {
    default: null,
    parseHTML: (element: AttributeSource) => readTableWidthMm(element),
    renderHTML: (attributes: Record<string, unknown>) => {
      const value: unknown = attributes["widthMm"];
      return typeof value === "number" ? { "data-table-width-mm": String(value) } : {};
    },
  },
  align: {
    default: null,
    parseHTML: (element: AttributeSource) => readTableAlign(element),
    renderHTML: (attributes: Record<string, unknown>) =>
      renderEnumAttribute(attributes, "align", "data-table-align", DOCUMENT_TABLE_ALIGNMENTS),
  },
};

function rowLineAttribute(attribute: string, key: string) {
  return {
    default: null,
    parseHTML: (element: AttributeSource) => readRowLine(element, attribute),
    renderHTML: (attributes: Record<string, unknown>) => {
      const line: unknown = attributes[key];
      return isRowLine(line) ? { [attribute]: `${line.color} ${line.weightPt}` } : {};
    },
  };
}

export const documentRowLineAttributes = {
  lineAbove: rowLineAttribute(ROW_LINE_ABOVE_ATTRIBUTE, "lineAbove"),
  lineBelow: rowLineAttribute(ROW_LINE_BELOW_ATTRIBUTE, "lineBelow"),
};

export const documentCellPrintAttributes = {
  background: {
    default: null,
    parseHTML: (element: AttributeSource) => readCellBackground(element),
    renderHTML: (attributes: Record<string, unknown>) => {
      const background: unknown = attributes["background"];
      return typeof background === "string" && HEX_COLOR_PATTERN.test(background)
        ? { "data-background": background }
        : {};
    },
  },
  colwidth: {
    default: null,
    parseHTML: (element: AttributeSource) => readColwidth(element),
    renderHTML: (attributes: Record<string, unknown>) => {
      const widths: unknown = attributes["colwidth"];
      return Array.isArray(widths) && widths.length > 0
        ? { "data-colwidth": widths.join(",") }
        : {};
    },
  },
};

export function imagePrintHtmlAttributes(attrs: Record<string, unknown>): Record<string, string> {
  const { widthMm } = attrs;
  return {
    ...(typeof widthMm === "number" ? { "data-width-mm": String(widthMm) } : {}),
    ...renderEnumAttribute(attrs, "align", "data-align", DOCUMENT_IMAGE_ALIGNMENTS),
  };
}

export function dividerPrintHtmlAttributes(attrs: Record<string, unknown>): Record<string, string> {
  const { color, weightPt } = attrs;
  return {
    ...(typeof color === "string" && HEX_COLOR_PATTERN.test(color) ? { "data-color": color } : {}),
    ...(typeof weightPt === "number" ? { "data-weight-pt": String(weightPt) } : {}),
  };
}

export const DocumentFrame = Node.create({
  name: "documentFrame",
  group: "block",
  content: "block+",
  isolating: true,
  defining: true,
  addAttributes() {
    return {
      xMm: { default: 0 },
      yMm: { default: 0 },
      widthMm: { default: 0 },
      heightMm: { default: 0 },
      preset: { default: null },
      reserveFlow: { default: true },
    };
  },
  parseHTML() {
    return [
      {
        tag: "div[data-frame]",
        getAttrs: (element) => readFrameAttributes(element) ?? false,
      },
    ];
  },
  renderHTML({ node }) {
    const { xMm, yMm, widthMm, heightMm, preset, reserveFlow } = node.attrs;
    return [
      "div",
      mergeAttributes(
        { "data-frame": "" },
        {
          "data-x": String(xMm),
          "data-y": String(yMm),
          "data-width": String(widthMm),
          "data-height": String(heightMm),
        },
        isOneOf(FRAME_PRESETS, preset) ? { "data-frame-preset": preset } : {},
        reserveFlow === false ? { "data-frame-flow": "over" } : {},
      ),
      0,
    ];
  },
});
