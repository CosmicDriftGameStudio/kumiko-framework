import type {
  NativeStackHeaderItem,
  NativeStackNavigationOptions,
} from "@react-navigation/native-stack";
import { useCallback, useMemo, useRef } from "react";
import { Platform } from "react-native";
import type { SFSymbol } from "sf-symbols-typescript";
import { androidBarOptionsOf } from "./android-header.tsx";
import type { ScreenHeaderControl } from "./screen-header.ts";
import type { SheetHeaderStore } from "./sheet-header-context.ts";

/** One entry of a button's system menu. */
export type HeaderMenuEntrySpec = {
  readonly key: string;
  readonly label: string;
  readonly symbol?: SFSymbol;
  /** The neutral symbol key behind `symbol`, for menus the core draws through the system controls. */
  readonly iconKey?: string;
  /** Tells equal labels apart: shown beneath the label. */
  readonly subtitle?: string;
  /** Entries of one section stand together under this title, like an inline menu section. */
  readonly section?: string;
  readonly onPress: () => void;
};

/** One system button in the right of the navigation header. */
export type HeaderButtonSpec = {
  readonly key: string;
  readonly label: string;
  /** The button opens this menu instead of pressing; `onPress` is then unused. */
  readonly menu?: readonly HeaderMenuEntrySpec[];
  readonly symbol?: "plus" | "checkmark" | "info.circle";
  readonly emphasis?: "prominent";
  readonly disabled?: boolean;
  readonly onPress: () => void;
};

/** The system search field of the navigation header. */
export type HeaderSearchSpec = {
  readonly placeholder: string | undefined;
  readonly onChangeText: (text: string) => void;
  /** "stacked" keeps the field below the large title, as a sidebar draws it; default lets the system place it. */
  readonly placement?: "stacked";
};

export type HeaderSpec = {
  readonly buttons?: readonly HeaderButtonSpec[];
  readonly search?: HeaderSearchSpec;
};

/** What changes how the header looks; handlers are not part of it, so a new closure per render leaves the header alone. */
export function headerSignature(spec: HeaderSpec): string {
  return JSON.stringify([
    (spec.buttons ?? []).map(({ key, label, symbol, emphasis, disabled, menu }) => [
      key,
      label,
      symbol,
      emphasis,
      disabled,
      menu?.map((entry) => [entry.key, entry.label, entry.symbol, entry.section, entry.subtitle]),
    ]),
    spec.search === undefined ? null : [spec.search.placeholder, spec.search.placement],
  ]);
}

function itemOf(
  button: HeaderButtonSpec,
  pressLatest: (key: string) => void,
): NativeStackHeaderItem {
  const shared = {
    label: button.label,
    accessibilityLabel: button.label,
    ...(button.disabled === true && { disabled: true }),
    ...(button.emphasis !== undefined && { variant: button.emphasis }),
    ...(button.symbol !== undefined && {
      icon: { type: "sfSymbol" as const, name: button.symbol },
    }),
  };
  if (button.menu === undefined) {
    return { type: "button", ...shared, onPress: () => pressLatest(button.key) };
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
  },
): NativeStackNavigationOptions {
  const buttons = spec.buttons ?? [];
  const shared: NativeStackNavigationOptions = {
    unstable_headerRightItems: () => buttons.map((button) => itemOf(button, latest.pressLatest)),
    // The field sits at the bottom on iOS 26 and in the bar below the title before.
    headerSearchBarOptions:
      spec.search === undefined
        ? undefined
        : {
            placement: spec.search.placement ?? "automatic",
            placeholder: spec.search.placeholder,
            onChangeText: (event) => latest.searchLatest(event.nativeEvent.text),
          },
  };
  const { closeLatest } = latest;
  if (Platform.OS !== "android" || closeLatest === undefined) return shared;
  return {
    ...shared,
    ...androidBarOptionsOf(spec, { pressLatest: latest.pressLatest, closeLatest }),
  };
}

type OptionsTarget = {
  readonly setOptions: (options: NativeStackNavigationOptions) => void;
  readonly goBack?: () => void;
};

/** Control of one stack entry's header: options are set when the look changes, handlers stay current in a ref. */
export function useHeaderBridge(
  navigation: OptionsTarget,
  extras: () => NativeStackNavigationOptions,
): ScreenHeaderControl {
  const latestSpec = useRef<HeaderSpec>({});
  const extraButtons = useRef<readonly HeaderButtonSpec[]>([]);
  const shownSpec = useRef<HeaderSpec>({});
  const shownSignature = useRef<string>(headerSignature({}));
  const pressLatest = useCallback((key: string): void => {
    const pressables = (shownSpec.current.buttons ?? []).flatMap((button) => [
      button,
      ...(button.menu ?? []),
    ]);
    pressables.find((candidate) => candidate.key === key)?.onPress();
  }, []);
  const searchLatest = useCallback((text: string): void => {
    latestSpec.current.search?.onChangeText(text);
  }, []);
  const show = useCallback((): void => {
    const spec: HeaderSpec = {
      ...latestSpec.current,
      buttons: [...(latestSpec.current.buttons ?? []), ...extraButtons.current],
    };
    shownSpec.current = spec;
    const signature = headerSignature(spec);
    if (signature === shownSignature.current) return;
    shownSignature.current = signature;
    navigation.setOptions(
      headerOptionsOf(spec, {
        pressLatest,
        searchLatest,
        closeLatest: () => navigation.goBack?.(),
      }),
    );
  }, [navigation, pressLatest, searchLatest]);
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
  return useMemo(
    () => ({
      setSpec,
      setExtraButtons,
      enableLargeTitle: () => navigation.setOptions(extras()),
      setTitle: (title: string) => navigation.setOptions({ title }),
    }),
    [setSpec, setExtraButtons, navigation, extras],
  );
}

/** The sheet's store: the form's main action becomes the one prominent button on the right. */
export function sheetStoreOf(control: Pick<ScreenHeaderControl, "setSpec">): SheetHeaderStore {
  return {
    set: (action) =>
      control.setSpec({
        buttons:
          action === null
            ? []
            : [
                {
                  key: "main",
                  label: action.label,
                  symbol: "checkmark",
                  emphasis: "prominent",
                  disabled: action.disabled || action.loading,
                  onPress: action.onPress,
                },
              ],
      }),
  };
}

/** The system search field draws its own magnifier; a trailing ellipsis in the hint only repeats it. */
export const searchHintOf = (text: string): string => text.replace(/[.…]+$/, "");
