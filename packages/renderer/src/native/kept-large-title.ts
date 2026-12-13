import { createContext, type RefObject, useCallback, useContext, useEffect, useRef } from "react";
import { type NativeScrollEvent, type NativeSyntheticEvent, Platform } from "react-native";

type ScrollableList = {
  readonly getScrollResponder: () =>
    | { readonly scrollTo: (options: { readonly y: number; readonly animated: boolean }) => void }
    | null
    | undefined;
};

type PageTransitions = {
  readonly addListener: (
    event: "transitionStart" | "transitionEnd",
    listener: (event: { readonly data: { readonly closing: boolean } }) => void,
  ) => () => void;
};

/** Set by a stack entry: tells its page when another page starts or stops covering it. Absent outside a navigation. */
export const PageTransitionsContext = createContext<PageTransitions | undefined>(undefined);

type ScrollEvent = NativeSyntheticEvent<NativeScrollEvent>;

/** iOS scrolls a list past its large title when the page above closes; this puts it back where it was left. */
export function useKeptLargeTitle(
  listRef: RefObject<ScrollableList | null>,
): (event: ScrollEvent) => void {
  const transitions = useContext(PageTransitionsContext);
  const offset = useRef(0);
  const leftAt = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (Platform.OS !== "ios" || transitions === undefined) return;
    const putBack = (): void => {
      // Only above the first row does the title show; further down the system keeps the position itself.
      if (leftAt.current === undefined || leftAt.current >= 0) return;
      listRef.current?.getScrollResponder()?.scrollTo({ y: leftAt.current, animated: false });
    };
    const stopStart = transitions.addListener("transitionStart", ({ data }) => {
      if (data.closing) leftAt.current = offset.current;
      else putBack();
    });
    const stopEnd = transitions.addListener("transitionEnd", ({ data }) => {
      if (data.closing) return;
      putBack();
      leftAt.current = undefined;
    });
    return () => {
      stopStart();
      stopEnd();
    };
  }, [transitions, listRef]);
  return useCallback((event) => {
    if (leftAt.current === undefined) offset.current = event.nativeEvent.contentOffset.y;
  }, []);
}
