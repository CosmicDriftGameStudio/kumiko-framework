import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { DateTimePickerAndroid } from "@react-native-community/datetimepicker";
import { type ComponentProps, type ReactNode, useCallback, useEffect, useRef } from "react";
import { Modal, Pressable, StyleSheet, Text } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import ReanimatedSwipeable, {
  type SwipeableMethods,
} from "react-native-gesture-handler/ReanimatedSwipeable";
import HapticFeedback from "react-native-haptic-feedback";
import Animated, { useAnimatedReaction, useAnimatedStyle } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { cachedDateTimeFormat } from "../headless/format/number-format-cache.ts";
import { formatTypedDateTime } from "../native/date-time-value.ts";
import { useFieldChrome } from "../native/field-row.tsx";
import { fontFamilyStyle } from "../native/palette.ts";
import { PanHandle } from "../native/pan-handle.tsx";
import type {
  NativeSystemControls,
  SystemHapticKind,
  SystemSwipeAction,
} from "../native/system-controls.ts";
import { createThemedStyles, useThemedStyles } from "../native/theme.tsx";
import { AndroidSwitch } from "./android-switch.tsx";

type DateTimePickerControlProps = ComponentProps<
  NonNullable<NativeSystemControls["DateTimePicker"]>
>;

const FALLBACK_LOCALE = "en";

const SWIPE_TRIGGER_DISTANCE = 96;

const styles = StyleSheet.create({
  fill: { flex: 1 },
  swipeBackdrop: {
    width: SWIPE_TRIGGER_DISTANCE,
    justifyContent: "center",
    alignItems: "center",
  },
});

const fieldStyles = createThemedStyles((colors) =>
  StyleSheet.create({
    // Like the system's date fields: plain text that opens a dialog, not an inline control.
    field: {
      minHeight: 44,
      minWidth: 44,
      paddingHorizontal: 8,
      justifyContent: "center",
    },
    text: { fontSize: 16, color: colors.foreground, ...fontFamilyStyle(colors.fontFamily) },
    // Inside an outlined field the box supplies the inset and the height.
    fieldOutlined: { minHeight: 24, minWidth: 0, paddingHorizontal: 0 },
    dim: { opacity: 0.5 },
  }),
);

const HAPTIC_TYPE: Readonly<Record<SystemHapticKind, "notificationSuccess" | "impactMedium">> = {
  success: "notificationSuccess",
  impact: "impactMedium",
};

const impactHaptic = (): void => HapticFeedback.trigger(HAPTIC_TYPE.impact);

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

function shownValueOf({ value, mode, locale }: DateTimePickerControlProps): string {
  const tag = locale ?? FALLBACK_LOCALE;
  return mode === "time"
    ? cachedDateTimeFormat(tag, {
        hour: uses24HourClock(locale) ? "2-digit" : "numeric",
        minute: "2-digit",
      }).format(toSystemDate(value))
    : formatTypedDateTime(value, tag, false);
}

function uses24HourClock(locale: string | undefined): boolean {
  const { hourCycle } = cachedDateTimeFormat(locale ?? FALLBACK_LOCALE, {
    hour: "numeric",
  }).resolvedOptions();
  return hourCycle === "h23" || hourCycle === "h24";
}

// The field shows the value and opens the system dialog (Material clock or calendar) on a tap.
function AndroidDateTimePicker(props: DateTimePickerControlProps): ReactNode {
  const { value, mode, minimumDate, maximumDate, disabled, accessibilityLabel, onChange } = props;
  const { openRef } = props;
  const themed = useThemedStyles(fieldStyles);
  const outlined = useFieldChrome()?.outlined === true;
  const open = (): void =>
    DateTimePickerAndroid.open({
      value: toSystemDate(value),
      mode,
      is24Hour: uses24HourClock(props.locale),
      onValueChange: (_event, next) => onChange(fromSystemDate(next)),
      ...(minimumDate !== undefined && { minimumDate: toSystemDate(minimumDate) }),
      ...(maximumDate !== undefined && { maximumDate: toSystemDate(maximumDate) }),
    });
  useEffect(() => {
    if (openRef === undefined) return;
    openRef.current = disabled === true ? undefined : open;
    return () => {
      openRef.current = undefined;
    };
  });
  return (
    <Pressable
      role="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled: disabled === true }}
      disabled={disabled === true}
      onPress={open}
      style={[themed.field, outlined && themed.fieldOutlined, disabled === true && themed.dim]}
    >
      <Text style={themed.text}>{shownValueOf(props)}</Text>
    </Pressable>
  );
}

