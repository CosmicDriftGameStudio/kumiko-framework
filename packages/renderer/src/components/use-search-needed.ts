import { useRef } from "react";

/** Rows that stand on a phone screen at once; a shorter list is read faster than searched. */
const SEARCHLESS_ROW_LIMIT = 5;

/** Sticky once true, so the field never vanishes (and loses focus) while someone types or clears. */
export function useSearchNeeded(input: {
  readonly query: string;
  readonly narrowed: boolean;
  readonly rowCount: number;
  readonly total: number | undefined;
  readonly hasMore: boolean;
}): boolean {
  const needed = useRef(false);
  if (
    input.query !== "" ||
    input.narrowed ||
    input.hasMore ||
    Math.max(input.rowCount, input.total ?? 0) > SEARCHLESS_ROW_LIMIT
  ) {
    needed.current = true;
  }
  return needed.current;
}
