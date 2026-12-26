import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import DateTimePicker from "@react-native-community/datetimepicker";
import { type MenuAction, MenuView } from "@react-native-menu/menu";
import SegmentedControl from "@react-native-segmented-control/segmented-control";
import {
  type ComponentProps,
  type ReactNode,
  type RefObject,
  useCallback,
  useRef,
  useState,
} from "react";
import { Pressable, type StyleProp, StyleSheet, Text, View, type ViewStyle } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import ReanimatedSwipeable, {
  type SwipeableMethods,
} from "react-native-gesture-handler/ReanimatedSwipeable";
import HapticFeedback from "react-native-haptic-feedback";
import Animated, { useAnimatedReaction, useAnimatedStyle } from "react-native-reanimated";
import { FullWindowOverlay } from "react-native-screens";
import { scheduleOnRN } from "react-native-worklets";
import { PanHandle } from "../native/pan-handle.tsx";
import type {
  NativeSystemControls,
  SystemHapticKind,
  SystemMenuAction,
  SystemMenuPreview,
  SystemSwipeAction,
} from "../native/system-controls.ts";
import { sfSymbolFor } from "./symbols.ts";

type DateTimePickerControlProps = ComponentProps<
  NonNullable<NativeSystemControls["DateTimePicker"]>
>;

type SegmentedControlProps = ComponentProps<NonNullable<NativeSystemControls["SegmentedControl"]>>;

const SWIPE_ACTION_WIDTH = 96;
const SWIPE_EDGE_GAP = 16;
const SWIPE_CAPSULE_GAP = 8;
// Like Mail: past this share of the row the outermost action takes the whole width and runs on release.
const FULL_SWIPE_SHARE = 0.6;
// Keeps the arm point clear of the open width, so pulling the row fully open never arms the full swipe.
const FULL_SWIPE_ARM_CLEARANCE = 48;

const styles = StyleSheet.create({
  fill: { flex: 1 },
  actions: {
    flexDirection: "row-reverse",
    alignItems: "center",
    paddingHorizontal: SWIPE_EDGE_GAP,
    gap: SWIPE_CAPSULE_GAP,
  },
  // One capsule per action, like the system draws a swiped row.
  capsule: {
    flexDirection: "row",
    height: 36,
    borderRadius: 18,
    paddingHorizontal: 14,
    gap: 5,
    alignItems: "center",
    justifyContent: "center",
  },
  hidden: { opacity: 0 },
  capsuleLabel: { fontSize: 13, fontWeight: "500" },
  // Wider than its parent on purpose: it grows with the drag over the actions behind it.
  fullSwipeFill: {
    position: "absolute",
    right: 0,
    top: 0,
    bottom: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 24,
  },
  restOfRow: { borderTopRightRadius: 20, borderBottomRightRadius: 20, overflow: "hidden" },
});

const HAPTIC_TYPE: Readonly<Record<SystemHapticKind, "notificationSuccess" | "impactMedium">> = {
  success: "notificationSuccess",
  impact: "impactMedium",
};

const impactHaptic = (): void => HapticFeedback.trigger(HAPTIC_TYPE.impact);

function menuActionOf(action: SystemMenuAction): MenuAction {
  const image = action.symbol === undefined ? undefined : sfSymbolFor(action.symbol);
  return {
    ...(image !== undefined && { image }),
    id: action.id,
    title: action.title,
    ...(action.subtitle !== undefined && { subtitle: action.subtitle }),
    state: action.checked === true ? "on" : "off",
    attributes: { destructive: action.destructive === true, disabled: action.disabled === true },
  };
}

function sectionedEntriesOf(actions: readonly SystemMenuAction[]): MenuAction[] {
  const entries: MenuAction[] = [];
  for (const action of actions) {
    const last = entries.at(-1);
    if (action.section === undefined) {
      entries.push(menuActionOf(action));
    } else if (last?.displayInline === true && last.title === action.section) {
      last.subactions?.push(menuActionOf(action));
    } else {
      entries.push({
        id: `section-${entries.length}`,
        title: action.section,
        displayInline: true,
        subactions: [menuActionOf(action)],
      });
    }
  }
  return entries;
}

/** Entries of a section stand together as an inline group titled by it; destructive entries come last in their own inline group, which the system draws behind a divider. */
export function menuEntriesOf(actions: readonly SystemMenuAction[]): MenuAction[] {
  if (actions.some((action) => action.section !== undefined)) return sectionedEntriesOf(actions);
  const safe = actions.filter((action) => action.destructive !== true).map(menuActionOf);
  const destructive = actions.filter((action) => action.destructive === true).map(menuActionOf);
  if (safe.length === 0 || destructive.length === 0) return [...safe, ...destructive];
  return [
    { id: "group-safe", title: "", displayInline: true, subactions: safe },
    { id: "group-destructive", title: "", displayInline: true, subactions: destructive },
  ];
}

