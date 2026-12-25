// Character and line bounds that roughly fill FOLDED_LINES lines; the clamp itself is the platform's.
const LONG_TEXT_CHARS = 180;
export const FOLDED_LINES = 3;

export function isLongText(text: string): boolean {
  return text.length > LONG_TEXT_CHARS || text.split("\n").length > FOLDED_LINES;
}
