// Character and line bounds that roughly fill FOLDED_LINES lines; the clamp itself is the platform's.
const LONG_TEXT_CHARS = 180;
export const FOLDED_LINES = 3;

// Blank lines would use up the clamp, leaving only an ellipsis as the last line.
export function foldedText(text: string): string {
  return text.replace(/\n(?:[ \t\r]*\n)+/g, "\n");
}

export function isLongText(text: string): boolean {
  const folded = foldedText(text);
  return folded.length > LONG_TEXT_CHARS || folded.split("\n").length > FOLDED_LINES;
}
