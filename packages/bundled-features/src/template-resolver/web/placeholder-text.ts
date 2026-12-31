import { collapseLineBreaks } from "@cosmicdrift/kumiko-types/collapse-line-breaks";
import type { JSONContent } from "@tiptap/core";
import type { DocumentDateStyle } from "./date-variable-names.ts";
import { isDocumentReferenceName } from "./document-reference-name.ts";

const PLACEHOLDER_TOKEN = /\{\{([^{}]*)\}\}/g;

// Names the schema refuses stay plain text, so a typo never becomes a chip
// that the server would reject.
export function lineToContent(text: string, dateStyle?: DocumentDateStyle): JSONContent[] {
  const content: JSONContent[] = [];
  let cursor = 0;
  const pushText = (value: string): void => {
    if (value !== "") content.push({ type: "text", text: value });
  };
  for (const match of text.matchAll(PLACEHOLDER_TOKEN)) {
    const name = match[1] ?? "";
    if (!isDocumentReferenceName(name)) continue;
    pushText(text.slice(cursor, match.index));
    content.push({
      type: "variable",
      attrs: dateStyle === undefined ? { name } : { name, dateStyle },
    });
    cursor = match.index + match[0].length;
  }
  pushText(text.slice(cursor));
  return content;
}

export function contentToLine(nodes: readonly JSONContent[] | undefined): string {
  return (nodes ?? [])
    .map((node) => {
      if (node.type === "variable") return `{{${String(node.attrs?.["name"])}}}`;
      return node.type === "text" ? (node.text ?? "") : "";
    })
    .join("");
}

export function singleLine(text: string): string {
  return collapseLineBreaks(text, " ");
}

// Index-based instead of /<[^>]*>/g: an unclosed "<" would rescan the rest of the input each time.
export function replaceTagsWithSpace(html: string): string {
  let out = "";
  let position = 0;
  for (;;) {
    const open = html.indexOf("<", position);
    const close = open === -1 ? -1 : html.indexOf(">", open + 1);
    if (close === -1) return out + html.slice(position);
    out += `${html.slice(position, open)} `;
    position = close + 1;
  }
}
