// Linear single-pass form: the lookbehind makes the engine start only at the first whitespace of a
// run, so a long run of spaces without a line break is not retried from every position.
const LINE_BREAK_WITH_SURROUNDING_SPACE = /(?<!\s)[^\S\r\n]*[\r\n]\s*/g;

// Every line break, with the whitespace around it, becomes one separator, so the result is a single line.
export function collapseLineBreaks(text: string, separator: string): string {
  return text.replace(LINE_BREAK_WITH_SURROUNDING_SPACE, () => separator);
}
