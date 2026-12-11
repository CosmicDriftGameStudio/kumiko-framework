import { cardColumnRoles } from "@cosmicdrift/kumiko-framework/ui-types";
import type { ListColumnViewModel, ListRowViewModel } from "../headless/index.ts";
import type { DataTableSort } from "../primitives.tsx";
import { cellText, type Translate } from "./data-table-text.ts";

export const NON_LETTER_SECTION = "#";

/** A heading over one or two rows is noise; the letters start to help once the list is long enough to scan. */
export const MIN_ROWS_FOR_LETTER_SECTIONS = 10;

export type LetterSection = {
  readonly letter: string;
  // Mutable because SectionList's section type is.
  data: ListRowViewModel[];
};

function titleColumnOf(columns: readonly ListColumnViewModel[]): ListColumnViewModel | undefined {
  return cardColumnRoles(columns).title ?? columns[0];
}

/** Letter sections only make sense while the rows run A to Z by the column the rows are titled by. */
export function isSortedAscendingByTitle(
  columns: readonly ListColumnViewModel[],
  sort: DataTableSort | null | undefined,
): boolean {
  if (sort === null || sort === undefined || sort.dir !== "asc") return false;
  return titleColumnOf(columns)?.field === sort.field;
}

/** First letter of a title with accents folded to the base letter; anything that does not start with a letter is "#". */
export function letterOf(title: string, locale: string | undefined): string {
  const first = Array.from(title.trim())[0];
  if (first === undefined) return NON_LETTER_SECTION;
  const folded = first.normalize("NFD").replace(/\p{M}/gu, "");
  const upper = Array.from(folded.toLocaleUpperCase(locale))[0] ?? "";
  return /^\p{L}$/u.test(upper) ? upper : NON_LETTER_SECTION;
}

/**
 * Regrouped from the flat rows on every call, so rows loaded later land in their existing section instead
 * of opening a duplicate; "#" is moved to the end because it sorts first in an ascending list.
 */
export function letterSectionsOf(
  rows: readonly ListRowViewModel[],
  columns: readonly ListColumnViewModel[],
  locale: string | undefined,
  t: Translate,
): LetterSection[] {
  const titleColumn = titleColumnOf(columns);
  const byLetter = new Map<string, LetterSection>();
  for (const row of rows) {
    const title = titleColumn === undefined ? "" : cellText(row, titleColumn, locale, t);
    const letter = letterOf(title, locale);
    const section = byLetter.get(letter) ?? { letter, data: [] };
    section.data.push(row);
    byLetter.set(letter, section);
  }
  const sections = [...byLetter.values()];
  const nonLetter = sections.filter((section) => section.letter === NON_LETTER_SECTION);
  return [...sections.filter((section) => section.letter !== NON_LETTER_SECTION), ...nonLetter];
}
