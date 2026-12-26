import { isOneOf } from "@cosmicdrift/kumiko-types/type-guards";
import type { Element as ScanElement } from "happy-dom";
import type { CompileDocumentBodyOptions } from "./compile-document-body.ts";
import { appendStyle } from "./compile-document-styles.ts";
import { DOCUMENT_TEXT_ALIGNMENTS } from "./web/document-schema.ts";

const MAIL_LINK_DEFAULT_COLOR = "#1f5468";

const MAIL_BUTTON_STYLE =
  "display:inline-block;padding:10px 20px;border-radius:6px;background-color:#1f5468;color:#ffffff;font-weight:600;text-decoration:none";

const MAIL_TABLE_STYLE = "width:100%;border-collapse:collapse";
const MAIL_TABLE_CELL_STYLE = "padding:6px 12px;vertical-align:top;border-bottom:1px solid #e5e5e5";
const MAIL_TABLE_HEAD_STYLE = "font-size:12px;font-weight:600;color:#6b7280;text-align:left";
const MAIL_SMALL_STYLE = "font-size:13px;color:#4A515E";
const MAIL_DANGER_STYLE = "color:#A1161B";
const MAIL_HEADING_STYLES: Readonly<Record<string, string>> = {
  h1: "margin:0 0 12px 0;font-size:30px;line-height:1.15;font-weight:700;letter-spacing:-0.035em;color:#0B0D12",
  h2: "margin:0 0 12px 0;font-size:24px;line-height:1.2;font-weight:700;letter-spacing:-0.02em;color:#0B0D12",
  h3: "margin:20px 0 8px 0;font-size:17px;line-height:1.3;font-weight:600;color:#0B0D12",
};

export function mailLinkStyle(link: ScanElement, options: CompileDocumentBodyOptions): string {
  if (link.hasAttribute("data-button")) return options.buttonInlineStyle ?? MAIL_BUTTON_STYLE;
  return `color:${options.linkColor ?? MAIL_LINK_DEFAULT_COLOR}`;
}

function rewriteAlignment(element: ScanElement): void {
  const align = element.getAttribute("data-align");
  element.removeAttribute("data-align");
  if (isOneOf(DOCUMENT_TEXT_ALIGNMENTS, align)) appendStyle(element, `text-align:${align}`);
}

function applyAlignmentInlineStyles(root: ScanElement): void {
  for (const element of Array.from(root.querySelectorAll("[data-align]"))) {
    rewriteAlignment(element);
  }
  for (const element of Array.from(root.querySelectorAll("[data-size]"))) {
    element.removeAttribute("data-size");
    appendStyle(element, MAIL_SMALL_STYLE);
  }
  for (const element of Array.from(root.querySelectorAll("[data-tone]"))) {
    element.removeAttribute("data-tone");
    appendStyle(element, MAIL_DANGER_STYLE);
  }
}

function applyHeadingInlineStyles(root: ScanElement): void {
  for (const heading of Array.from(root.querySelectorAll("h1, h2, h3"))) {
    const style = MAIL_HEADING_STYLES[heading.tagName.toLowerCase()];
    if (style !== undefined) appendStyle(heading, style);
  }
}

function applyTableInlineStyles(root: ScanElement): void {
  for (const table of Array.from(root.querySelectorAll("table"))) {
    appendStyle(table, MAIL_TABLE_STYLE);
  }
  for (const cell of Array.from(root.querySelectorAll("td, th"))) {
    appendStyle(cell, MAIL_TABLE_CELL_STYLE);
  }
  for (const head of Array.from(root.querySelectorAll("th"))) {
    appendStyle(head, MAIL_TABLE_HEAD_STYLE);
  }
}

export function applyMailInlineStyles(
  root: ScanElement,
  options: CompileDocumentBodyOptions,
): void {
  if (options.alignmentAsInlineStyle === true) applyAlignmentInlineStyles(root);
  if (options.headingAsInlineStyle === true) applyHeadingInlineStyles(root);
  if (options.tableAsInlineStyle === true) applyTableInlineStyles(root);
}
