import { createContext, type RefObject, useContext, useEffect, useRef } from "react";
import {
  type HostInstance,
  Keyboard,
  Platform,
  type ScrollViewInstance,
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

/** How far the page starts below the window's top: a phone sheet ends at the window's bottom, an iPad sheet floats in the middle. Measuring inside a sheet does not count this. */
function pageTopOf(page: HostInstance, windowHeight: number): number {
  const below = Math.max(0, windowHeight - page.getBoundingClientRect().bottom);
  return Platform.OS === "ios" && Platform.isPad ? below / 2 : below;
}

/** iOS lifts only the line with the cursor above the keyboard, and only while the keyboard rises, so the second line of a text area was typed out of sight. This keeps the whole area above it. */
export function useKeyboardReveal(
  field: RefObject<HostInstance | null>,
  enabled: boolean,
): { readonly onFocus: () => void; readonly onContentSizeChange: () => void } | undefined {
  const fieldScroll = useContext(FieldScrollContext);
  const { height: windowHeight } = useWindowDimensions();
  const focused = useRef(false);
  const active = enabled && Platform.OS === "ios" && fieldScroll !== undefined;
  const reveal = (): void => {
    const keyboard = Keyboard.metrics();
    const page = fieldScroll?.page.current;
    const scroll = fieldScroll?.scroll.current;
    const frame = scroll?.getNativeScrollRef();
    const content = scroll?.getInnerViewRef();
    if (!focused.current || !keyboard || !field.current || !page || !scroll || !frame || !content) {
      return;
    }
    const bottom = field.current.getBoundingClientRect().bottom + pageTopOf(page, windowHeight);
    const hidden = bottom + GAP_ABOVE_KEYBOARD - keyboard.screenY;
    if (hidden <= 0) return;
    const scrolled = frame.getBoundingClientRect().top - content.getBoundingClientRect().top;
    scroll.scrollTo({ y: scrolled + hidden, animated: true });
  };
  const latest = useRef(reveal);
  latest.current = reveal;
  useEffect(() => {
    if (!active) return;
    const shown = Keyboard.addListener("keyboardDidShow", () => latest.current());
    const hidden = Keyboard.addListener("keyboardDidHide", () => {
      focused.current = false;
    });
    return () => {
      shown.remove();
      hidden.remove();
    };
  }, [active]);
  if (!active) return undefined;
  return {
    onFocus: () => {
      focused.current = true;
      reveal();
    },
    onContentSizeChange: reveal,
  };
}
