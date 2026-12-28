import { createContext, type RefObject, useContext, useEffect, useRef } from "react";
import {
  type HostInstance,
  Keyboard,
  Platform,
  type ScrollViewInstance,
  type TextInputInstance,
  useWindowDimensions,
} from "react-native";

type FieldScroll = {
  readonly scroll: RefObject<ScrollViewInstance | null>;
  /** The view that fills the page or sheet down to its bottom. */
  readonly page: RefObject<HostInstance | null>;
};

/** What moves a form's fields: the sheet's ScrollView where the form is in one, else the form's own. */
export const FieldScrollContext = createContext<FieldScroll | undefined>(undefined);

const GAP_ABOVE_KEYBOARD = 12;
/** The see-through navigation bar lies over the top of the ScrollView; about its height with the status bar. */
const HEADER_OVER_CONTENT = 116;

/** How far a page starts below the window's top, from its bottom edge: a phone sheet ends at the window's bottom, an iPad sheet floats in the middle. The keyboard is measured from the window, a sheet's content is not. */
export function pageTopOf(bottomEdge: number, windowHeight: number): number {
  const missing = Math.max(0, windowHeight - bottomEdge);
  return Platform.OS === "ios" && Platform.isPad ? missing / 2 : missing;
}

/** iOS lifts only the line with the cursor above the keyboard, and only while the keyboard rises, so the second line of a text area was typed out of sight. This keeps the whole area above it; one too tall for that moves up by each new line instead, which holds the cursor where it is. */
export function useKeyboardReveal(
  field: RefObject<TextInputInstance | null>,
  enabled: boolean,
): { readonly onFocus: () => void; readonly onContentSizeChange: () => void } | undefined {
  const fieldScroll = useContext(FieldScrollContext);
  const { height: windowHeight } = useWindowDimensions();
  const heightBefore = useRef(0);
  const active = enabled && Platform.OS === "ios" && fieldScroll !== undefined;
  const reveal = (): void => {
    const keyboard = Keyboard.metrics();
    const page = fieldScroll?.page.current;
    const scroll = fieldScroll?.scroll.current;
    const frame = scroll?.getNativeScrollRef();
    const content = scroll?.getInnerViewRef();
    if (!field.current?.isFocused() || !keyboard || !page || !scroll || !frame || !content) return;
    const box = field.current.getBoundingClientRect();
    const grownBy = Math.max(0, box.height - heightBefore.current);
    heightBefore.current = box.height;
    const pageTop = pageTopOf(page.getBoundingClientRect().bottom, windowHeight);
    const frameBox = frame.getBoundingClientRect();
    // Content docked under the form is lifted above the keyboard, so the visible area ends at the frame.
    const visibleBottom = Math.min(keyboard.screenY, frameBox.bottom + pageTop);
    const hidden = box.bottom + pageTop + GAP_ABOVE_KEYBOARD - visibleBottom;
    const frameTop = frameBox.top;
    const fits = box.top - hidden >= frameTop + HEADER_OVER_CONTENT;
    const step = fits ? hidden : Math.min(hidden, grownBy);
    if (step <= 0) return;
    const scrolled = frameTop - content.getBoundingClientRect().top;
    // A step by one line builds on where the last one ended; an animation still running would swallow it.
    scroll.scrollTo({ y: scrolled + step, animated: fits });
  };
  const latest = useRef(reveal);
  latest.current = reveal;
  useEffect(() => {
    if (!active) return;
    const shown = Keyboard.addListener("keyboardDidShow", () => latest.current());
    return () => shown.remove();
  }, [active]);
  if (!active) return undefined;
  return {
    onFocus: () => {
      heightBefore.current = field.current?.getBoundingClientRect().height ?? 0;
      reveal();
    },
    onContentSizeChange: reveal,
  };
}
