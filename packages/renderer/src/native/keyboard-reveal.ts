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

/** How far the page starts below the window's top: a phone sheet ends at the window's bottom, an iPad sheet floats in the middle. Measuring inside a sheet does not count this. */
function pageTopOf(page: HostInstance, windowHeight: number): number {
  const below = Math.max(0, windowHeight - page.getBoundingClientRect().bottom);
  return Platform.OS === "ios" && Platform.isPad ? below / 2 : below;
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
    const hidden =
      box.bottom + pageTopOf(page, windowHeight) + GAP_ABOVE_KEYBOARD - keyboard.screenY;
    const frameTop = frame.getBoundingClientRect().top;
    const fits = box.top - hidden >= frameTop + HEADER_OVER_CONTENT;
    const step = fits ? hidden : Math.min(hidden, grownBy);
    if (step <= 0) return;
    const scrolled = frameTop - content.getBoundingClientRect().top;
    scroll.scrollTo({ y: scrolled + step, animated: true });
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
