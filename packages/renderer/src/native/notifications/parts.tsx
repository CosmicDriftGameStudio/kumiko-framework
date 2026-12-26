import { type ReactNode, useContext, useEffect, useRef } from "react";
import { Platform, Pressable, StyleSheet, Switch, Text, View } from "react-native";
import { AccountSubpageBackGuard } from "../account-subpage.tsx";
import { Row } from "../home-parts.tsx";
import { RowRule } from "../layout-helpers.tsx";
import { fontFamilyStyle } from "../palette.ts";
import { ScreenHeaderContext } from "../screen-header.ts";
import { useSystemControls } from "../system-controls.ts";
import { createThemedStyles, useNativeTheme, useThemedStyles } from "../theme.tsx";

const partStyles = createThemedStyles((colors) => {
  const font = fontFamilyStyle(colors.fontFamily);
  return StyleSheet.create({
    note: {
      fontSize: 13,
      color: colors.mutedForeground,
      paddingHorizontal: 16,
      paddingTop: 8,
      paddingBottom: 4,
      ...font,
    },
    noteAttention: { color: colors.destructive },
    title: {
      fontSize: 28,
      fontWeight: "700",
      color: colors.foreground,
      paddingHorizontal: 16,
      paddingTop: 16,
      ...font,
    },
    lead: {
      fontSize: 17,
      color: colors.mutedForeground,
      paddingHorizontal: 16,
      paddingTop: 8,
      paddingBottom: 8,
      ...font,
    },
    value: { fontSize: 15, color: colors.mutedForeground, ...font },
    stepNumber: { fontSize: 17, fontWeight: "700", color: colors.primary, width: 22, ...font },
    stepBody: { flex: 1, gap: 2 },
    stepTitle: { fontSize: 17, color: colors.foreground, ...font },
    stepText: { fontSize: 14, color: colors.mutedForeground, ...font },
    step: { flexDirection: "row", gap: 8, paddingHorizontal: 16, paddingVertical: 10 },
    actions: { gap: 10, paddingHorizontal: 16, paddingTop: 12 },
    ok: { color: colors.statusOk },
    warn: { color: colors.statusWarn },
    bad: { color: colors.statusBad },
    state: { fontSize: 14, ...font },
    meta: { fontSize: 14, color: colors.mutedForeground, ...font },
    deviceBlock: { paddingHorizontal: 16, paddingVertical: 10, gap: 3 },
    deviceRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      paddingHorizontal: 16,
      paddingVertical: 10,
    },
    deviceText: { flex: 1, gap: 3 },
    signOut: { fontSize: 17, color: colors.destructive, ...font },
    deviceName: { fontSize: 17, color: colors.foreground, ...font },
  });
});

export function Note({
  children,
  testID,
  attention = false,
}: {
  readonly children: string;
  readonly testID?: string;
  /** Red, for something the person has to act on. */
  readonly attention?: boolean;
}): ReactNode {
  const styles = useThemedStyles(partStyles);
  return (
    <Text testID={testID} style={[styles.note, attention && styles.noteAttention]}>
      {children}
    </Text>
  );
}

export function PageTitle({
  title,
  lead,
}: {
  readonly title: string;
  readonly lead?: string | undefined;
}): ReactNode {
  const styles = useThemedStyles(partStyles);
  return (
    <>
      <Text role="heading" style={styles.title}>
        {title}
      </Text>
      {lead === undefined ? null : <Text style={styles.lead}>{lead}</Text>}
    </>
  );
}

export function ValueText({ children }: { readonly children: string }): ReactNode {
  return <Text style={useThemedStyles(partStyles).value}>{children}</Text>;
}

export function Actions({ children }: { readonly children: ReactNode }): ReactNode {
  return <View style={useThemedStyles(partStyles).actions}>{children}</View>;
}

/** The system the app runs on; the texts name its own settings. */
export function platformOf(): "ios" | "android" {
  return Platform.OS === "android" ? "android" : "ios";
}

export function Step({
  number,
  title,
  text,
}: {
  readonly number: number;
  readonly title: string;
  readonly text?: string | undefined;
}): ReactNode {
  const styles = useThemedStyles(partStyles);
  return (
    <View
      style={styles.step}
      accessible
      accessibilityLabel={text === undefined ? title : `${title}. ${text}`}
    >
      <Text style={styles.stepNumber}>{`${number}.`}</Text>
      <View style={styles.stepBody}>
        <Text style={styles.stepTitle}>{title}</Text>
        {text === undefined ? null : <Text style={styles.stepText}>{text}</Text>}
      </View>
    </View>
  );
}

