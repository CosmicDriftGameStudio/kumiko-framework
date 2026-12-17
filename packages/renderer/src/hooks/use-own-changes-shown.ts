import { useEffect, useRef } from "react";
import { useOwnWrites } from "../context/dispatcher-context.tsx";
import { NOTHING_WAITING, type WaitingChanges } from "./row-comparison.ts";
import { useStoreSelector } from "./use-store.ts";

function isOwnChange(waiting: WaitingChanges, recent: ReadonlySet<string>): boolean {
  // skip: no notice, or nothing written lately
  if (waiting.count === 0 || recent.size === 0) return false;
  const ids = [...waiting.addedIds, ...waiting.removedIds];
  // A new group or a mere move is only counted, not named: right after an own write it is taken as that.
  return ids.length < waiting.count || ids.some((id) => recent.has(id));
}

/**
 * The notice keeps rows from jumping under someone else's change. What this session wrote itself is
 * expected in the list at once: it is shown without a click, and the notice never appears.
 */
export function useOwnChangesShown(waiting: WaitingChanges, show: () => unknown): WaitingChanges {
  const isOwn = useStoreSelector(useOwnWrites().recent, (recent) => isOwnChange(waiting, recent));
  const showRef = useRef(show);
  showRef.current = show;
  useEffect(() => {
    // A second own change while the first one is still loading arrives as a new `waiting`.
    if (isOwn && waiting.count > 0) void showRef.current();
  }, [isOwn, waiting]);
  return isOwn ? NOTHING_WAITING : waiting;
}
