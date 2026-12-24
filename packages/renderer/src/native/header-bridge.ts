import type {
  NativeStackHeaderItem,
  NativeStackNavigationOptions,
} from "@react-navigation/native-stack";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Animated, Platform } from "react-native";
import { androidBarOptionsOf } from "./android-header.tsx";
import {
  type CollapsingControl,
  type HeaderButtonSpec,
  type HeaderMenuEntrySpec,
  type HeaderSpec,
  LARGE_TITLE_HEIGHT,
  SELECTION_DELETE_KEY,
  SELECTION_END_KEY,
} from "./header-spec.ts";
import { type MainActionLabelContext, mainActionLabelOf } from "./main-action-label.ts";
import type { NativeTheme } from "./palette.ts";
import { headingFontOf, type ScreenHeaderControl, withHeadingFont } from "./screen-header.ts";
import type { SheetHeaderStore } from "./sheet-header-context.ts";
import { surfaceContainerOf } from "./surface-container.ts";
import { isSystemLook } from "./system-look.ts";
import { useNativeTheme } from "./theme.tsx";

export type {
  CollapsingControl,
  HeaderButtonSpec,
  HeaderMenuEntrySpec,
  HeaderSearchSpec,
  HeaderSelectionSpec,
  HeaderSpec,
} from "./header-spec.ts";
export { SELECTION_DELETE_KEY, SELECTION_END_KEY, searchHintOf } from "./header-spec.ts";

/** What changes how the header looks; handlers are not part of it, so a new closure per render leaves the header alone. `destructiveColor` is the theme tint of destructive buttons: a light/dark switch must reset the header. */
export function headerSignature(
  spec: HeaderSpec,
  destructiveColor?: string,
  accentColor?: string,
): string {
  return JSON.stringify([
    destructiveColor,
    accentColor,
    [...(spec.leading === undefined ? [] : [spec.leading]), ...(spec.buttons ?? [])].map(
      ({
        key,
        label,
        symbol,
        iconKey,
        active,
        opensPopover,
        emphasis,
        destructive,
        disabled,
        menu,
      }) => [
        key,
        label,
        symbol,
        iconKey,
        active,
        opensPopover,
        emphasis,
        destructive,
        disabled,
        menu?.map((entry) => [
          entry.key,
          entry.label,
          entry.symbol,
          entry.section,
          entry.subtitle,
          entry.checked,
          entry.destructive,
          entry.disabled,
        ]),
      ],
    ),
    spec.search === undefined ? null : [spec.search.placeholder, spec.search.placement],
    spec.selection === undefined
      ? null
      : [
          spec.selection.title,
          spec.selection.deleteAction?.label,
          spec.selection.overflow.map((entry) => [entry.key, entry.label]),
        ],
    spec.collapse === undefined
      ? null
      : [spec.collapse.title, spec.collapse.barFill, spec.collapse.collapsed],
  ]);
}

/** The shell's react-native-screens patch looks for this identifier; without the patch the sheet stays centred. */
const POPOVER_ITEM_IDENTIFIER = "kumiko-popover";

function itemOf(
  button: HeaderButtonSpec,
  pressLatest: (key: string) => void,
  destructiveColor: string | undefined,
  accentColor: string | undefined,
): NativeStackHeaderItem {
  const shared = {
    label: button.label,
    accessibilityLabel: button.label,
    ...(button.disabled === true && { disabled: true }),
    ...(button.emphasis !== undefined && { variant: button.emphasis }),
    ...(button.destructive === true &&
      destructiveColor !== undefined && { tintColor: destructiveColor }),
    // The system look of a prominent button is a blue pill; the app's accent replaces it. A disabled one keeps the system look.
    ...(button.emphasis === "prominent" &&
      button.destructive !== true &&
      button.disabled !== true &&
      accentColor !== undefined && { tintColor: accentColor }),
    ...(button.symbol !== undefined && {
      icon: { type: "sfSymbol" as const, name: button.symbol },
    }),
  };
  if (button.menu === undefined) {
    return {
      type: "button",
      ...shared,
      ...(button.opensPopover === true && { identifier: POPOVER_ITEM_IDENTIFIER }),
      onPress: () => pressLatest(button.key),
    };
  }
  return {
    type: "menu",
    ...shared,
    menu: {
      title: button.label,
      items: menuItemsOf(button.menu, pressLatest),
    },
  };
}

