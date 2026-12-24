import { afterEach, describe, expect, mock, test } from "bun:test";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { act, cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import type { NativeSystemControls, SystemSwipeAction } from "../system-controls.ts";

// One driver per platform: the contract test is the same, only the system package behind it differs.
const trigger = mock((_type: string) => {});
mock.module("react-native-haptic-feedback", () => ({ default: { trigger } }));
mock.module("react-native-screens", () => ({ FullWindowOverlay: () => null }));

const PICKED = new Date(2026, 5, 8, 9, 30);

type DateOpenArgs = {
  readonly value: Date;
  readonly mode: string;
  readonly onValueChange: (event: { type: string }, date: Date) => void;
};
const openAndroidDialog = mock((_args: DateOpenArgs) => {});
type IosPickerProps = {
  readonly mode: string;
  readonly disabled?: boolean;
  readonly value: Date;
  readonly onValueChange: (event: { type: string }, date: Date) => void;
};
function MockIosDateTimePicker(props: IosPickerProps): ReactNode {
  return (
    <div
      data-testid="ios-picker"
      data-mode={props.mode}
      data-disabled={String(props.disabled)}
      data-value={props.value.getTime()}
    >
      <button
        type="button"
        data-testid="ios-picker-set"
        onClick={() => props.onValueChange({ type: "set" }, PICKED)}
      />
    </div>
  );
}
mock.module("@react-native-community/datetimepicker", () => ({
  default: MockIosDateTimePicker,
  DateTimePickerAndroid: { open: openAndroidDialog },
}));

function MockMenuView({
  actions,
  onPressAction,
  children,
}: {
  readonly actions: readonly { id: string; title: string }[];
  readonly onPressAction: (event: { nativeEvent: { event: string } }) => void;
  readonly children: ReactNode;
}): ReactNode {
  return (
    <div data-testid="menu" data-ids={JSON.stringify(actions.map((action) => action.id))}>
      <button
        type="button"
        data-testid="menu-pick"
        onClick={() => onPressAction({ nativeEvent: { event: "b" } })}
      />
      {children}
    </div>
  );
}
mock.module("@react-native-menu/menu", () => ({ MenuView: MockMenuView }));

function MockSegmentedControl(props: {
  readonly values: readonly string[];
  readonly selectedIndex: number;
  readonly onChange: (event: { nativeEvent: { selectedSegmentIndex: number } }) => void;
}): ReactNode {
  return (
    <div data-testid="segments" data-selected={props.selectedIndex}>
      <button
        type="button"
        data-testid="segment-1"
        onClick={() => props.onChange({ nativeEvent: { selectedSegmentIndex: 1 } })}
      />
    </div>
  );
}
mock.module("@react-native-segmented-control/segmented-control", () => ({
  default: MockSegmentedControl,
}));

function PassThrough({ children }: { readonly children: ReactNode }): ReactNode {
  return children;
}
type PanConfig = {
  readonly onActivate: () => void;
  readonly onUpdate: (event: { translationY: number }) => void;
  readonly onDeactivate: (event: { canceled: boolean }) => void;
};
let panConfig: PanConfig | undefined;
mock.module("react-native-gesture-handler", () => ({
  GestureHandlerRootView: PassThrough,
  GestureDetector: PassThrough,
  usePanGesture: (config: PanConfig) => {
    panConfig = config;
    return config;
  },
}));

type SwipeableProps = {
  readonly children: ReactNode;
  readonly renderRightActions?: (
    progress: unknown,
    translation: unknown,
    methods: { close: () => void },
  ) => ReactNode;
  readonly onSwipeableOpen?: () => void;
};
const closeSwipeable = mock(() => {});
let swipeableProps: SwipeableProps | undefined;
// The library renders the actions behind the row even while it is closed, which is what the closed-state rule is about.
function MockSwipeable(props: SwipeableProps): ReactNode {
  swipeableProps = props;
  return (
    <div>
      {props.children}
      <div data-testid="swipe-actions">
        {props.renderRightActions?.(undefined, { value: 0 }, { close: closeSwipeable })}
      </div>
    </div>
  );
}
mock.module("react-native-gesture-handler/ReanimatedSwipeable", () => ({ default: MockSwipeable }));

await import("../test-setup/react-native-web-alias.ts");
const { iosSystemControls } = await import("../../native-ios/ios-system-controls.tsx");
const { androidSystemControls } = await import("../../native-android/android-system-controls.tsx");
const { CONTROL_MEANINGS, PLATFORM_SERVICE_KEYS } = await import("../control-contract.ts");
const { SystemControlsContext } = await import("../system-controls.ts");
const { ControlSymbol } = await import("../system-symbol.tsx");

type Platform = "ios" | "android";
type Component<K extends keyof NativeSystemControls> = NonNullable<NativeSystemControls[K]>;

function bound<K extends keyof NativeSystemControls>(
  controls: NativeSystemControls,
  key: K,
): NonNullable<NativeSystemControls[K]> {
  const entry = controls[key];
  if (entry === undefined) throw new Error(`the binding brings no ${key}`);
  return entry;
}

const swipeAction = (run: () => void): SystemSwipeAction => ({
  id: "delete",
  label: "Löschen",
  fill: "#cc0000",
  text: "#ffffff",
  run,
});

// What a platform needs to be driven the way a person would: a tap on iOS, a swipe past the threshold on Android.
const swipeDrivers: Readonly<Record<Platform, () => void>> = {
  ios: () => screen.getByRole("button", { name: "Löschen", hidden: true }).click(),
  android: () => act(() => swipeableProps?.onSwipeableOpen?.()),
};

const datePickDrivers: Readonly<
  Record<
    Platform,
    {
      readonly pick: () => void;
      readonly disabledBlocksPicking: () => boolean;
      readonly shownMode: () => string | undefined;
    }
  >
> = {
  ios: {
    pick: () => screen.getByTestId("ios-picker-set").click(),
    disabledBlocksPicking: () =>
      screen.getByTestId("ios-picker").getAttribute("data-disabled") === "true",
    shownMode: () => screen.getByTestId("ios-picker").getAttribute("data-mode") ?? undefined,
  },
  android: {
    pick: () => {
      screen.getByRole("button", { name: "Fällig" }).click();
      openAndroidDialog.mock.calls[0]?.[0].onValueChange({ type: "set" }, PICKED);
    },
    disabledBlocksPicking: () => {
      screen.getByRole("button", { name: "Fällig" }).click();
      return openAndroidDialog.mock.calls.length === 0;
    },
    shownMode: () => {
      screen.getByRole("button", { name: "Fällig" }).click();
      return openAndroidDialog.mock.calls[0]?.[0].mode;
    },
  },
};

type Behavior = (platform: Platform, controls: NativeSystemControls) => void;

const BEHAVIORS: Partial<Record<keyof NativeSystemControls, Behavior>> = {
  Menu: (_platform, controls) => {
    const Menu: Component<"Menu"> = bound(controls, "Menu");
    test("opens with the actions and reports the picked id", () => {
      const onPick = mock((_id: string) => {});
      render(
        <Menu
          actions={[
            { id: "a", title: "Alpha" },
            { id: "b", title: "Beta" },
          ]}
          onPick={onPick}
        >
          <span />
        </Menu>,
      );
      expect(screen.getByTestId("menu").getAttribute("data-ids")).toBe('["a","b"]');
      screen.getByTestId("menu-pick").click();
      expect(onPick).toHaveBeenCalledWith("b");
    });
  },
  SwipeRow: (platform, controls) => {
    const SwipeRow: Component<"SwipeRow"> = bound(controls, "SwipeRow");
    const fill = { rest: "#ffffff", swiped: "#eeeeee" };
    test("running the swipe action runs it once, and a tapped capsule closes the row", () => {
      const run = mock(() => {});
      closeSwipeable.mockClear();
      render(
        <SwipeRow actions={[swipeAction(run)]} fill={fill}>
          <span>Zeile</span>
        </SwipeRow>,
      );
      swipeDrivers[platform]();
      expect(run).toHaveBeenCalledTimes(1);
      if (platform === "ios") expect(closeSwipeable).toHaveBeenCalledTimes(1);
    });
    test("actions of a closed row are hidden from assistive technology", () => {
      render(
        <SwipeRow actions={[swipeAction(() => {})]} fill={fill}>
          <span>Zeile</span>
        </SwipeRow>,
      );
      expect(screen.queryByRole("button", { name: "Löschen" })).toBeNull();
    });
  },
  DragHandle: (_platform, controls) => {
    const DragHandle: Component<"DragHandle"> = bound(controls, "DragHandle");
    test("reports the start, the distance and whether the drag was taken away", () => {
      const onStart = mock(() => {});
      const onMove = mock((_translation: number) => {});
      const onEnd = mock((_cancelled: boolean) => {});
      render(
        <DragHandle onStart={onStart} onMove={onMove} onEnd={onEnd}>
          <span>Griff</span>
        </DragHandle>,
      );
      expect(screen.getByText("Griff")).toBeDefined();
      panConfig?.onActivate();
      panConfig?.onUpdate({ translationY: 42 });
      panConfig?.onDeactivate({ canceled: true });
      expect(onStart).toHaveBeenCalledTimes(1);
      expect(onMove).toHaveBeenCalledWith(42);
      expect(onEnd).toHaveBeenCalledWith(true);
    });
  },
  DateTimePicker: (platform, controls) => {
    const DateTimePicker: Component<"DateTimePicker"> = bound(controls, "DateTimePicker");
    const value = Temporal.PlainDateTime.from("2026-06-08T14:05");
    const props = { value, accessibilityLabel: "Fällig", onChange: () => {} } as const;
    test("a pick reaches onChange in local parts", () => {
      const onChange = mock((_next: Temporal.PlainDateTime) => {});
      render(<DateTimePicker {...props} mode="time" onChange={onChange} />);
      datePickDrivers[platform].pick();
      expect(onChange.mock.calls[0]?.[0].toString()).toBe("2026-06-08T09:30:00");
    });
    test("the requested mode reaches the system picker", () => {
      render(<DateTimePicker {...props} mode="date" />);
      expect(datePickDrivers[platform].shownMode()).toBe("date");
    });
    test("a disabled picker cannot be used", () => {
      render(<DateTimePicker {...props} mode="date" disabled />);
      expect(datePickDrivers[platform].disabledBlocksPicking()).toBe(true);
    });
  },
  SegmentedControl: (_platform, controls) => {
    const SegmentedControl: Component<"SegmentedControl"> = bound(controls, "SegmentedControl");
    test("shows the selection and reports the picked index", () => {
      const onChange = mock((_index: number) => {});
      render(<SegmentedControl values={["Alpha", "Beta"]} selectedIndex={0} onChange={onChange} />);
      expect(screen.getByTestId("segments").getAttribute("data-selected")).toBe("0");
      screen.getByTestId("segment-1").click();
      expect(onChange).toHaveBeenCalledWith(1);
    });
  },
  Switch: (_platform, controls) => {
    const Switch: Component<"Switch"> = bound(controls, "Switch");
    test("a press reports the flipped value, and a disabled switch cannot be pressed", () => {
      const onChange = mock((_next: boolean) => {});
      render(<Switch id="s" value={false} accessibilityLabel="Aktiv" onChange={onChange} />);
      screen.getByRole("switch", { name: "Aktiv" }).click();
      expect(onChange).toHaveBeenCalledWith(true);
      cleanup();
      onChange.mockClear();
      render(<Switch id="s" value disabled accessibilityLabel="Aktiv" onChange={onChange} />);
      screen.getByRole("switch", { name: "Aktiv" }).click();
      expect(onChange).not.toHaveBeenCalled();
    });
  },
  haptic: (_platform, controls) => {
    const haptic: Component<"haptic"> = bound(controls, "haptic");
    test("success and impact reach the system feedback as different kinds", () => {
      haptic("success");
      haptic("impact");
      const [success, impact] = trigger.mock.calls.map((call) => call[0]);
      expect(success).toBeDefined();
      expect(impact).toBeDefined();
      expect(success).not.toBe(impact);
    });
  },
};

afterEach(() => {
  cleanup();
  trigger.mockClear();
  openAndroidDialog.mockClear();
  swipeableProps = undefined;
  panConfig = undefined;
});

describe.each([
  ["ios", iosSystemControls],
  ["android", androidSystemControls],
] as const)("control contract on %s", (platform, controls) => {
  for (const entry of CONTROL_MEANINGS) {
    const provider = entry[platform];
    describe(entry.meaning, () => {
      if (entry.key === undefined) {
        test("is drawn by the core, so the binding has no entry for it", () => {
          expect(provider).toBe("core");
        });
        return;
      }
      const { key } = entry;
      if (provider !== "binding") {
        test(`is supplied by the ${provider}: the binding brings no ${key}`, () => {
          expect(controls[key]).toBeUndefined();
        });
        return;
      }
      const behavior = BEHAVIORS[key];
      behavior?.(platform, controls);
    });
  }

  test("every meaning the binding brings has a behavior test", () => {
    const meaningsWithoutBehavior = CONTROL_MEANINGS.filter(
      (entry) =>
        entry.key !== undefined &&
        entry[platform] === "binding" &&
        BEHAVIORS[entry.key] === undefined,
    ).map((entry) => entry.meaning);
    expect(meaningsWithoutBehavior).toEqual([]);
  });

  test("every entry of the binding belongs to a meaning or is a platform service", () => {
    const known = new Set<string>([
      ...PLATFORM_SERVICE_KEYS,
      ...CONTROL_MEANINGS.flatMap((entry) => (entry.key === undefined ? [] : [entry.key])),
    ]);
    expect(Object.keys(controls).filter((key) => !known.has(key))).toEqual([]);
  });

  test("the symbol is hidden from assistive technology, so a row does not read its glyph name", () => {
    render(
      <SystemControlsContext value={controls}>
        <ControlSymbol name="pencil" size={14} />
      </SystemControlsContext>,
    );
    expect(screen.getByText("✎").closest('[aria-hidden="true"]')).not.toBeNull();
  });
});
