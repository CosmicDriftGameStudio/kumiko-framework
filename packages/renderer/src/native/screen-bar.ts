import { useContext, useEffect, useLayoutEffect, useRef } from "react";
import { useTranslation } from "../i18n.tsx";
import {
  type HeaderButtonSpec,
  type HeaderMenuEntrySpec,
  type HeaderSearchSpec,
  searchHintOf,
} from "./header-bridge.ts";
import { ScreenHeaderContext } from "./screen-header.ts";

export type ScreenBarMenuEntry = Pick<
  HeaderMenuEntrySpec,
  "key" | "label" | "symbol" | "destructive" | "disabled" | "onPress"
>;

/** The floating search of the page, the same one a list shows. The system field keeps the text itself; `onChangeText` reports every change. */
export type ScreenBarSearch = Pick<HeaderSearchSpec, "onChangeText" | "placement"> & {
  readonly placeholder: string;
};

export type ScreenBarOptions = {
  /** Title of the page in the navigation bar. */
  readonly title?: string;
  /** "large" is the system's large title (iOS), "inline" keeps the title small in the bar. Default: the navigator's. */
  readonly titleMode?: "large" | "inline";
  /** Buttons at the right of the bar. A `checkmark` with `emphasis: "prominent"` is the confirm button; `disabled` locks it. */
  readonly buttons?: readonly HeaderButtonSpec[];
  /** Entries of the "..." menu, drawn as the last button of the bar. */
  readonly menu?: readonly ScreenBarMenuEntry[];
  /** Search field of the bar (iOS: floating capsule at the bottom, Android: search in the bar); removed when the screen unmounts or the option goes away. Keep room for the capsule with `useSearchCapsuleInset`. Only for a page without a framework list as its body: that list puts its own search and buttons in the bar, and the two would overwrite each other. */
  readonly search?: ScreenBarSearch;
};

/**
 * Sets title, buttons and the "..." menu of the navigation bar for a custom screen of an app. The bar is set on
 * mount, follows every render (the handlers of the newest render run) and is cleared on unmount.
 * A screen outside a navigator (a sheet, a test) has no bar; the hook then does nothing.
 */
export function useScreenBar({ title, titleMode, buttons, menu, search }: ScreenBarOptions): void {
  const header = useContext(ScreenHeaderContext);
  const t = useTranslation();
  const setExtraButtons = header?.setExtraButtons;
  const setTitle = header?.setTitle;
  const enableLargeTitle = header?.enableLargeTitle;
  const setSpec = header?.setSpec;
  const knownTitle = header?.title;
  const onChangeTextRef = useRef(search?.onChangeText);
  onChangeTextRef.current = search?.onChangeText;
  const searchPlaceholder = search === undefined ? undefined : searchHintOf(search.placeholder);
  const searchPlacement = search?.placement;
  const menuLabel = t("kumiko.list.row-actions.more");
  // Before the first paint: a list laid out under the small bar would stay scrolled when the title grows afterwards.
  useLayoutEffect(() => {
    if (titleMode === "large") enableLargeTitle?.();
    // Only "inline" needs the known title again: the look travels with a title.
    const shown = title ?? (titleMode === "inline" ? knownTitle : undefined);
    if (shown !== undefined) setTitle?.(shown, titleMode === "inline" ? "small" : undefined);
  }, [title, titleMode, knownTitle, setTitle, enableLargeTitle]);
  useEffect(() => {
    if (setExtraButtons === undefined) return;
    const menuButton: HeaderButtonSpec[] =
      menu === undefined || menu.length === 0
        ? []
        : [
            {
              key: "screen-bar-menu",
              label: menuLabel,
              symbol: "ellipsis.circle",
              iconKey: "more-horizontal",
              menu,
              onPress: () => {},
            },
          ];
    setExtraButtons([
      ...(buttons ?? []).map((button) =>
        button.symbol === "checkmark" && button.iconKey === undefined
          ? { ...button, iconKey: "check" }
          : button,
      ),
      ...menuButton,
    ]);
  }, [setExtraButtons, buttons, menu, menuLabel]);
  useEffect(() => () => setExtraButtons?.([]), [setExtraButtons]);
  useEffect(() => {
    if (setSpec === undefined || searchPlaceholder === undefined) return;
    setSpec({
      search: {
        placeholder: searchPlaceholder,
        onChangeText: (text) => onChangeTextRef.current?.(text),
        ...(searchPlacement !== undefined && { placement: searchPlacement }),
      },
    });
    return () => setSpec({});
  }, [setSpec, searchPlaceholder, searchPlacement]);
}
