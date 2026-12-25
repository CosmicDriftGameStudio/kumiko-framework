export type PdfStructureScan = {
  /** Largest `/Count` of a dictionary typed `/Pages`. */
  readonly declaredPages: number;
  /** Dictionaries typed `/Page`. */
  readonly pageObjects: number;
  readonly hasObjectStream: boolean;
  /** Dictionaries nested deeper than the tracked depth were dropped, so the counts may be too low. */
  readonly truncated: boolean;
  /** Token reads performed; the scan never revisits a character, so this is bounded by the text length. */
  readonly steps: number;
};

// Beyond this depth the oldest open dictionary is dropped (and the scan marked truncated).
const MAX_DICT_DEPTH = 64;
// Longer names cannot be one of the names we look for.
const MAX_TOKEN_LENGTH = 32;
const MAX_PAGE_COUNT_DIGITS = 9;

const CHAR_NUL = 0;
const CHAR_TAB = 9;
const CHAR_LF = 10;
const CHAR_FF = 12;
const CHAR_CR = 13;
const CHAR_SPACE = 32;
const CHAR_PERCENT = 37;
const CHAR_PLUS = 43;
const CHAR_SLASH = 47;
const CHAR_HASH = 35;
const CHAR_LESS = 60;
const CHAR_GREATER = 62;

function isWhitespace(code: number): boolean {
  return (
    code === CHAR_SPACE ||
    code === CHAR_LF ||
    code === CHAR_CR ||
    code === CHAR_TAB ||
    code === CHAR_FF ||
    code === CHAR_NUL
  );
}

// ( ) < > [ ] { } / %
function isDelimiter(code: number): boolean {
  return (
    code === 40 ||
    code === 41 ||
    code === CHAR_LESS ||
    code === CHAR_GREATER ||
    code === 91 ||
    code === 93 ||
    code === 123 ||
    code === 125 ||
    code === CHAR_SLASH ||
    code === CHAR_PERCENT
  );
}

function isDigit(code: number): boolean {
  return code >= 48 && code <= 57;
}

function hexValue(code: number): number {
  if (code >= 48 && code <= 57) return code - 48;
  if (code >= 65 && code <= 70) return code - 55;
  if (code >= 97 && code <= 102) return code - 87;
  return -1;
}

function tokenEnd(text: string, start: number, stopAtBackslash: boolean): number {
  let end = start;
  while (end < text.length) {
    const code = text.charCodeAt(end);
    if (isWhitespace(code) || isDelimiter(code)) break;
    if (stopAtBackslash && code === 92) break;
    end++;
  }
  return end;
}

// #xx escapes only exist inside names; a decoded delimiter stays part of the name.
function decodeName(text: string, start: number, end: number): string | undefined {
  if (end - start > MAX_TOKEN_LENGTH) return undefined;
  let name = "";
  for (let i = start; i < end; i++) {
    if (text.charCodeAt(i) === CHAR_HASH && i + 2 < end) {
      const high = hexValue(text.charCodeAt(i + 1));
      const low = hexValue(text.charCodeAt(i + 2));
      if (high >= 0 && low >= 0) {
        name += String.fromCharCode(high * 16 + low);
        i += 2;
        continue;
      }
    }
    name += text[i];
  }
  return name;
}

function parseCount(text: string, start: number, end: number): number | undefined {
  // A sign is valid PDF, and tolerant readers take the integer part of a real number.
  const digitsStart = text.charCodeAt(start) === CHAR_PLUS ? start + 1 : start;
  let digitsEnd = digitsStart;
  while (digitsEnd < end && isDigit(text.charCodeAt(digitsEnd))) digitsEnd++;
  if (digitsEnd === digitsStart) return undefined;
  // A longer number is beyond any page limit; the caller caps the total anyway.
  if (digitsEnd - digitsStart > MAX_PAGE_COUNT_DIGITS) return Number.MAX_SAFE_INTEGER;
  return Number(text.slice(digitsStart, digitsEnd));
}

type DictFrame = { isPages: boolean; count: number };

type PendingKey = "type" | "count" | undefined;

