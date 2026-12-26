const EMAIL = /^[^\s@]+@[^\s@]+$/;

export function isEmailText(text: string): boolean {
  return EMAIL.test(text);
}

/** An address that needs a second line breaks behind its "@", not inside a word. */
export function breakableTitle(title: string): string {
  return isEmailText(title) ? title.replace("@", "@\u200b") : title;
}

/**
 * Lines a name may take without breaking inside a word: a single word gets one and is cut instead.
 * ponytail: a long word among short ones can still break; measuring text would be needed for that.
 */
export function titleLines(title: string): 1 | 2 {
  // A single hyphenated word breaks behind the hyphen only where both halves fit, which a bar cannot promise.
  if (isEmailText(title)) return 2;
  return /\s/.test(title.trim()) || title.split("-").length > 2 ? 2 : 1;
}
