import type {
  NativeStackHeaderItem,
  NativeStackNavigationOptions,
} from "@react-navigation/native-stack";
import { useCallback, useMemo, useRef } from "react";
import type { ScreenHeaderControl } from "./screen-header.ts";
import type { SheetHeaderStore } from "./sheet-header-context.ts";

/** One system button in the right of the navigation header. */
export type HeaderButtonSpec = {
  readonly key: string;
  readonly label: string;
  readonly symbol?: "plus" | "checkmark" | "info.circle";
  readonly emphasis?: "prominent";
  readonly disabled?: boolean;
  readonly onPress: () => void;
};

/** The system search field of the navigation header. */
export type HeaderSearchSpec = {
  readonly placeholder: string | undefined;
  readonly onChangeText: (text: string) => void;
};

export type HeaderSpec = {
  readonly buttons?: readonly HeaderButtonSpec[];
  readonly search?: HeaderSearchSpec;
};

/** What changes how the header looks; handlers are not part of it, so a new closure per render leaves the header alone. */
export function headerSignature(spec: HeaderSpec): string {
  return JSON.stringify([
    (spec.buttons ?? []).map(({ key, label, symbol, emphasis, disabled }) => [
      key,
      label,
      symbol,
      emphasis,
      disabled,
    ]),
    spec.search === undefined ? null : [spec.search.placeholder],
  ]);
}

function itemOf(
  button: HeaderButtonSpec,
  pressLatest: (key: string) => void,
): NativeStackHeaderItem {
  return {
    type: "button",
    label: button.label,
    accessibilityLabel: button.label,
    onPress: () => pressLatest(button.key),
    ...(button.disabled === true && { disabled: true }),
    ...(button.emphasis !== undefined && { variant: button.emphasis }),
    ...(button.symbol !== undefined && {
      icon: { type: "sfSymbol" as const, name: button.symbol },
    }),
  };
}

/** The navigation options of a spec; `pressLatest` and `searchLatest` reach the handlers of the newest render. */
export function headerOptionsOf(
  spec: HeaderSpec,
  latest: {
    readonly pressLatest: (key: string) => void;
    readonly searchLatest: (text: string) => void;
  },
): NativeStackNavigationOptions {
  const buttons = spec.buttons ?? [];
  return {
    unstable_headerRightItems: () => buttons.map((button) => itemOf(button, latest.pressLatest)),
    // The field sits at the bottom on iOS 26 and in the bar below the title before.
    headerSearchBarOptions:
      spec.search === undefined
        ? undefined
        : {
            placement: "automatic",
            placeholder: spec.search.placeholder,
            onChangeText: (event) => latest.searchLatest(event.nativeEvent.text),
          },
  };
}

type OptionsTarget = {
  readonly setOptions: (options: NativeStackNavigationOptions) => void;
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
    shownSpec.current.buttons?.find((button) => button.key === key)?.onPress();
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
    navigation.setOptions(headerOptionsOf(spec, { pressLatest, searchLatest }));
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
