import { useContext, useEffect } from "react";
import { useTranslation } from "../i18n.tsx";
import type { HeaderButtonSpec, HeaderMenuEntrySpec } from "./header-bridge.ts";
import { ScreenHeaderContext } from "./screen-header.ts";

export type ScreenBarMenuEntry = Pick<
  HeaderMenuEntrySpec,
  "key" | "label" | "symbol" | "destructive" | "disabled" | "onPress"
>;

export type ScreenBarOptions = {
  /** Title of the page in the navigation bar. */
  readonly title?: string;
  /** "large" is the system's large title (iOS), "inline" keeps the title small in the bar. Default: the navigator's. */
  readonly titleMode?: "large" | "inline";
  /** Buttons at the right of the bar. A `checkmark` with `emphasis: "prominent"` is the confirm button; `disabled` locks it. */
  readonly buttons?: readonly HeaderButtonSpec[];
  /** Entries of the "..." menu, drawn as the last button of the bar. */
  readonly menu?: readonly ScreenBarMenuEntry[];
};

/**
 * Sets title, buttons and the "..." menu of the navigation bar for a custom screen of an app. The bar is set on
 * mount, follows every render (the handlers of the newest render run) and is cleared on unmount.
 * A screen outside a navigator (a sheet, a test) has no bar; the hook then does nothing.
 */
export function useScreenBar({ title, titleMode, buttons, menu }: ScreenBarOptions): void {
  const header = useContext(ScreenHeaderContext);
  const t = useTranslation();
  const setExtraButtons = header?.setExtraButtons;
  const setTitle = header?.setTitle;
  const enableLargeTitle = header?.enableLargeTitle;
  const menuLabel = t("kumiko.list.row-actions.more");
  useEffect(() => {
    if (titleMode === "large") enableLargeTitle?.();
    if (title !== undefined) setTitle?.(title, titleMode === "inline" ? "small" : undefined);
  }, [title, titleMode, setTitle, enableLargeTitle]);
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
}
