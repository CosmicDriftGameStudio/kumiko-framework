import { type ReactNode, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import type { ActionOverflowMenuProps } from "../primitives.tsx";
import { fontFamilyStyle } from "./palette.ts";
import { ReportGap } from "./placeholders.tsx";
import { NativeSheet } from "./sheet.tsx";
import { useSystemControls } from "./system-controls.ts";
import { ControlSymbol } from "./system-symbol.tsx";
import { createThemedStyles, useNativeTheme, useThemedStyles } from "./theme.tsx";

type MenuItem = ActionOverflowMenuProps["items"][number];

const TRIGGER_SIZE = 36;

const overflowStyles = createThemedStyles((colors) => {
  const font = fontFamilyStyle(colors.fontFamily);
  return StyleSheet.create({
    trigger: {
      width: TRIGGER_SIZE,
      height: TRIGGER_SIZE,
      borderRadius: TRIGGER_SIZE / 2,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: colors.borderRow,
    },
    row: {
      minHeight: 44,
      justifyContent: "center",
      paddingHorizontal: 16,
      paddingVertical: 8,
      backgroundColor: colors.card,
    },
    rowRule: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.borderRow },
    rowDim: { opacity: 0.5 },
    label: { fontSize: 16, color: colors.foreground, ...font },
    labelDanger: { color: colors.destructive },
    reason: { fontSize: 13, color: colors.mutedForeground, ...font },
  });
});

export function OverflowTrigger({
  label,
  testId,
  onPress,
}: {
  readonly label: string;
  readonly testId: string | undefined;
  readonly onPress?: () => void;
}): ReactNode {
  const styles = useThemedStyles(overflowStyles);
  const theme = useNativeTheme();
  return (
    <Pressable
      role="button"
      accessibilityLabel={label}
      testID={testId}
      onPress={onPress}
      style={styles.trigger}
    >
      <ControlSymbol name="more-horizontal" size={18} color={theme.foreground} />
    </Pressable>
  );
}

function ActionRow({
  item,
  ruled,
  onPress,
}: {
  readonly item: MenuItem;
  readonly ruled: boolean;
  readonly onPress: (item: MenuItem) => void;
}): ReactNode {
  const styles = useThemedStyles(overflowStyles);
  const disabled = item.disabled === true;
  return (
    <Pressable
      role="button"
      disabled={disabled}
      accessibilityState={{ disabled }}
      testID={item.testId}
      onPress={() => onPress(item)}
      style={[styles.row, ruled ? styles.rowRule : undefined, disabled ? styles.rowDim : undefined]}
    >
      <Text style={[styles.label, item.variant === "danger" ? styles.labelDanger : undefined]}>
        {item.label}
      </Text>
      {disabled && item.disabledReason !== undefined ? (
        <Text style={styles.reason}>{item.disabledReason}</Text>
      ) : null}
    </Pressable>
  );
}

function SheetFallback({
  items,
  label,
  testId,
}: Pick<ActionOverflowMenuProps, "items" | "label" | "testId">): ReactNode {
  const [open, setOpen] = useState(false);
  return (
    <>
      <OverflowTrigger label={label} testId={testId} onPress={() => setOpen(true)} />
      <NativeSheet visible={open} title={label} onClose={() => setOpen(false)}>
        <View>
          {items.map((item, index) => (
            <ActionRow
              key={item.id}
              item={item}
              ruled={index > 0}
              onPress={(picked) => {
                setOpen(false);
                picked.onSelect();
              }}
            />
          ))}
        </View>
      </NativeSheet>
    </>
  );
}

/** A round "…" button that opens the system menu; without a menu binding the actions list in a sheet. */
export function NativeActionOverflowMenu(props: ActionOverflowMenuProps): ReactNode {
  return (
    <>
      {props.triggerLabel === undefined ? null : (
        <ReportGap name="ActionOverflowMenu triggerLabel" />
      )}
      <OverflowMenu {...props} />
    </>
  );
}

function OverflowMenu({ items, label, testId }: ActionOverflowMenuProps): ReactNode {
  const { Menu } = useSystemControls();
  if (Menu === undefined) return <SheetFallback items={items} label={label} testId={testId} />;
  return (
    <Menu
      actions={items.map((item) => ({
        id: item.id,
        title: item.label,
        destructive: item.variant === "danger",
        disabled: item.disabled === true,
        ...(item.icon !== undefined && { symbol: item.icon }),
      }))}
      onPick={(id) => items.find((item) => item.id === id)?.onSelect()}
    >
      <OverflowTrigger label={label} testId={testId} />
    </Menu>
  );
}
