import { type MenuAction, MenuView } from "@react-native-menu/menu";
import type { ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import ReanimatedSwipeable from "react-native-gesture-handler/ReanimatedSwipeable";
import HapticFeedback from "react-native-haptic-feedback";
import {
  type NativeSystemControls,
  type SystemHapticKind,
  type SystemMenuAction,
  type SystemSwipeAction,
  useSystemControls,
} from "../native/system-controls.ts";
import { sfSymbolFor } from "./symbols.ts";

const SWIPE_ACTION_WIDTH = 96;

const styles = StyleSheet.create({
  fill: { flex: 1 },
  actions: { flexDirection: "row-reverse" },
  // At least 96 wide, else the text plus a margin on each side.
  action: {
    minWidth: 96,
    paddingHorizontal: 16,
    alignItems: "center",
    justifyContent: "center",
    gap: 5,
  },
  actionLabel: { color: "#FFFFFF", fontSize: 13, fontWeight: "600" },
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
    state: action.checked === true ? "on" : "off",
    attributes: { destructive: action.destructive === true, disabled: action.disabled === true },
  };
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
  const { Symbol: SymbolControl } = useSystemControls();
  // ponytail: no full-swipe shortcut; add it when a list needs one-gesture primary actions
  return (
    <ReanimatedSwipeable
      friction={1}
      rightThreshold={SWIPE_ACTION_WIDTH / 2}
      renderRightActions={() => (
        <View style={styles.actions}>
          {actions.map((action) => (
            <Pressable
              key={action.id}
              role="button"
              accessibilityLabel={action.label}
              onPress={action.run}
              style={[styles.action, { backgroundColor: action.color }]}
            >
              {action.symbol === undefined || SymbolControl === undefined ? null : (
                <SymbolControl name={action.symbol} size={22} color="#FFFFFF" />
              )}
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
