import type { ComponentProps, ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import type { NativeSystemControls } from "../native/system-controls.ts";
import { createThemedStyles, useThemedStyles } from "../native/theme.tsx";

type SwitchProps = ComponentProps<NonNullable<NativeSystemControls["Switch"]>>;

const TRACK_WIDTH = 52;
const TRACK_HEIGHT = 32;
const TRACK_BORDER = 2;
const THUMB_OFF = 16;
const THUMB_ON = 24;
const DISABLED_OPACITY = 0.38;
// Keeps the 52x32 track while the touch target reaches Material's 48dp.
const TOUCH_SLOP = { top: 8, bottom: 8, left: 0, right: 0 } as const;

const switchStyles = createThemedStyles((colors) =>
  StyleSheet.create({
    track: {
      width: TRACK_WIDTH,
      height: TRACK_HEIGHT,
      borderRadius: TRACK_HEIGHT / 2,
      borderWidth: TRACK_BORDER,
      justifyContent: "center",
    },
    trackOff: {
      backgroundColor: colors.surfaceContainerHighest,
      borderColor: colors.outline,
      alignItems: "flex-start",
      paddingLeft: 6,
    },
    trackOn: {
      backgroundColor: colors.primary,
      borderColor: colors.primary,
      alignItems: "flex-end",
      paddingRight: 2,
    },
    thumbOff: {
      width: THUMB_OFF,
      height: THUMB_OFF,
      borderRadius: THUMB_OFF / 2,
      backgroundColor: colors.outline,
    },
    thumbOn: {
      width: THUMB_ON,
      height: THUMB_ON,
      borderRadius: THUMB_ON / 2,
      backgroundColor: colors.primaryForeground,
    },
    disabled: { opacity: DISABLED_OPACITY },
  }),
);

export function AndroidSwitch({
  id,
  value,
  onChange,
  disabled,
  accessibilityLabel,
}: SwitchProps): ReactNode {
  const styles = useThemedStyles(switchStyles);
  const inert = disabled === true;
  return (
    <Pressable
      nativeID={id}
      role="switch"
      aria-checked={value}
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ checked: value, disabled: inert }}
      disabled={inert}
      hitSlop={TOUCH_SLOP}
      onPress={() => onChange(!value)}
    >
      <View
        testID={`${id}-track`}
        style={[styles.track, value ? styles.trackOn : styles.trackOff, inert && styles.disabled]}
      >
        <View testID={`${id}-thumb`} style={value ? styles.thumbOn : styles.thumbOff} />
      </View>
    </Pressable>
  );
}
