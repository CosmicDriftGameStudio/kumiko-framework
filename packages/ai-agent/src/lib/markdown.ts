// @runtime client
// Agent replies are LLM-generated and therefore untrusted — same spoofing
// class as `call.label` (see ../label.ts): bidi overrides, zero-width
// characters, and raw HTML/script tags must never reach the DOM as markup.
// This module only produces a plain-data node tree; web/markdown-text.tsx renders
// it into React elements directly (no dangerouslySetInnerHTML, no HTML
// string ever exists). Deliberately small subset: paragraphs, headings,
// bullet/numbered lists, bold, italic, inline code, code blocks, and links
// whose target passes the allowlist in parseLinkTarget — no images, no
// tables, no raw HTML passthrough.

import { stripControlCharsKeepingLayout } from "../label.ts";

export type MarkdownLinkTarget =
  | { readonly kind: "record"; readonly entity: string; readonly id: string }
  | { readonly kind: "relative"; readonly href: string }
  | { readonly kind: "external"; readonly href: string; readonly host: string };

export type MarkdownInline =
  | { readonly type: "text"; readonly value: string }
  | { readonly type: "bold"; readonly value: string }
  | { readonly type: "italic"; readonly value: string }
  | { readonly type: "code"; readonly value: string }
  | { readonly type: "link"; readonly label: string; readonly target: MarkdownLinkTarget }
  | { readonly type: "lineBreak" };

export type MarkdownBlock =
  | { readonly type: "paragraph"; readonly inline: readonly MarkdownInline[] }
  | { readonly type: "heading"; readonly inline: readonly MarkdownInline[] }
  | { readonly type: "bulletList"; readonly items: readonly (readonly MarkdownInline[])[] }
  | { readonly type: "numberedList"; readonly items: readonly (readonly MarkdownInline[])[] }
  | { readonly type: "codeBlock"; readonly value: string };

