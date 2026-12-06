const DRAFT_PATTERN = /^(-?)(\d*)(?:[.,](\d*))?$/;

/** Either `,` or `.` is the decimal separator, whatever the app locale: the device keyboard follows the device region. */
export function parseNumberDraft(raw: string, integer: boolean): number | undefined {
  const match = DRAFT_PATTERN.exec(raw.trim());
  if (match === null) return undefined;
  const [, sign = "", whole = "", fraction = ""] = match;
  if (whole === "" && fraction === "") return undefined;
  const magnitude = Number(`${whole === "" ? "0" : whole}${fraction === "" ? "" : `.${fraction}`}`);
  if (integer && !Number.isInteger(magnitude)) return undefined;
  return sign === "-" && magnitude !== 0 ? -magnitude : magnitude;
}

export function isBlankDraft(raw: string): boolean {
  return raw.trim() === "";
}

export function draftMatchesValue(raw: string, value: number | "", integer: boolean): boolean {
  const parsed = parseNumberDraft(raw, integer);
  return parsed === undefined ? value === "" : parsed === value;
}
