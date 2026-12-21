// Mail clients often show only the display name: an embedded address ("<", ">", "@") would
// pass for a foreign sender on the sending domain's own SPF/DKIM-signed mail. Control characters
// would let a caller inject headers, format characters hide or reorder what is shown; U+200D stays
// because composed emoji need it. U+FF20 and U+FE6B are look-alikes of "@". The name is not
// NFKC-normalized here, that would rewrite legitimate names ("\u2122" would become "TM").
const UNSAFE_DISPLAY_NAME_CHARACTER = /(?!\u200D)[\p{Cc}\p{Cf}\p{Zl}\p{Zp}<>@\uFF20\uFE6B]/gu;

export function sanitizeMailDisplayName(name: string | undefined): string | undefined {
  const cleaned = name?.replace(UNSAFE_DISPLAY_NAME_CHARACTER, " ").trim();
  return cleaned === undefined || cleaned === "" ? undefined : cleaned;
}