const RECORD_TARGET = /^record:([a-z][A-Za-z0-9-]*)\/([A-Za-z0-9_-]{1,128})$/;
const RELATIVE_TARGET = /^\/(?![/\\])[^\s\\\p{Cc}]*$/u;
// Lowercase scheme only and no userinfo: after the host only a port, a path
// start or the end may follow, so "https://trusted.com@evil.com" is rejected.
const EXTERNAL_TARGET = /^https:\/\/([A-Za-z0-9.-]+)(?::\d{1,5})?(?:[/?#][^\s\\\p{Cc}]*)?$/u;

/** Allowlist for link targets — regex only, no URL constructor (must run on native). */
export function parseLinkTarget(raw: string): MarkdownLinkTarget | undefined {
  const record = RECORD_TARGET.exec(raw);
  if (record?.[1] !== undefined && record[2] !== undefined) {
    return { kind: "record", entity: record[1], id: record[2] };
  }
  if (RELATIVE_TARGET.test(raw)) {
    return { kind: "relative", href: raw };
  }
  const external = EXTERNAL_TARGET.exec(raw);
  if (external?.[1] !== undefined) {
    return { kind: "external", href: raw, host: external[1] };
  }
  return undefined;
}

type RecordLinkTarget = Extract<MarkdownLinkTarget, { readonly kind: "record" }>;

export type RecordChip = {
  readonly key: string;
  readonly label: string;
  readonly target: RecordLinkTarget;
};

/**
 * A paragraph of nothing but record links is a row of references under the answer, shown as
 * chips. Returns undefined for any other paragraph. A record linked twice yields one chip, so the
 * record itself is a stable key.
 */
export function recordChipRow(
  inline: readonly MarkdownInline[],
): readonly RecordChip[] | undefined {
  const chips = new Map<string, RecordChip>();
  for (const node of inline) {
    if (node.type === "text" && node.value.trim() === "") continue;
    if (node.type !== "link" || node.target.kind !== "record") return undefined;
    const key = `${node.target.entity}/${node.target.id}`;
    if (!chips.has(key)) chips.set(key, { key, label: node.label, target: node.target });
  }
  return chips.size > 0 ? [...chips.values()] : undefined;
}

export type MarkdownParseOptions = {
  readonly allowLinks?: boolean;
  readonly allowHeadings?: boolean;
};

// A model-written line opening with a status glyph would read as the app's own
// result line ("✔ Done") next to the approval controls.
const LEADING_STATUS_GLYPHS = /^(?:[✔✓✅☑✗✘❌⚠]\uFE0F?\s*)+/u;

function withoutLeadingStatusGlyph(line: string): string {
  return line.replace(LEADING_STATUS_GLYPHS, "");
}

// Label and target are capped so a line of unclosed brackets is not rescanned to its end from every bracket.
const INLINE_PATTERN =
  /\[([^\]\n]{1,1000})\]\(([^)\s]{1,2048})\)|`([^`\n]+)`|\*\*([^*\n]+)\*\*|\*(\S(?:[^*\n]*\S)?)\*/g;

const LINK = /\[[^\]\n]{1,1000}\]\([^)\s]{1,2048}\)/g;
// Emphasis hugs its text (no space inside the markers), so `*a* [x](y) *b*` is not one span around the link.
const BOLD_SPAN = /\*\*(?=\S)([^*\n]*)(?<=\S)\*\*/g;
const ITALIC_SPAN = /\*(?=\S)([^*\n]*)(?<=\S)\*/g;
// Private-use code point standing in for a link while the emphasis around it is matched.
const LINK_MARK = "\uE001";
const MARKED_LINK = new RegExp(`${LINK_MARK}(\\d+)${LINK_MARK}`, "g");

// Inline spans do not nest, so a model's `**[Name](record:…)**` would show as literal markdown; the link wins over the emphasis.
function unwrapEmphasizedLinks(text: string): string {
  // Links are set aside first: matching link and emphasis in one pattern rescans a long line quadratically.
  const links: string[] = [];
  const unwrap = (span: string, inner: string) => (inner.includes(LINK_MARK) ? inner : span);
  return text
    .replaceAll(LINK_MARK, "")
    .replace(LINK, (link) => `${LINK_MARK}${links.push(link) - 1}${LINK_MARK}`)
    .replace(BOLD_SPAN, unwrap)
    .replace(ITALIC_SPAN, unwrap)
    .replace(MARKED_LINK, (_mark, index: string) => links[Number(index)] ?? "");
}

/** Inline formatting within one line/paragraph of already-block-parsed
 *  text — bold/italic/code are not further nested inside each other,
 *  matching the "small subset" scope. */
export function parseInlineMarkdown(
  rawText: string,
  options: MarkdownParseOptions = {},
): readonly MarkdownInline[] {
  const { allowLinks = true } = options;
  const nodes: MarkdownInline[] = [];
  // Idempotent: a direct caller on raw model text still gets the spoofing filter.
  const text = unwrapEmphasizedLinks(stripControlCharsKeepingLayout(rawText));
  const pattern = new RegExp(INLINE_PATTERN);
  let cursor = 0;
  let match: RegExpExecArray | null = pattern.exec(text);
  while (match !== null) {
    if (match.index > cursor) {
      nodes.push({ type: "text", value: text.slice(cursor, match.index) });
    }
    const [, linkLabel, linkTarget, code, bold, italic] = match;
    if (linkLabel !== undefined && linkTarget !== undefined) {
      const target = allowLinks ? parseLinkTarget(linkTarget) : undefined;
      nodes.push(
        target === undefined
          ? { type: "text", value: linkLabel }
          : { type: "link", label: linkLabel, target },
      );
    } else if (code !== undefined) {
      nodes.push({ type: "code", value: code });
    } else if (bold !== undefined) {
      nodes.push({ type: "bold", value: bold });
    } else if (italic !== undefined) {
      nodes.push({ type: "italic", value: italic });
    }
    cursor = pattern.lastIndex;
    match = pattern.exec(text);
  }
  if (cursor < text.length) {
    nodes.push({ type: "text", value: text.slice(cursor) });
  }
  return nodes;
}

// Leading whitespace is allowed: nested lists are flattened into one list.
const BULLET_ITEM = /^\s*[-*•]\s+(.*)$/;
const NUMBERED_ITEM = /^\s*\d+[.)]\s+(.*)$/;
const HEADING = /^#{1,6}\s+(.*)$/;
const CODE_FENCE = /^```/;

type LineKind = "blank" | "heading" | "bullet" | "numbered" | "fence" | "text";

function classify(line: string): LineKind {
  if (line.trim().length === 0) return "blank";
  if (CODE_FENCE.test(line)) return "fence";
  if (HEADING.test(line)) return "heading";
  if (BULLET_ITEM.test(line)) return "bullet";
  if (NUMBERED_ITEM.test(line)) return "numbered";
  return "text";
}

// An unclosed fence runs to the end of the input.
function readCodeBlock(
  lines: readonly string[],
  fenceIndex: number,
): { readonly value: string; readonly next: number } {
  const codeLines: string[] = [];
  let index = fenceIndex + 1;
  while (index < lines.length && !CODE_FENCE.test(lines[index] ?? "")) {
    codeLines.push(lines[index] ?? "");
    index += 1;
  }
  return { value: codeLines.join("\n"), next: index + 1 };
}