function IosMenu({
  actions,
  onPick,
  onLongPress,
  fill,
  fillStyle,
  preview,
  children,
}: {
  readonly actions: readonly SystemMenuAction[];
  readonly onPick: (id: string) => void;
  readonly onLongPress?: boolean;
  readonly fill?: boolean;
  readonly fillStyle?: StyleProp<ViewStyle>;
  readonly preview?: SystemMenuPreview;
  readonly children: ReactNode;
}): ReactNode {
  return (
    <MenuView
      style={fill === true ? [styles.fill, fillStyle] : undefined}
      shouldOpenOnLongPress={onLongPress === true}
      actions={menuEntriesOf(actions)}
      onPressAction={({ nativeEvent }) => onPick(nativeEvent.event)}
      // Only the patched menu package of the template knows this prop; the published one drops it and opens the menu alone.
      {...(preview !== undefined && { preview: JSON.stringify(preview) })}
    >
      {children}
    </MenuView>
  );
}

type DragValue = { readonly value: number };

// The release spring runs past this share when the open width is wide; only the finger may arm the full swipe.
export function fullSwipeArmThreshold(
  rowWidth: number,
  openWidth: number,
  fingerDown: boolean,
  hasOutermostAction: boolean,
): number | undefined {
  if (!fingerDown || rowWidth <= 0 || !hasOutermostAction) return undefined;
  return Math.max(rowWidth * FULL_SWIPE_SHARE, openWidth + FULL_SWIPE_ARM_CLEARANCE);
}

/** Reports each crossing of the threshold on the JS thread; the drag value only changes on the UI thread. */
function useDragBeyond(
  translation: DragValue,
  threshold: number | undefined,
  onChange: (beyond: boolean) => void,
): void {
  const latest = useRef(onChange);
  latest.current = onChange;
  const report = useCallback((beyond: boolean) => latest.current(beyond), []);
  useAnimatedReaction(
    () => threshold !== undefined && Math.abs(translation.value) >= threshold,
    (beyond, was) => {
      if (beyond !== was) scheduleOnRN(report, beyond);
    },
  );
}

/** Hidden actions must not be read by VoiceOver or TalkBack while the row is closed. */
export function assistiveVisibilityProps(visible: boolean) {
  return {
    "aria-hidden": !visible,
    accessibilityElementsHidden: !visible,
    importantForAccessibility: visible ? "auto" : "no-hide-descendants",
  } as const;
}

export function IosSwipeActions({
  actions,
  translation,
  swiped,
  armAt,
  armedRef,
  close,
  onOpenWidth,
}: {
  readonly actions: readonly SystemSwipeAction[];
  readonly translation: DragValue;
  readonly swiped: boolean;
  readonly armAt: number | undefined;
  readonly armedRef: RefObject<boolean>;
  readonly close: () => void;
  readonly onOpenWidth?: (width: number) => void;
}): ReactNode {
  const [armed, setArmed] = useState(false);
  useDragBeyond(translation, armAt, (beyond) => {
    armedRef.current = beyond;
    setArmed(beyond);
    if (beyond) impactHaptic();
  });
  const fillStyle = useAnimatedStyle(() => ({ width: Math.abs(translation.value) }));
  const outermost = actions[0];
  return (
    <View
      style={styles.actions}
      onLayout={(event) => onOpenWidth?.(event.nativeEvent.layout.width)}
      {...assistiveVisibilityProps(swiped)}
    >
      {actions.map((action) => (
        <Pressable
          key={action.id}
          role="button"
          accessibilityLabel={action.label}
          // The system closes the row on a tap; left open it would stay grey behind a sheet or alert.
          onPress={() => {
            close();
            action.run();
          }}
          style={[styles.capsule, { backgroundColor: action.fill }, armed && styles.hidden]}
        >
          {action.icon}
          <Text numberOfLines={1} style={[styles.capsuleLabel, { color: action.text }]}>
            {action.label}
          </Text>
        </Pressable>
      ))}
      {armed && outermost !== undefined && (
        <Animated.View
          pointerEvents="none"
          testID="swipe-full-fill"
          style={[styles.fullSwipeFill, { backgroundColor: outermost.fill }, fillStyle]}
        >
          {outermost.icon}
          <Text numberOfLines={1} style={[styles.capsuleLabel, { color: outermost.text }]}>
            {outermost.label}
          </Text>
        </Animated.View>
      )}
    </View>
  );
}

