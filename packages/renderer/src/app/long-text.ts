// Character and line bounds that roughly fill FOLDED_LINES lines; the clamp itself is the platform's.
const LONG_TEXT_CHARS = 360;
export const FOLDED_LINES = 6;

export function isLongText(text: string): boolean {
  return text.length > LONG_TEXT_CHARS || text.split("\n").length > FOLDED_LINES;
}
