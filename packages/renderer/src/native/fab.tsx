import { Fragment, type ReactNode, useState } from "react";
import {
  Modal,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { AndroidSheetHandle } from "./android-sheet-handle.tsx";
import { fontFamilyStyle, mainButtonColors, radiusScale } from "./palette.ts";
import { ControlSymbol } from "./system-symbol.tsx";
import { createThemedStyles, useNativeTheme, useThemedStyles } from "./theme.tsx";
import { useToastClearance } from "./toast.tsx";

const FAB_SIZE = 56;
// Clears the gesture bar the edge-to-edge window draws over the bottom of the page.
const FAB_BOTTOM = 32;
const FAB_SIDE = 16;
/** Room a scrolling page keeps below its last row so the button does not cover it. */
export const FAB_CLEARANCE = 96;
/** Where something floating above the button starts: the labelled button is too wide to stand beside. */
export function aboveFabBottom(toastClearance: number): number {
  return Math.max(FAB_BOTTOM, toastClearance) + FAB_SIZE + 8;
}
const ITEM_HEIGHT = 56;
const ITEM_HEIGHT_WITH_SUBTITLE = 72;
const ITEM_ICON_SIZE = 24;

/** Whether the page has moved far enough from its top for the button to shrink. */
export function isScrolledAway(event: NativeSyntheticEvent<NativeScrollEvent>): boolean {
  return event.nativeEvent.contentOffset.y > 8;
}

export type FabTarget = {
  readonly key: string;
  readonly label: string;
  /** Tells equal labels apart. */
  readonly subtitle?: string | undefined;
  /** Neutral icon key of the target's screen; the plus stands in without one. */
  readonly iconKey?: string | undefined;
  /** False for a target that does not create: no plus stands in for its missing icon. */
  readonly plus?: false | undefined;
  /** Targets of one section stand together under this title. */
  readonly section?: string | undefined;
  /** Greyed out and not pressable. */
  readonly disabled?: boolean | undefined;
  readonly onPress: () => void;
};

/** An entry without a section straight after a sectioned one would read as part of that heading's group. */
function startsUnsectionedRun(targets: readonly FabTarget[], index: number): boolean {
  return (
    index > 0 && targets[index]?.section === undefined && targets[index - 1]?.section !== undefined
  );
}

const fabStyles = createThemedStyles((colors) => {
  const font = fontFamilyStyle(colors.fontFamily);
  const radii = radiusScale(colors.radius);
  return StyleSheet.create({
    fab: {
      position: "absolute",
      right: FAB_SIDE,
      minWidth: FAB_SIZE,
      height: FAB_SIZE,
      borderRadius: 16,
      flexDirection: "row",
      gap: 12,
      paddingHorizontal: 16,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: colors.primary,
      elevation: 6,
    },
    fabLabel: { fontSize: 14, fontWeight: "500", flexShrink: 1, ...font },
    fabDisabled: { opacity: 0.38, elevation: 0 },
    backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.3)", justifyContent: "flex-end" },
    sheet: {
      backgroundColor: colors.card,
      padding: 8,
      paddingBottom: FAB_BOTTOM,
      borderTopLeftRadius: radii.xl + 12,
      borderTopRightRadius: radii.xl + 12,
    },
    heading: {
      paddingHorizontal: 16,
      paddingTop: 12,
      paddingBottom: 4,
      fontSize: 13,
      fontWeight: "600",
      color: colors.mutedForeground,
      ...font,
    },
    item: {
      flexDirection: "row",
      alignItems: "center",
      gap: 16,
      minHeight: ITEM_HEIGHT,
      paddingHorizontal: 16,
      paddingVertical: 8,
    },
    itemWithSubtitle: { minHeight: ITEM_HEIGHT_WITH_SUBTITLE },
    itemText: { flex: 1 },
    divider: {
      height: StyleSheet.hairlineWidth,
      marginVertical: 8,
      backgroundColor: colors.borderRow,
    },
    itemLabel: { fontSize: 16, color: colors.foreground, ...font },
    itemSubtitle: { fontSize: 13, color: colors.mutedForeground, ...font },
  });
});

function symbolOf(target: FabTarget): string | undefined {
  return target.iconKey ?? (target.plus === false ? undefined : "plus");
}