/** Renders nothing; reacts on the UI thread, where the drag value changes, and gives one impact per crossing. */
function SwipeTriggerHaptic({
  translation,
}: {
  readonly translation: { readonly value: number };
}): ReactNode {
  const impact = useCallback(() => impactHaptic(), []);
  useAnimatedReaction(
    () => Math.abs(translation.value) >= SWIPE_TRIGGER_DISTANCE,
    (beyond, was) => {
      if (beyond && !was) scheduleOnRN(impact);
    },
  );
  return null;
}

/** Hidden at rest: its fill would shine through at the rounded corners of the row in front. */
function SwipeBackdrop({
  action,
  translation,
}: {
  readonly action: SystemSwipeAction;
  readonly translation: { readonly value: number };
}): ReactNode {
  const shown = useAnimatedStyle(() => ({ opacity: translation.value === 0 ? 0 : 1 }));
  return (
    <Animated.View style={[styles.swipeBackdrop, { backgroundColor: action.fill }, shown]}>
      <SwipeTriggerHaptic translation={translation} />
      {action.icon}
    </Animated.View>
  );
}

/** A swipe to the left past the threshold runs the one action; there is no revealed capsule to tap. */
function AndroidSwipeRow({
  actions,
  fill,
  children,
}: {
  readonly actions: readonly SystemSwipeAction[];
  readonly fill: { readonly rest: string; readonly swiped: string };
  readonly children: ReactNode;
}): ReactNode {
  const swipeable = useRef<SwipeableMethods>(null);
  const action = actions[0];
  if (action === undefined) return children;
  return (
    <ReanimatedSwipeable
      ref={swipeable}
      friction={1}
      overshootRight={false}
      rightThreshold={SWIPE_TRIGGER_DISTANCE}
      childrenContainerStyle={{ backgroundColor: fill.rest }}
      renderRightActions={(_progress, translation) => (
        <SwipeBackdrop action={action} translation={translation} />
      )}
      onSwipeableOpen={() => {
        swipeable.current?.close();
        action.run();
      }}
    >
      {children}
    </ReanimatedSwipeable>
  );
}

function AndroidRoot({ children }: { readonly children: ReactNode }): ReactNode {
  return <GestureHandlerRootView style={styles.fill}>{children}</GestureHandlerRootView>;
}

const ignoreBackButton = (): void => undefined;

function AndroidLockOverlay({ children }: { readonly children: ReactNode }): ReactNode {
  return (
    <Modal
      transparent
      animationType="none"
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={ignoreBackButton}
    >
      {children}
    </Modal>
  );
}

/**
 * The Android controls: dialog date and time pickers, a swipe-to-delete row, haptics, gesture root, a lock layer above dialogs. Add
 * `Symbol` in the app, drawn from `materialSymbolFor`. No `Menu` or `Split`: the core draws its own for those.
 */
export const androidSystemControls: NativeSystemControls = {
  LockOverlay: AndroidLockOverlay,
  haptic: (kind) => HapticFeedback.trigger(HAPTIC_TYPE[kind]),
  SwipeRow: AndroidSwipeRow,
  DragHandle: PanHandle,
  Switch: AndroidSwitch,
  DateTimePicker: AndroidDateTimePicker,
  Root: AndroidRoot,
};
