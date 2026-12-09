import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import DateTimePicker from "@react-native-community/datetimepicker";
import { type MenuAction, MenuView } from "@react-native-menu/menu";
import SegmentedControl from "@react-native-segmented-control/segmented-control";
import { type ComponentProps, type ReactNode, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import ReanimatedSwipeable from "react-native-gesture-handler/ReanimatedSwipeable";
import HapticFeedback from "react-native-haptic-feedback";
import type {
  NativeSystemControls,
  SystemHapticKind,
  SystemMenuAction,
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
  capsuleLabel: { fontSize: 13, fontWeight: "500" },
  restOfRow: { borderTopRightRadius: 20, borderBottomRightRadius: 20, overflow: "hidden" },
});

const HAPTIC_TYPE: Readonly<Record<SystemHapticKind, "notificationSuccess" | "impactMedium">> = {
  success: "notificationSuccess",
  impact: "impactMedium",
};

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
  children,
}: {
  readonly actions: readonly SystemMenuAction[];
  readonly onPick: (id: string) => void;
  readonly onLongPress?: boolean;
  readonly fill?: boolean;
  readonly children: ReactNode;
}): ReactNode {
  return (
    <MenuView
      style={fill === true ? styles.fill : undefined}
      shouldOpenOnLongPress={onLongPress === true}
      actions={menuEntriesOf(actions)}
      onPressAction={({ nativeEvent }) => onPick(nativeEvent.event)}
    >
      {children}
    </MenuView>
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
  // ponytail: no full-swipe shortcut; add it when a list needs one-gesture primary actions
  return (
    <ReanimatedSwipeable
      friction={1}
      rightThreshold={SWIPE_ACTION_WIDTH / 2}
      onSwipeableOpenStartDrag={() => setSwiped(true)}
      onSwipeableWillOpen={() => setSwiped(true)}
      onSwipeableWillClose={() => setSwiped(false)}
      childrenContainerStyle={[
        swiped && styles.restOfRow,
        { backgroundColor: swiped ? fill.swiped : fill.rest },
      ]}
      renderRightActions={(_progress, _translation, swipeable) => (
        <View
          style={styles.actions}
          aria-hidden={!swiped}
          importantForAccessibility={swiped ? "auto" : "no-hide-descendants"}
        >
          {actions.map((action) => (
            <Pressable
              key={action.id}
              role="button"
              accessibilityLabel={action.label}
              // The system closes the row on a tap; left open it would stay grey behind a sheet or alert.
              onPress={() => {
                swipeable.close();
                action.run();
              }}
              style={[styles.capsule, { backgroundColor: action.fill }]}
            >
              {action.icon}
              <Text numberOfLines={1} style={[styles.capsuleLabel, { color: action.text }]}>
                {action.label}
              </Text>
            </Pressable>
          ))}
        </View>
      )}
    >
      {children}
    </ReanimatedSwipeable>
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

/** The iPhone controls: system menu, swipe row, haptics, gesture root. Add `Symbol` (expo-symbols) in the app. */
export const iosSystemControls: NativeSystemControls = {
  Menu: IosMenu,
  SwipeRow: IosSwipeRow,
  sfSymbolFor,
  haptic: (kind) => HapticFeedback.trigger(HAPTIC_TYPE[kind]),
  DateTimePicker: IosDateTimePicker,
  SegmentedControl: IosSegmentedControl,
  Root: IosRoot,
};