/** An item without a symbol keeps its room, so the labels stay aligned. */
function TargetSymbol({ target, color }: { readonly target: FabTarget; readonly color: string }) {
  const symbol = symbolOf(target);
  if (symbol === undefined) return <View style={{ width: ITEM_ICON_SIZE }} />;
  return <ControlSymbol name={symbol} size={ITEM_ICON_SIZE} color={color} />;
}

/** The Material floating action button at the bottom right: one target runs at once, several open a list of them. */
export function NativeFab({
  label,
  targets,
  compact = false,
}: {
  readonly label: string;
  readonly targets: readonly FabTarget[];
  /** The symbol alone, while the page under it is scrolled; the label stays for screen readers. */
  readonly compact?: boolean | undefined;
}): ReactNode {
  const styles = useThemedStyles(fabStyles);
  const theme = useNativeTheme();
  const [open, setOpen] = useState(false);
  const toastClearance = useToastClearance();
  const { width: windowWidth } = useWindowDimensions();
  const [only] = targets;
  if (only === undefined) return null;
  const blocked = targets.length === 1 && only.disabled === true;
  const contentColor = mainButtonColors(theme).label;
  const symbol = targets.length === 1 ? symbolOf(only) : "plus";
  const press = (): void => {
    if (targets.length === 1) only.onPress();
    else setOpen(true);
  };
  return (
    <>
      <Pressable
        role="button"
        testID="fab"
        accessibilityLabel={
          blocked && only.subtitle !== undefined ? `${label}, ${only.subtitle}` : label
        }
        accessibilityState={{ disabled: blocked }}
        disabled={blocked}
        onPress={press}
        style={[
          styles.fab,
          // A long label truncates instead of pushing the button past the left edge.
          { maxWidth: windowWidth - 2 * FAB_SIDE },
          blocked && styles.fabDisabled,
          { bottom: Math.max(FAB_BOTTOM, toastClearance ?? 0) },
          { backgroundColor: mainButtonColors(theme).fill },
        ]}
      >
        {symbol === undefined ? null : (
          <ControlSymbol name={symbol} size={24} color={contentColor} />
        )}
        {/* Without a symbol the label is all the button shows, so it never shrinks. */}
        {compact && symbol !== undefined ? null : (
          <Text numberOfLines={1} style={[styles.fabLabel, { color: contentColor }]}>
            {/* `label` may carry the reason a single action is blocked, which is for screen readers. */}
            {targets.length === 1 ? only.label : label}
          </Text>
        )}
      </Pressable>
      <Modal transparent visible={open} animationType="none" onRequestClose={() => setOpen(false)}>
        <Pressable style={styles.backdrop} onPress={() => setOpen(false)}>
          <View role="menu" style={styles.sheet}>
            <AndroidSheetHandle />
            {targets.map((target, index) => (
              <Fragment key={target.key}>
                {startsUnsectionedRun(targets, index) ? (
                  <View role="separator" style={styles.divider} />
                ) : null}
                {target.section !== undefined && targets[index - 1]?.section !== target.section ? (
                  <Text role="heading" style={styles.heading}>
                    {target.section}
                  </Text>
                ) : null}
                <Pressable
                  role="menuitem"
                  testID={`fab-target-${target.key}`}
                  accessibilityLabel={
                    target.disabled === true && target.subtitle !== undefined
                      ? `${target.label}, ${target.subtitle}`
                      : target.label
                  }
                  accessibilityState={{ disabled: target.disabled === true }}
                  disabled={target.disabled === true}
                  style={[
                    styles.item,
                    target.subtitle !== undefined && styles.itemWithSubtitle,
                    target.disabled === true && styles.fabDisabled,
                  ]}
                  onPress={() => {
                    setOpen(false);
                    target.onPress();
                  }}
                >
                  <TargetSymbol target={target} color={theme.foreground} />
                  <View style={styles.itemText}>
                    <Text style={styles.itemLabel}>{target.label}</Text>
                    {target.subtitle === undefined ? null : (
                      <Text style={styles.itemSubtitle}>{target.subtitle}</Text>
                    )}
                  </View>
                </Pressable>
              </Fragment>
            ))}
          </View>
        </Pressable>
      </Modal>
    </>
  );
}