// A comment or a literal string is scanned like normal content but on a throwaway frame: a parser
// reading objects by xref offset may see structure there, so nothing may become invisible, yet
// brackets and keys in it must not leak into the frames around it.
type ScratchContext = {
  readonly kind: "comment" | "string";
  savedFrameCount: number;
  floor: number;
  readonly savedPending: PendingKey;
  parenDepth: number;
};

const CHAR_OPEN_PAREN = 40;
const CHAR_CLOSE_PAREN = 41;
const CHAR_BACKSLASH = 92;

/**
 * Two left-to-right passes over the raw PDF text; names are decoded as units, so no pattern can
 * backtrack over the file. One pass keeps strings and comments apart, the other ignores them: text
 * that only looks like a string (an unbalanced paren in a stream) would otherwise split a real
 * dictionary. Conservative by design: the larger result counts. Where strings or comments contain
 * dictionary brackets neither pass attributes keys reliably, so there the largest `/Count` of the
 * whole file counts as well.
 */
export function scanPdfStructure(text: string): PdfStructureScan {
  const withContext = new StructurePass(text, "strings-and-comments").run();
  const withoutContext = new StructurePass(text, "none").run();
  const attributionUnreliable = withContext.bracketsOutsideStructure;
  return {
    declaredPages: Math.max(
      withContext.declaredPages,
      withoutContext.declaredPages,
      attributionUnreliable ? withContext.largestCount : 0,
      attributionUnreliable ? withoutContext.largestCount : 0,
    ),
    pageObjects: Math.max(withContext.pageObjects, withoutContext.pageObjects),
    hasObjectStream: withContext.hasObjectStream || withoutContext.hasObjectStream,
    truncated: withContext.truncated || withoutContext.truncated,
    steps: withContext.steps + withoutContext.steps,
  };
}

type ScanPass = PdfStructureScan & {
  /** Largest `/Count` of any dictionary. */
  readonly largestCount: number;
  /** Dictionary brackets inside a string or comment, or a string that never closes. */
  readonly bracketsOutsideStructure: boolean;
};

type PassContext = "strings-and-comments" | "none";

const emptyFrame = (): DictFrame => ({ isPages: false, count: 0 });

class StructurePass {
  private readonly frames: DictFrame[] = [emptyFrame()];
  private scratch: ScratchContext | undefined;
  private pending: PendingKey;
  private declaredPages = 0;
  private pageObjects = 0;
  private largestCount = 0;
  private bracketsOutsideStructure = false;
  private hasObjectStream = false;
  private truncated = false;
  private steps = 0;
  private pos = 0;

  constructor(
    private readonly text: string,
    private readonly context: PassContext,
  ) {}

  run(): ScanPass {
    while (this.pos < this.text.length) {
      const code = this.text.charCodeAt(this.pos);
      if (isWhitespace(code)) {
        this.readWhitespace(code);
        continue;
      }
      this.steps++;
      const consumed =
        this.scratch?.kind === "string" ? this.readStringMark(code) : this.openScratchAt(code);
      if (!consumed) this.readStructure(code);
    }
    if (this.scratch?.kind === "string") this.bracketsOutsideStructure = true;
    return {
      declaredPages: this.declaredPages,
      pageObjects: this.pageObjects,
      hasObjectStream: this.hasObjectStream,
      truncated: this.truncated,
      steps: this.steps,
      largestCount: this.largestCount,
      bracketsOutsideStructure: this.bracketsOutsideStructure,
    };
  }

  private currentFrame(): DictFrame {
    const top = this.frames.at(-1);
    if (top !== undefined) return top;
    const root = emptyFrame();
    this.frames.push(root);
    return root;
  }

  private recordPagesNode(frame: DictFrame): void {
    if (frame.isPages) this.declaredPages = Math.max(this.declaredPages, frame.count);
  }

  private pushFrame(): void {
    const trackedFrames = this.frames.length - (this.scratch === undefined ? 0 : 1);
    if (trackedFrames >= MAX_DICT_DEPTH) {
      this.frames.shift();
      this.truncated = true;
      if (this.scratch !== undefined) {
        this.scratch.savedFrameCount = Math.max(0, this.scratch.savedFrameCount - 1);
        this.scratch.floor = Math.max(1, this.scratch.floor - 1);
      }
    }
    this.frames.push(emptyFrame());
  }