function IosSwipeRow({
  actions,
  fill,
  children,
}: {
  readonly actions: readonly SystemSwipeAction[];
  readonly fill: { readonly rest: string; readonly swiped: string };
  readonly children: ReactNode;
}): ReactNode {
  const [swiped, setSwiped] = useState(false);
  const [rowWidth, setRowWidth] = useState(0);
  const swipeable = useRef<SwipeableMethods>(null);
  const armedRef = useRef(false);
  const outermost = actions[0];
  const [openWidth, setOpenWidth] = useState(0);
  const [fingerDown, setFingerDown] = useState(false);
  const armAt = fullSwipeArmThreshold(rowWidth, openWidth, fingerDown, outermost !== undefined);
  return (
    <View onLayout={(event) => setRowWidth(event.nativeEvent.layout.width)}>
      <ReanimatedSwipeable
        ref={swipeable}
        friction={1}
        rightThreshold={SWIPE_ACTION_WIDTH / 2}
        onSwipeableOpenStartDrag={() => {
          setFingerDown(true);
          setSwiped(true);
        }}
        onSwipeableCloseStartDrag={() => setFingerDown(true)}
        onSwipeableWillOpen={() => {
          setFingerDown(false);
          if (armedRef.current && outermost !== undefined) {
            armedRef.current = false;
            swipeable.current?.close();
            outermost.run();
            return;
          }
          setSwiped(true);
        }}
        onSwipeableWillClose={() => {
          setFingerDown(false);
          setSwiped(false);
        }}
        childrenContainerStyle={[
          swiped && styles.restOfRow,
          { backgroundColor: swiped ? fill.swiped : fill.rest },
        ]}
        renderRightActions={(_progress, translation, row) => (
          <IosSwipeActions
            actions={actions}
            translation={translation}
            swiped={swiped}
            armAt={armAt}
            armedRef={armedRef}
            close={() => row.close()}
            onOpenWidth={setOpenWidth}
          />
        )}
      >
        {children}
      </ReanimatedSwipeable>
    </View>
  );
}

// The system picker speaks JS Date; only local parts cross over, so the day never shifts with the UTC offset.
function toSystemDate(value: Temporal.PlainDateTime): Date {
  return new Date(value.year, value.month - 1, value.day, value.hour, value.minute);
}

function fromSystemDate(date: Date): Temporal.PlainDateTime {
  return Temporal.PlainDateTime.from({
    year: date.getFullYear(),
    month: date.getMonth() + 1,
    day: date.getDate(),
    hour: date.getHours(),
    minute: date.getMinutes(),
  });
}

function IosDateTimePicker({
  value,
  mode,
  minimumDate,
  maximumDate,
  locale,
  disabled,
  accessibilityLabel,
  accentColor,
  onChange,
}: DateTimePickerControlProps): ReactNode {
  return (
    <DateTimePicker
      value={toSystemDate(value)}
      mode={mode}
      display="compact"
      onValueChange={(_event, next) => onChange(fromSystemDate(next))}
      accessibilityLabel={accessibilityLabel}
      {...(minimumDate !== undefined && { minimumDate: toSystemDate(minimumDate) })}
      {...(maximumDate !== undefined && { maximumDate: toSystemDate(maximumDate) })}
      {...(locale !== undefined && { locale })}
      {...(disabled !== undefined && { disabled })}
      {...(accentColor !== undefined && { accentColor })}
    />
  );
}

function IosSegmentedControl({
  values,
  selectedIndex,
  onChange,
  accessibilityLabel,
}: SegmentedControlProps): ReactNode {
  return (
    <SegmentedControl
      values={[...values]}
      selectedIndex={selectedIndex}
      onChange={({ nativeEvent }) => onChange(nativeEvent.selectedSegmentIndex)}
      {...(accessibilityLabel !== undefined && { accessibilityLabel })}
    />
  );
}

function IosRoot({ children }: { readonly children: ReactNode }): ReactNode {
  return <GestureHandlerRootView style={styles.fill}>{children}</GestureHandlerRootView>;
}

// VoiceOver must not reach the covered app through the overlay, hence the modal container.
function IosLockOverlay({ children }: { readonly children: ReactNode }): ReactNode {
  return (
    <FullWindowOverlay unstable_accessibilityContainerViewIsModal>{children}</FullWindowOverlay>
  );
}

/** The iPhone controls: system menu, swipe row, haptics, gesture root, a lock layer above sheets. Add `Symbol` (expo-symbols) in the app. */
export const iosSystemControls: NativeSystemControls = {
  Menu: IosMenu,
  SwipeRow: IosSwipeRow,
  DragHandle: PanHandle,
  sfSymbolFor,
  haptic: (kind) => HapticFeedback.trigger(HAPTIC_TYPE[kind]),
  DateTimePicker: IosDateTimePicker,
  SegmentedControl: IosSegmentedControl,
  Root: IosRoot,
  LockOverlay: IosLockOverlay,
};