/** Parses a deliberately small markdown subset into a plain-data block
 *  tree — paragraphs, headings, bullet/numbered lists, code blocks, with
 *  bold/italic/inline-code/links inside paragraphs and list items. */
export function parseMarkdown(
  raw: string,
  options: MarkdownParseOptions = {},
): readonly MarkdownBlock[] {
  const { allowHeadings = true } = options;
  const inlineOf = (text: string) => parseInlineMarkdown(withoutLeadingStatusGlyph(text), options);
  const lines = stripControlCharsKeepingLayout(raw).split(/\r\n|\r|\n/);
  const blocks: MarkdownBlock[] = [];

  let paragraphLines: string[] = [];
  let bulletItems: string[] = [];
  let numberedItems: string[] = [];

  const flushParagraph = (): void => {
    if (paragraphLines.length > 0) {
      const inline: MarkdownInline[] = [];
      for (const [lineIndex, paragraphLine] of paragraphLines.entries()) {
        if (lineIndex > 0) inline.push({ type: "lineBreak" });
        inline.push(...inlineOf(paragraphLine));
      }
      blocks.push({ type: "paragraph", inline });
      paragraphLines = [];
    }
  };
  const flushBulletList = (): void => {
    if (bulletItems.length > 0) {
      blocks.push({
        type: "bulletList",
        items: bulletItems.map(inlineOf),
      });
      bulletItems = [];
    }
  };
  const flushNumberedList = (): void => {
    if (numberedItems.length > 0) {
      blocks.push({
        type: "numberedList",
        items: numberedItems.map(inlineOf),
      });
      numberedItems = [];
    }
  };
  const flushAll = (): void => {
    flushParagraph();
    flushBulletList();
    flushNumberedList();
  };

  const pushLine = (kind: LineKind, line: string): void => {
    switch (kind) {
      case "blank":
        flushAll();
        break;
      case "heading": {
        const headingText = (line.match(HEADING)?.[1] ?? "").trim();
        if (allowHeadings) {
          flushAll();
          blocks.push({ type: "heading", inline: inlineOf(headingText) });
        } else {
          flushBulletList();
          flushNumberedList();
          paragraphLines.push(headingText);
        }
        break;
      }
      case "bullet":
        flushParagraph();
        flushNumberedList();
        bulletItems.push((line.match(BULLET_ITEM)?.[1] ?? "").trim());
        break;
      case "numbered":
        flushParagraph();
        flushBulletList();
        numberedItems.push((line.match(NUMBERED_ITEM)?.[1] ?? "").trim());
        break;
      default:
        flushBulletList();
        flushNumberedList();
        paragraphLines.push(line.trim());
    }
  };

  let index = 0;
  while (index < lines.length) {
    const line = lines[index] ?? "";
    const kind = classify(line);
    if (kind === "fence") {
      flushAll();
      const code = readCodeBlock(lines, index);
      blocks.push({ type: "codeBlock", value: code.value });
      index = code.next;
      continue;
    }
    pushLine(kind, line);
    index += 1;
  }
  flushAll();

  return blocks;
}

export type AnswerLinkPolicy = {
  /** `entity/id` of every record written in this conversation. */
  readonly recordKeys: ReadonlySet<string>;
  /** https URLs the user typed themselves. */
  readonly userUrls: ReadonlySet<string>;
};

