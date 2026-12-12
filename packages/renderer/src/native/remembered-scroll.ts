import { type RefObject, useCallback, useRef } from "react";
import type { NativeScrollEvent, NativeSyntheticEvent, ScrollViewInstance } from "react-native";
import { useRouteMemory } from "../context/route-memory-context.tsx";

const SCROLL_SLOT = "scroll-y";
const SCROLL_EVENT_INTERVAL_MS = 32;

type RememberedScrollProps = {
  readonly ref: RefObject<ScrollViewInstance | null>;
  readonly onScroll?: (event: NativeSyntheticEvent<NativeScrollEvent>) => void;
  readonly onContentSizeChange?: () => void;
  readonly scrollEventThrottle?: number;
};

/** Props for a page's ScrollView: its offset is kept per route and put back once the content is laid out. */
export function useRememberedScroll(
  scrollRef?: RefObject<ScrollViewInstance | null>,
): RememberedScrollProps {
  const memory = useRouteMemory();
  const ownRef = useRef<ScrollViewInstance | null>(null);
  const ref = scrollRef ?? ownRef;
  const restored = useRef(false);
  const onScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      memory?.write(SCROLL_SLOT, event.nativeEvent.contentOffset.y);
    },
    [memory],
  );
  const onContentSizeChange = useCallback(() => {
    // skip: only the first layout restores, later growth must not pull the page back
    if (restored.current) return;
    restored.current = true;
    const offset = memory?.read(SCROLL_SLOT);
    if (typeof offset === "number" && offset > 0)
      ref.current?.scrollTo({ y: offset, animated: false });
  }, [memory, ref]);
  return memory === undefined
    ? { ref }
    : { ref, onScroll, onContentSizeChange, scrollEventThrottle: SCROLL_EVENT_INTERVAL_MS };
}
