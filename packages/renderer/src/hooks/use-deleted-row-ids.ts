import { useEffect, useState } from "react";
import { toKebab } from "../app/qn.ts";
import { useLiveEvents } from "../sse/live-events.tsx";
import { subscribeToEntities } from "./live-query-entities.ts";

const NONE: ReadonlySet<string> = new Set();

/** Records of `entityName` deleted while the list is open: a dropped row among them is gone, the others only left the list. */
export function useDeletedRowIds(entityName: string, enabled: boolean): ReadonlySet<string> {
  const subscribe = useLiveEvents();
  const [deletedIds, setDeletedIds] = useState(NONE);
  useEffect(() => {
    // skip: the list holds nothing back, so no dropped row is ever shown
    if (!enabled) return;
    return subscribeToEntities(
      subscribe,
      [...new Set([entityName, toKebab(entityName)])],
      (event) => {
        const { id, ids, eventType } = event.data;
        const changed = id !== undefined ? [id] : (ids ?? []);
        const deleted = eventType.endsWith(".deleted");
        setDeletedIds((prev) => {
          // skip: nothing to add or to take back
          if (changed.every((changedId) => prev.has(changedId) === deleted)) return prev;
          const next = new Set(prev);
          for (const changedId of changed) {
            if (deleted) next.add(changedId);
            else next.delete(changedId);
          }
          return next;
        });
      },
    );
  }, [subscribe, entityName, enabled]);
  return deletedIds;
}