const USER_URL = /https:\/\/[^\s<>()[\]"']+/g;
// The lookbehind lets a match start only at the first mark of a run, so a run inside the URL is scanned once.
const TRAILING_URL_PUNCTUATION = /(?<![.,;:!?])[.,;:!?]+$/;

export function userWrittenUrls(userTexts: readonly string[]): ReadonlySet<string> {
  const urls = new Set<string>();
  for (const text of userTexts) {
    for (const found of text.match(USER_URL) ?? []) {
      urls.add(found.replace(TRAILING_URL_PUNCTUATION, ""));
    }
  }
  return urls;
}

function isAllowedAnswerLink(target: string, policy: AnswerLinkPolicy): boolean {
  const parsed = parseLinkTarget(target);
  switch (parsed?.kind) {
    case "relative":
      // Query and fragment let injected content pre-fill a screen's state behind a trusted-looking label.
      return !/[?#]/.test(parsed.href);
    case "record":
      return policy.recordKeys.has(`${parsed.entity}/${parsed.id}`);
    case "external":
      return policy.userUrls.has(parsed.href);
    case undefined:
      return false;
  }
}

const RAW_UUID = /[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/g;
// A private-use code point: it never appears in model prose, and a control character would trip the regex lint.
const REMOVED_ID_MARKER = "\uE000";
const ID_IN_PARENTHESES = new RegExp(
  `\\s*[(\\[]\\s*(?:id\\s*[:=]\\s*)?${RAW_UUID.source}\\s*[)\\]]`,
  "g",
);
const GAP_BEFORE_PUNCTUATION = new RegExp(
  `[ \\t]*${REMOVED_ID_MARKER}+[ \\t]*(?=[.,;:!?)]|$)`,
  "g",
);
const GAP_INLINE = new RegExp(`[ \\t]*${REMOVED_ID_MARKER}+[ \\t]*`, "g");

function markRawIds(text: string): string {
  return text.replace(ID_IN_PARENTHESES, REMOVED_ID_MARKER).replace(RAW_UUID, REMOVED_ID_MARKER);
}

// A removed id must leave neither a double space nor a space before the punctuation that followed it.
function closeRemovedIdGaps(text: string): string {
  return text.replace(GAP_BEFORE_PUNCTUATION, "").replace(GAP_INLINE, " ");
}

/** Drops raw ids from text shown to the user, with the same tidying as the model's answer text. */
export function stripRawIds(text: string): string {
  return closeRemovedIdGaps(markRawIds(text));
}

// A URL the user typed and the model repeats in prose must stay whole, so its ids are not stripped.
function markRawIdsKeepingUserUrls(text: string, policy: AnswerLinkPolicy): string {
  let out = "";
  let cursor = 0;
  for (const found of text.matchAll(new RegExp(USER_URL))) {
    const url = found[0].replace(TRAILING_URL_PUNCTUATION, "");
    if (!policy.userUrls.has(url)) continue;
    out += markRawIds(text.slice(cursor, found.index)) + url;
    cursor = found.index + url.length;
  }
  return out + markRawIds(text.slice(cursor));
}

function restrictLineOnce(rawLine: string, policy: AnswerLinkPolicy): string {
  const line = unwrapEmphasizedLinks(rawLine);
  const pattern = new RegExp(INLINE_PATTERN);
  let restricted = "";
  let cursor = 0;
  for (let match = pattern.exec(line); match !== null; match = pattern.exec(line)) {
    restricted += markRawIdsKeepingUserUrls(line.slice(cursor, match.index), policy);
    const [whole, label, target] = match;
    const keepsLink =
      label === undefined || target === undefined || isAllowedAnswerLink(target, policy);
    // Link targets stay untouched; a stripped link keeps only its label, which may itself hold an id.
    // Brackets are dropped from a stripped label so it cannot fuse with the text around it into a new link.
    if (label !== undefined && target !== undefined && keepsLink) restricted += whole;
    else if (label !== undefined) restricted += markRawIds(label.replace(/[[\]]/g, ""));
    else restricted += markRawIds(whole);
    cursor = pattern.lastIndex;
  }
  return closeRemovedIdGaps(restricted + markRawIdsKeepingUserUrls(line.slice(cursor), policy));
}

const MAX_RESTRICT_PASSES = 10;
export const NO_LINKS_ALLOWED: AnswerLinkPolicy = { recordKeys: new Set(), userUrls: new Set() };

function restrictLine(line: string, policy: AnswerLinkPolicy): string {
  let current = line;
  for (let pass = 0; pass < MAX_RESTRICT_PASSES; pass++) {
    const next = restrictLineOnce(current, policy);
    if (next === current) return current;
    current = next;
  }
  // Still changing after the cap: deeply nested input. Without brackets no link can form.
  const plain = current.replace(/[[\]]/g, "");
  return closeRemovedIdGaps(markRawIdsKeepingUserUrls(plain, policy));
}

/** The model must not introduce links of its own: a link in its answer survives only if
 *  the app wrote the record or the user typed the URL. Runs the parser's own inline pattern,
 *  so every link the renderer would show passes through here. Raw ids outside link targets
 *  are dropped from the text: the model must name a record, not print its id. */
export function restrictAnswerLinks(raw: string, policy: AnswerLinkPolicy): string {
  let inFence = false;
  return stripControlCharsKeepingLayout(raw)
    .split(/\r\n|\r|\n/)
    .map((line) => {
      if (CODE_FENCE.test(line)) {
        inFence = !inFence;
        return line;
      }
      return inFence ? line : restrictLine(line, policy);
    })
    .join("\n");
}
