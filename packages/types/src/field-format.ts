// Platform-neutral value checks behind `TextFieldDef.format` and `ConfigKeyDefinition.format`.
// Browser, Expo and server share these, so a field fails on the client exactly when it fails on write.

export const CHECKED_TEXT_FORMATS = ["email", "url", "website", "iban", "bic", "vatId"] as const;
export type CheckedTextFormat = (typeof CHECKED_TEXT_FORMATS)[number];

/** "password" is a pure render hint (masked input) — no storage semantics.
 *  "month" stores `YYYY-MM`: month picker in the form, format enforced on write.
 *  "iban" is checked on write (shape plus mod-97); surrounding whitespace is trimmed on write.
 *  "website" (http(s):// or www.), "bic" and "vatId" (country code plus 2 to 12 characters,
 *  German: DE plus 9 digits) are checked on write and in config forms; spaces are allowed
 *  and surrounding whitespace is trimmed on write. */
export type TextFieldFormat =
  | "email"
  | "url"
  | "website"
  | "phone"
  | "password"
  | "month"
  | "iban"
  | "bic"
  | "vatId";

const IBAN_SHAPE = /^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/;
const MOD_97_RESIDUE = 1;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
// Operator input reaches these patterns, so anything longer than a valid address is rejected before matching.
const MAX_CHECKED_LENGTH = 254;
const MAX_URL_LENGTH = 2048;
const URL_PATTERN = /^https?:\/\/\S+$/i;
const WEBSITE_PATTERN =
  /^(?:https?:\/\/)?(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}(?::\d{1,5})?(?:[/?#]\S*)?$/i;
const VAT_ID_PATTERN = /^[A-Z]{2}[A-Z0-9]{2,12}$/;
const GERMAN_VAT_ID_PATTERN = /^DE\d{9}$/;
const BIC_PATTERN = /^[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?$/;

function withoutSpaces(value: string): string {
  return value.replace(/\s+/g, "");
}

export function normalizeIban(value: string): string {
  return withoutSpaces(value).toUpperCase();
}

// Digit-wise reduction keeps every intermediate below 2^31, so no BigInt is needed for up to 34 characters.
export function isValidIban(value: string): boolean {
  const iban = normalizeIban(value);
  if (!IBAN_SHAPE.test(iban)) return false;
  const rearranged = iban.slice(4) + iban.slice(0, 4);
  let remainder = 0;
  for (const char of rearranged) {
    const digits = char >= "A" ? String(char.charCodeAt(0) - 55) : char;
    for (const digit of digits) remainder = (remainder * 10 + Number(digit)) % 97;
  }
  return remainder === MOD_97_RESIDUE;
}

function violatesVatId(value: string): string | undefined {
  const compact = withoutSpaces(value).toUpperCase();
  if (!VAT_ID_PATTERN.test(compact)) return "vatId";
  if (compact.startsWith("DE") && !GERMAN_VAT_ID_PATTERN.test(compact)) return "vatIdDe";
  return undefined;
}

function violatesShape(format: CheckedTextFormat, trimmed: string): string | undefined {
  switch (format) {
    case "email":
      return EMAIL_PATTERN.test(trimmed) ? undefined : format;
    case "url":
      return URL_PATTERN.test(trimmed) ? undefined : format;
    case "website":
      return WEBSITE_PATTERN.test(trimmed) ? undefined : format;
    case "iban":
      return isValidIban(trimmed) ? undefined : format;
    case "bic":
      return BIC_PATTERN.test(withoutSpaces(trimmed).toUpperCase()) ? undefined : format;
    case "vatId":
      return violatesVatId(trimmed);
  }
}

function exceedsMaxLength(format: CheckedTextFormat, trimmed: string): boolean {
  return trimmed.length > (format === "url" ? MAX_URL_LENGTH : MAX_CHECKED_LENGTH);
}

// Returns the name of the violated variant (the format itself, or a more specific one such as
// "vatIdDe"), which is the last segment of its error text key; undefined when the value is
// acceptable. Only "" counts as empty (whether a value is required is a separate rule); a
// whitespace-only value is a set value that looks blank, so it violates every format.
export function fieldFormatViolation(format: CheckedTextFormat, value: string): string | undefined {
  if (value === "") return undefined;
  const trimmed = value.trim();
  if (trimmed === "" || exceedsMaxLength(format, trimmed)) return format;
  return violatesShape(format, trimmed);
}

export function isCheckedTextFormat(format: string | undefined): format is CheckedTextFormat {
  return CHECKED_TEXT_FORMATS.some((candidate) => candidate === format);
}