type MenuItem = Extract<NativeStackHeaderItem, { type: "menu" }>["menu"]["items"][number];

/** Entries without a section stay plain actions; each run of one section becomes an inline submenu titled by it. */
function menuItemsOf(
  entries: readonly HeaderMenuEntrySpec[],
  pressLatest: (key: string) => void,
): MenuItem[] {
  const items: MenuItem[] = [];
  for (const entry of entries) {
    const action = {
      type: "action" as const,
      label: entry.label,
      ...(entry.subtitle !== undefined && { description: entry.subtitle }),
      ...(entry.checked !== undefined && {
        state: entry.checked ? ("on" as const) : ("off" as const),
      }),
      ...(entry.destructive === true && { destructive: true }),
      ...(entry.disabled === true && { disabled: true }),
      ...(entry.symbol !== undefined && {
        icon: { type: "sfSymbol" as const, name: entry.symbol },
      }),
      onPress: () => pressLatest(entry.key),
    };
    const last = items.at(-1);
    if (entry.section === undefined) {
      items.push(action);
    } else if (last?.type === "submenu" && last.label === entry.section) {
      last.items.push(action);
    } else {
      items.push({ type: "submenu", label: entry.section, inline: true, items: [action] });
    }
  }
  return items;
}

/** The navigation options of a spec; `pressLatest` and `searchLatest` reach the handlers of the newest render. */
export function headerOptionsOf(
  spec: HeaderSpec,
  latest: {
    readonly pressLatest: (key: string) => void;
    readonly searchLatest: (text: string) => void;
    /** Leaves the page like Back does; Android's cross calls it. */
    readonly closeLatest?: () => void;
    /** Theme color (light/dark) of a destructive button's tint; without it the button keeps the default tint. */
    readonly destructiveColor?: string;
    /** Theme accent (light/dark) of a prominent button's tint. */
    readonly accentColor?: string;
    /** Android only: without them the system draws its own grey, which fades on a dark bar. */
    readonly searchColors?: { readonly text: string; readonly hint: string };
    /** Android only: the bar's own back arrow stays hidden. */
    readonly hideBack?: boolean;
  },
): NativeStackNavigationOptions {
  const buttons = spec.buttons ?? [];
  const { leading } = spec;
  const shared: NativeStackNavigationOptions = {
    // Named only when set: the key would take a sheet its cancel button.
    ...(leading !== undefined && {
      unstable_headerLeftItems: () => [
        itemOf(leading, latest.pressLatest, latest.destructiveColor, latest.accentColor),
      ],
    }),
    unstable_headerRightItems: () =>
      buttons.map((button) =>
        itemOf(button, latest.pressLatest, latest.destructiveColor, latest.accentColor),
      ),
    // The field sits at the bottom on iOS 26 and in the bar below the title before.
    headerSearchBarOptions:
      spec.search === undefined
        ? undefined
        : {
            placement: spec.search.placement ?? "automatic",
            placeholder: spec.search.placeholder,
            onChangeText: (event) => latest.searchLatest(event.nativeEvent.text),
            ...(Platform.OS === "android" &&
              latest.searchColors !== undefined && {
                headerIconColor: latest.searchColors.text,
                textColor: latest.searchColors.text,
                hintTextColor: latest.searchColors.hint,
              }),
          },
  };
  const { closeLatest } = latest;
  if (Platform.OS !== "android" || closeLatest === undefined) return shared;
  return {
    ...shared,
    ...androidBarOptionsOf(spec, {
      pressLatest: latest.pressLatest,
      closeLatest,
      ...(latest.hideBack !== undefined && { hideBack: latest.hideBack }),
    }),
  };
}

