import {
  PRESENCE_CHANGED_EVENT,
  PRESENCE_LIST_MAX_IDS,
  PRESENCE_LIST_REFETCH_INTERVAL_MS,
  PRESENCE_QUERIES,
  type PresenceEntry,
  type PresenceListResult,
} from "@cosmicdrift/kumiko-types/presence-types";
import { useEffect, useState } from "react";
import { usePageVisibility } from "../context/page-visibility-context.tsx";
import { useLiveEvents } from "../sse/live-events.tsx";
import { createLiveRefetchScheduler } from "./live-refetch-scheduler.ts";
import { isPermanentPresenceFailure, isPresenceSignalFor } from "./presence-signal.ts";
import { useQuery } from "./use-query.ts";

export type UsePresenceListOptions = {
  readonly entity: string;
  readonly ids: readonly string[];
  readonly enabled?: boolean;
};

export type UsePresenceListResult = {
  readonly byId: Readonly<Record<string, readonly PresenceEntry[]>>;
};

const NO_ENTRIES: UsePresenceListResult["byId"] = {};

/** Who else is on each of the given rows, for badges in a list. Polls every 25 s and refetches on
 *  the live signal of that entity; goes quiet after a permanent failure such as an unmounted feature. */
export function usePresenceList({
  entity,
  ids,
  enabled = true,
}: UsePresenceListOptions): UsePresenceListResult {
  const subscribe = useLiveEvents();
  const pageVisibility = usePageVisibility();
  const [gaveUpOn, setGaveUpOn] = useState<string | null>(null);
  const gaveUp = gaveUpOn === entity;
  const active = enabled && !gaveUp;
  const pageIds = ids.slice(0, PRESENCE_LIST_MAX_IDS);
  const query = useQuery<PresenceListResult>(
    PRESENCE_QUERIES.list,
    { entity, ids: pageIds },
    {
      enabled: active && pageIds.length > 0,
      ...(active && { refetchIntervalMs: PRESENCE_LIST_REFETCH_INTERVAL_MS }),
    },
  );
  const { refetch, error } = query;

  useEffect(() => {
    if (error !== null && isPermanentPresenceFailure(error)) setGaveUpOn(entity);
  }, [error, entity]);

  useEffect(() => {
    // skip: nothing to listen for while the list is off or has given up
    if (!active) return;
    // Not useRefetchEvents: its return-from-hidden resync carries no `entity`, so it would never
    // match here; the poll tick on return already catches up. Only a burst is coalesced.
    const scheduler = createLiveRefetchScheduler(refetch);
    const unsubscribe = subscribe(PRESENCE_CHANGED_EVENT, (event) => {
      if (isPresenceSignalFor(event.data, entity) && pageVisibility.getSnapshot() !== "hidden") {
        scheduler.trigger();
      }
    });
    return () => {
      unsubscribe();
      scheduler.dispose();
    };
  }, [subscribe, pageVisibility, active, entity, refetch]);

  return { byId: gaveUp ? NO_ENTRIES : (query.data?.byId ?? NO_ENTRIES) };
}