/** The app's one switch: the system one where the binding brings it. */
export function SwitchControl({
  label,
  value,
  disabled,
  testID,
  onChange,
}: {
  readonly label: string;
  readonly value: boolean;
  readonly disabled: boolean;
  readonly testID: string;
  readonly onChange: (next: boolean) => void;
}): ReactNode {
  const theme = useNativeTheme();
  const { Switch: SystemSwitch } = useSystemControls();
  return SystemSwitch !== undefined ? (
    <SystemSwitch
      id={testID}
      accessibilityLabel={label}
      value={value}
      onChange={onChange}
      disabled={disabled}
    />
  ) : (
    <Switch
      testID={`${testID}-switch`}
      accessibilityLabel={label}
      value={value}
      onValueChange={onChange}
      disabled={disabled}
      trackColor={{ false: theme.borderStrong, true: theme.primary }}
      thumbColor={Platform.OS === "android" ? theme.primaryForeground : undefined}
    />
  );
}

/** A row with a switch at its end; the description sits under the label. */
export function SwitchRow({
  label,
  description,
  value,
  disabled,
  ruled,
  testID,
  onChange,
}: {
  readonly label: string;
  readonly description?: string | undefined;
  readonly value: boolean;
  readonly disabled: boolean;
  readonly ruled: boolean;
  readonly testID: string;
  readonly onChange: (next: boolean) => void;
}): ReactNode {
  return (
    <Row
      testID={testID}
      label={label}
      hint={description}
      ruled={ruled}
      chevron={false}
      holdsControl
      trailing={
        <SwitchControl
          label={label}
          value={value}
          disabled={disabled}
          testID={testID}
          onChange={onChange}
        />
      }
      onPress={() => {
        if (!disabled) onChange(!value);
      }}
    />
  );
}

/** Names the open subpage in the header; the header's back arrow (and the swipe) closes the subpage instead of leaving the screen. */
export function useSubpageHeader(title: string | undefined): void {
  const header = useContext(ScreenHeaderContext);
  const setTitleRef = useRef(header?.setTitle);
  setTitleRef.current = header?.setTitle;
  const initialTitle = useRef(header?.title);
  const shown = useRef(false);
  useEffect(() => {
    if (title === undefined && !shown.current) return;
    shown.current = title !== undefined;
    setTitleRef.current?.(title ?? initialTitle.current ?? "");
  }, [title]);
}

export function SubpageBackGuard({ onBack }: { readonly onBack: () => void }): ReactNode {
  return <AccountSubpageBackGuard onBack={onBack} />;
}

export type StateTone = "ok" | "warn" | "bad";

/** One device in a list: name, a quiet line, the state in colour, then what to do or the last test; the red text at the end signs it out. */
export function DeviceBlock({
  name,
  lines,
  state,
  stateTone,
  hint,
  action,
  signOut,
  ruled,
  testID,
}: {
  readonly name: string;
  /** Quiet lines between the name and the state. */
  readonly lines: readonly string[];
  readonly state?: string | undefined;
  readonly stateTone: StateTone;
  /** Quiet lines under the state: the way to switch on, or the last test. */
  readonly hint?: readonly string[];
  readonly action?: ReactNode;
  readonly signOut?: { readonly label: string; readonly onPress: () => void } | undefined;
  readonly ruled: boolean;
  readonly testID: string;
}): ReactNode {
  const styles = useThemedStyles(partStyles);
  return (
    <View testID={testID}>
      {ruled ? <RowRule /> : null}
      <View style={styles.deviceRow}>
        <View style={styles.deviceText}>
          <Text style={styles.deviceName}>{name}</Text>
          {lines.map((line) => (
            <Text key={line} style={styles.meta}>
              {line}
            </Text>
          ))}
          {state === undefined ? null : (
            <Text style={[styles.state, styles[stateTone]]}>{state}</Text>
          )}
          {(hint ?? []).map((line) => (
            <Text key={line} style={styles.meta}>
              {line}
            </Text>
          ))}
          {action}
        </View>
        {signOut === undefined ? null : (
          <Pressable
            role="button"
            testID={`${testID}-sign-out`}
            accessibilityLabel={`${signOut.label}: ${name}`}
            onPress={signOut.onPress}
            hitSlop={8}
          >
            <Text style={styles.signOut}>{signOut.label}</Text>
          </Pressable>
        )}
      </View>
    </View>
  );
}

/** A line of a list that does nothing when touched: read as one text by screen readers, not as a button. */
export function PlainLine({
  name,
  subtitle,
  ruled,
  testID,
}: {
  readonly name: string;
  readonly subtitle: string;
  readonly ruled: boolean;
  readonly testID: string;
}): ReactNode {
  const styles = useThemedStyles(partStyles);
  return (
    <View
      testID={testID}
      style={styles.deviceBlock}
      accessible
      accessibilityLabel={subtitle === "" ? name : `${name}. ${subtitle}`}
    >
      {ruled ? <RowRule /> : null}
      <Text style={styles.deviceName}>{name}</Text>
      {subtitle === "" ? null : <Text style={styles.meta}>{subtitle}</Text>}
    </View>
  );
}