type OptionsTarget = {
  readonly setOptions: (options: NativeStackNavigationOptions) => void;
  readonly goBack?: () => void;
};

/** The tint of prominent bar buttons: the brand look and the iOS system look carry it, other looks leave the platform's own. */
export function barAccentOf(theme: NativeTheme): string | undefined {
  return theme.brandLook === true || isSystemLook(theme) ? theme.primary : undefined;
}

/** Control of one stack entry's header: options are set when the look changes, handlers stay current in a ref. */
export function useHeaderBridge(
  navigation: OptionsTarget,
  extras: (title: string) => NativeStackNavigationOptions,
  title = "",
  hideBack = false,
): ScreenHeaderControl & { readonly collapsing: CollapsingControl } {
  const theme = useNativeTheme();
  const themeRef = useRef(theme);
  themeRef.current = theme;
  // Part of `show`'s identity: a light/dark switch re-runs it (effect below) and the new tint reaches the bar.
  const destructiveColor = theme.destructive;
  const accentColor = barAccentOf(theme);
  const { foreground: searchText, mutedForeground: searchHint } = theme;
  const titleRef = useRef(title);
  titleRef.current = title;
  const [scrollY] = useState(() => new Animated.Value(0));
  const collapseState = useRef({ active: false, collapsed: false });
  const latestSpec = useRef<HeaderSpec>({});
  const extraButtons = useRef<readonly HeaderButtonSpec[]>([]);
  const shownSpec = useRef<HeaderSpec>({});
  // Only Android sets the arrow through the bridge; elsewhere the page options carry it.
  const hideBackOnBridge = Platform.OS === "android" && hideBack;
  const hadLeading = useRef(false);
  const shownSignature = useRef<string>(`${hideBackOnBridge}|${headerSignature({})}`);
  const pressLatest = useCallback((key: string): void => {
    const { leading, buttons, selection } = shownSpec.current;
    const selectionPressables =
      selection === undefined
        ? []
        : [
            { key: SELECTION_END_KEY, onPress: selection.onEnd },
            ...(selection.deleteAction === undefined
              ? []
              : [{ key: SELECTION_DELETE_KEY, onPress: selection.deleteAction.onPress }]),
            ...selection.overflow,
          ];
    const pressables = [
      ...(leading === undefined ? [] : [leading]),
      ...(buttons ?? []).flatMap((button) => [button, ...(button.menu ?? [])]),
      ...selectionPressables,
    ];
    pressables.find((candidate) => candidate.key === key)?.onPress();
  }, []);
  const searchLatest = useCallback((text: string): void => {
    latestSpec.current.search?.onChangeText(text);
  }, []);
  const show = useCallback((): void => {
    const { active, collapsed } = collapseState.current;
    const spec: HeaderSpec = {
      ...latestSpec.current,
      buttons: [...(latestSpec.current.buttons ?? []), ...extraButtons.current],
      ...(active && {
        collapse: {
          title: titleRef.current,
          scrollY,
          collapsed,
          barFill: collapsed ? surfaceContainerOf(themeRef.current) : themeRef.current.background,
        },
      }),
    };
    shownSpec.current = spec;
    const dropsLeading = hadLeading.current && spec.leading === undefined;
    hadLeading.current = spec.leading !== undefined;
    const signature = `${hideBackOnBridge}|${headerSignature(spec, destructiveColor, accentColor)}${spec.search === undefined ? "" : `${searchText}|${searchHint}`}`;
    if (signature === shownSignature.current) return;
    shownSignature.current = signature;
    navigation.setOptions({
      ...headerOptionsOf(spec, {
        pressLatest,
        searchLatest,
        closeLatest: () => navigation.goBack?.(),
        destructiveColor,
        accentColor,
        searchColors: { text: searchText, hint: searchHint },
        hideBack: hideBackOnBridge,
      }),
      // Left items replace the back button unless it is asked for.
      ...(Platform.OS === "ios" &&
        spec.leading !== undefined &&
        !hideBack && { headerBackVisible: true }),
      ...(dropsLeading && { unstable_headerLeftItems: undefined }),
    });
  }, [
    navigation,
    pressLatest,
    searchLatest,
    scrollY,
    destructiveColor,
    accentColor,
    searchText,
    searchHint,
    hideBack,
    hideBackOnBridge,
  ]);
  useEffect(() => {
    show();
  }, [show]);
  useEffect(() => {
    const listener = scrollY.addListener(({ value }) => {
      const collapsed = value >= LARGE_TITLE_HEIGHT;
      if (collapsed === collapseState.current.collapsed) return;
      collapseState.current.collapsed = collapsed;
      if (collapseState.current.active) show();
    });
    return () => scrollY.removeListener(listener);
  }, [scrollY, show]);
  const setSpec = useCallback(
    (spec: HeaderSpec): void => {
      latestSpec.current = spec;
      show();
    },
    [show],
  );
  const setExtraButtons = useCallback(
    (buttons: readonly HeaderButtonSpec[]): void => {
      extraButtons.current = buttons;
      show();
    },
    [show],
  );
  const largeTitleOn = useRef(false);
  const collapsing = useMemo(
    (): CollapsingControl => ({
      scrollY,
      title,
      setActive: (active) => {
        collapseState.current = { active, collapsed: false };
        if (!active) scrollY.setValue(0);
        show();
      },
    }),
    [scrollY, title, show],
  );
  return useMemo(
    () => ({
      title,
      setSpec,
      setExtraButtons,
      enableLargeTitle: () => {
        largeTitleOn.current = true;
        navigation.setOptions(
          withHeadingFont(extras(titleRef.current), headingFontOf(themeRef.current)),
        );
        if (!collapseState.current.active) return;
        shownSignature.current = "";
        show();
      },
      // The size of a large title depends on its length, so a title that arrives later sets it again.
      setTitle: (next: string, look?: "small") =>
        navigation.setOptions({
          title: next,
          ...(largeTitleOn.current &&
            withHeadingFont(extras(next), headingFontOf(themeRef.current))),
          // Without a large title the bar falls back to the card colour unless it names the page's; the iOS system look keeps it transparent.
          ...(look === "small" && {
            headerLargeTitleEnabled: false,
            headerStyle: {
              backgroundColor:
                Platform.OS === "ios" && isSystemLook(themeRef.current)
                  ? "transparent"
                  : themeRef.current.background,
            },
          }),
        }),
      collapsing,
    }),
    [title, setSpec, setExtraButtons, navigation, extras, collapsing, show],
  );
}

const MAX_BAR_LABEL_LENGTH = 14;

/** The sheet's store: the form's main action becomes the one prominent button on the right. */
export function sheetStoreOf(
  control: Pick<ScreenHeaderControl, "setSpec">,
  labelContext: MainActionLabelContext,
): SheetHeaderStore {
  return {
    set: (action) =>
      control.setSpec({
        buttons:
          action === null
            ? []
            : [
                {
                  key: "main",
                  label: mainActionLabelOf(action, labelContext),
                  ...(!(
                    action.ownLabel === true &&
                    mainActionLabelOf(action, labelContext).length <= MAX_BAR_LABEL_LENGTH
                  ) && { symbol: "checkmark" as const }),
                  emphasis: "prominent",
                  ...(action.destructive === true && { destructive: true }),
                  disabled: action.disabled || action.loading,
                  onPress: action.onPress,
                },
              ],
      }),
  };
}
