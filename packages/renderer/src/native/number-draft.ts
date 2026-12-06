const DRAFT_PATTERN = /^(-?)(\d*)(?:([.,])(\d*))?$/;

export type NumberDraftRules = {
  readonly integer: boolean;
  /** The app locale's thousands separator; a draft that could be read as grouped is rejected. */
  readonly groupSeparator: string;
};

// "1.234" could mean 1234 or 1.234 where "." groups: asking again beats a silent factor of 1000.
function looksGrouped(
  whole: string,
  separator: string,
  fraction: string,
  groupSeparator: string,
): boolean {
  return separator === groupSeparator && fraction.length === 3 && /^[1-9]\d{0,2}$/.test(whole);
}

function isRepresentable(magnitude: number, integer: boolean): boolean {
  return integer ? Number.isSafeInteger(magnitude) : Number.isFinite(magnitude);
}

/** Either `,` or `.` is the decimal separator, whatever the app locale: the device keyboard follows the device region. */
export function parseNumberDraft(raw: string, rules: NumberDraftRules): number | undefined {
  const match = DRAFT_PATTERN.exec(raw.trim());
  if (match === null) return undefined;
  const [, sign = "", whole = "", separator = "", fraction = ""] = match;
  if (whole === "" && fraction === "") return undefined;
  if (looksGrouped(whole, separator, fraction, rules.groupSeparator)) return undefined;
  const magnitude = Number(`${whole === "" ? "0" : whole}${fraction === "" ? "" : `.${fraction}`}`);
  if (!isRepresentable(magnitude, rules.integer)) return undefined;
  return sign === "-" && magnitude !== 0 ? -magnitude : magnitude;
}

export function isBlankDraft(raw: string): boolean {
  return raw.trim() === "";
}

export function draftMatchesValue(
  raw: string,
  value: number | "",
  rules: NumberDraftRules,
): boolean {
  const parsed = parseNumberDraft(raw, rules);
  return parsed === undefined ? value === "" : parsed === value;
}
