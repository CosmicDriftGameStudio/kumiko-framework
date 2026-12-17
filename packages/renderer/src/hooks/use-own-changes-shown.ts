import { useEffect, useRef } from "react";
import { useDispatcher } from "../context/dispatcher-context.tsx";
import { createStore } from "../headless/index.ts";
import { NOTHING_WAITING, type WaitingChanges } from "./row-comparison.ts";
import { useStoreSelector } from "./use-store.ts";

const NOTHING_WRITTEN = createStore<ReadonlySet<string>>(new Set());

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
  const isOwn = useStoreSelector(useDispatcher().ownWrites ?? NOTHING_WRITTEN, (recent) =>
    isOwnChange(waiting, recent),
  );
  const showRef = useRef(show);
  showRef.current = show;
  useEffect(() => {
    // A second own change while the first one is still loading arrives as a new `waiting`.
    if (isOwn && waiting.count > 0) void showRef.current();
  }, [isOwn, waiting]);
  return isOwn ? NOTHING_WAITING : waiting;
}
