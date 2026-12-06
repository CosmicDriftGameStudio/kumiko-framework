import { type MenuAction, MenuView } from "@react-native-menu/menu";
import type { ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import ReanimatedSwipeable from "react-native-gesture-handler/ReanimatedSwipeable";
import HapticFeedback from "react-native-haptic-feedback";
import type {
  NativeSymbolName,
  NativeSystemControls,
  SystemHapticKind,
  SystemMenuAction,
  SystemSwipeAction,
} from "../native/system-controls.ts";

/** The SF Symbols the core asks for; an app's `Symbol` entry draws exactly these. */
export const IOS_SYMBOL_NAMES: readonly NativeSymbolName[] = [
  "chevron.right",
  "chevron.up.chevron.down",
  "checkmark",
];

const SWIPE_ACTION_WIDTH = 96;
const DESTRUCTIVE_COLOR = "#D92D20";
const NEUTRAL_COLOR = "#6B7280";

const styles = StyleSheet.create({
  fill: { flex: 1 },
  action: { width: SWIPE_ACTION_WIDTH, alignItems: "center", justifyContent: "center" },
  actionLabel: { color: "#FFFFFF", fontSize: 13, fontWeight: "600" },
});

const HAPTIC_TYPE: Readonly<Record<SystemHapticKind, "notificationSuccess" | "impactMedium">> = {
  success: "notificationSuccess",
  impact: "impactMedium",
};

function menuActionOf(action: SystemMenuAction): MenuAction {
  return {
    id: action.id,
    title: action.title,
    state: action.checked === true ? "on" : "off",
    attributes: { destructive: action.destructive === true, disabled: action.disabled === true },
  };
}

function IosMenu({
  actions,
  onPick,
  onLongPress,
  children,
}: {
  readonly actions: readonly SystemMenuAction[];
  readonly onPick: (id: string) => void;
  readonly onLongPress?: boolean;
  readonly children: ReactNode;
}): ReactNode {
  return (
    <MenuView
      shouldOpenOnLongPress={onLongPress === true}
      actions={actions.map(menuActionOf)}
      onPressAction={({ nativeEvent }) => onPick(nativeEvent.event)}
    >
      {children}
    </MenuView>
  );
}

function IosSwipeRow({
  actions,
  children,
}: {
  readonly actions: readonly SystemSwipeAction[];
  readonly children: ReactNode;
}): ReactNode {
  // ponytail: no full-swipe shortcut; add it when a list needs one-gesture primary actions
  return (
    <ReanimatedSwipeable
      friction={1}
      rightThreshold={SWIPE_ACTION_WIDTH / 2}
      renderRightActions={() => (
        <View style={{ flexDirection: "row" }}>
          {actions.map((action) => (
            <Pressable
              key={action.id}
              role="button"
              accessibilityLabel={action.label}
              onPress={action.run}
              style={[
                styles.action,
                { backgroundColor: action.destructive ? DESTRUCTIVE_COLOR : NEUTRAL_COLOR },
              ]}
            >
              <Text numberOfLines={1} style={styles.actionLabel}>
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

function IosRoot({ children }: { readonly children: ReactNode }): ReactNode {
  return <GestureHandlerRootView style={styles.fill}>{children}</GestureHandlerRootView>;
}

/** The iPhone controls: system menu, swipe row, haptics, gesture root. Add `Symbol` (expo-symbols) in the app. */
export const iosSystemControls: NativeSystemControls = {
  Menu: IosMenu,
  SwipeRow: IosSwipeRow,
  haptic: (kind) => HapticFeedback.trigger(HAPTIC_TYPE[kind]),
  Root: IosRoot,
};
