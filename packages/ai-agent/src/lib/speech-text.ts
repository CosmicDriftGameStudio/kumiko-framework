// @runtime client
import { type MarkdownBlock, type MarkdownInline, parseMarkdown } from "./markdown.ts";

function isHighSurrogate(codeUnit: number): boolean {
  return codeUnit >= 0xd800 && codeUnit <= 0xdbff;
}

const SENTENCE_BOUNDARY = /(?<=[.!?…])\s+|\n+/;

function inlineText(inline: readonly MarkdownInline[]): string {
  return inline
    .map((node) => {
      switch (node.type) {
        case "link":
          return node.label;
        case "lineBreak":
          return "\n";
        default:
          return node.value;
      }
    })
    .join("");
}

function blockLines(block: MarkdownBlock): readonly string[] {
  switch (block.type) {
    case "paragraph":
    case "heading":
      return [inlineText(block.inline)];
    case "bulletList":
    case "numberedList":
      return block.items.map(inlineText);
    case "codeBlock":
      return [];
  }
}

/** Plain text of an assistant reply for read-aloud: formatting markers are dropped, code blocks are skipped. */
export function speechTextOf(markdown: string): string {
  return parseMarkdown(markdown)
    .flatMap(blockLines)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .join("\n");
}

/**
 * Splits text at sentence boundaries into chunks of at most `maxChars`,
 * packing consecutive sentences together. A single sentence longer than
 * `maxChars` is cut hard.
 */
export function splitSpeechChunks(text: string, maxChars: number): readonly string[] {
  const chunks: string[] = [];
  let current = "";
  const flush = () => {
    if (current.length > 0) chunks.push(current);
    current = "";
  };
  for (const raw of text.split(SENTENCE_BOUNDARY)) {
    const sentence = raw.trim();
    if (sentence.length === 0) continue;
    if (sentence.length > maxChars) {
      flush();
      let start = 0;
      while (start < sentence.length) {
        let end = Math.min(start + maxChars, sentence.length);
        // Do not split a surrogate pair: a lone surrogate breaks the TTS request.
        if (
          end < sentence.length &&
          maxChars > 1 &&
          isHighSurrogate(sentence.charCodeAt(end - 1))
        ) {
          end -= 1;
        }
        chunks.push(sentence.slice(start, end));
        start = end;
      }
      continue;
    }
    if (current.length > 0 && current.length + 1 + sentence.length > maxChars) flush();
    current = current.length > 0 ? `${current} ${sentence}` : sentence;
  }
  flush();
  return chunks;
}
