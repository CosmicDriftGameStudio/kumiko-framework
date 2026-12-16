import { useMemo } from "react";
import {
  type PageVisibilityState,
  usePageVisibility,
} from "../context/page-visibility-context.tsx";
import type { Store } from "../headless/index.ts";
import {
  LIVE_RESYNC_EVENT_TYPE,
  type LiveEvent,
  type LiveEventSubscriber,
  useLiveEvents,
} from "../sse/live-events.tsx";

// Events of a hidden page are held back per subscription and arrive as one resync once it is visible again.
export function pauseWhileHidden(
  subscribe: LiveEventSubscriber,
  pageVisibility: Store<PageVisibilityState>,
): LiveEventSubscriber {
  return (entityName, listener) => {
    let missed: LiveEvent | undefined;
    const unsubscribeEvents = subscribe(entityName, (event) => {
      if (pageVisibility.getSnapshot() === "hidden") missed = event;
      else listener(event);
    });
    const unsubscribeVisibility = pageVisibility.subscribe(() => {
      // skip: still hidden, or nothing changed meanwhile
      if (pageVisibility.getSnapshot() === "hidden" || missed === undefined) return;
      const { createdAt } = missed.data;
      missed = undefined;
      listener({
        type: entityName,
        data: { aggregateType: entityName, eventType: LIVE_RESYNC_EVENT_TYPE, createdAt },
      });
    });
    return () => {
      unsubscribeEvents();
      unsubscribeVisibility();
    };
  };
}

/** Live events for consumers that only refetch what the page shows: nobody needs that while the page is hidden. */
export function useRefetchEvents(): LiveEventSubscriber {
  const subscribe = useLiveEvents();
  const pageVisibility = usePageVisibility();
  return useMemo(() => pauseWhileHidden(subscribe, pageVisibility), [subscribe, pageVisibility]);
}