  private beginScratch(kind: ScratchContext["kind"]): void {
    const savedFrameCount = this.frames.length;
    this.frames.push(emptyFrame());
    this.scratch = {
      kind,
      savedFrameCount,
      floor: this.frames.length,
      savedPending: this.pending,
      parenDepth: kind === "string" ? 1 : 0,
    };
    this.pending = undefined;
  }

  private endScratch(): void {
    if (this.scratch === undefined) return;
    this.frames.length = this.scratch.savedFrameCount;
    if (this.frames.length === 0) this.frames.push(emptyFrame());
    this.pending = this.scratch.savedPending;
    this.scratch = undefined;
  }

  private readWhitespace(code: number): void {
    const endsLine = code === CHAR_LF || code === CHAR_CR;
    if (endsLine && this.scratch?.kind === "comment") this.endScratch();
    this.pos++;
  }

  private openScratchAt(code: number): boolean {
    if (this.scratch !== undefined || this.context === "none") return false;
    if (code !== CHAR_PERCENT && code !== CHAR_OPEN_PAREN) return false;
    this.pos++;
    this.beginScratch(code === CHAR_PERCENT ? "comment" : "string");
    return true;
  }

  private readStringMark(code: number): boolean {
    if (code === CHAR_BACKSLASH) {
      // Only an escaped paren or backslash is swallowed: if this is not really a string, the
      // character after the backslash may start a name or a dictionary.
      const next = this.text.charCodeAt(this.pos + 1);
      const escaped =
        next === CHAR_OPEN_PAREN || next === CHAR_CLOSE_PAREN || next === CHAR_BACKSLASH;
      this.pos += escaped ? 2 : 1;
      this.pending = undefined;
      return true;
    }
    if (code !== CHAR_OPEN_PAREN && code !== CHAR_CLOSE_PAREN) return false;
    this.pos++;
    if (this.changeParenDepth(code === CHAR_OPEN_PAREN ? 1 : -1) === 0) this.endScratch();
    else this.pending = undefined;
    return true;
  }

  private changeParenDepth(delta: 1 | -1): number {
    if (this.scratch === undefined) return 0;
    this.scratch.parenDepth += delta;
    return this.scratch.parenDepth;
  }

  private readStructure(code: number): void {
    const doubled = this.text.charCodeAt(this.pos + 1) === code;
    if (code === CHAR_SLASH) this.readName();
    else if (code === CHAR_LESS && doubled) this.readBrackets("open");
    else if (code === CHAR_GREATER && doubled) this.readBrackets("close");
    else if (isDelimiter(code)) {
      this.pos++;
      this.pending = undefined;
    } else this.readToken();
  }

  private readName(): void {
    const end = tokenEnd(this.text, this.pos + 1, this.scratch?.kind === "string");
    const name = decodeName(this.text, this.pos + 1, end);
    this.pos = end;
    if (name === "ObjStm") this.hasObjectStream = true;
    if (this.pending === "type") {
      const frame = this.currentFrame();
      if (name === "Page") this.pageObjects++;
      // Sticky: whether this name was a key or a value is not tracked, so a later match must
      // not undo an earlier one.
      if (name === "Pages") frame.isPages = true;
      this.recordPagesNode(frame);
    }
    this.pending = name === "Type" ? "type" : name === "Count" ? "count" : undefined;
  }

  private readBrackets(side: "open" | "close"): void {
    this.pos += 2;
    this.pending = undefined;
    if (this.scratch !== undefined) this.bracketsOutsideStructure = true;
    if (side === "open") this.pushFrame();
    else if (this.frames.length > (this.scratch?.floor ?? 1)) this.frames.pop();
  }

  private readToken(): void {
    const end = tokenEnd(this.text, this.pos, this.scratch?.kind === "string");
    if (this.pending === "count") {
      const count = parseCount(this.text, this.pos, end);
      if (count !== undefined) {
        const frame = this.currentFrame();
        frame.count = Math.max(frame.count, count);
        this.largestCount = Math.max(this.largestCount, count);
        this.recordPagesNode(frame);
      }
    }
    this.pending = undefined;
    this.pos = end;
  }
}
