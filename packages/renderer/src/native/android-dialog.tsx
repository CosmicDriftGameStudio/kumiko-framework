import { type ReactNode, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Alert, Modal, Pressable, StyleSheet, Text, View } from "react-native";
import { AndroidOutlinedField, OutlineAwareTextInput } from "./android-outlined-field.tsx";
import { type ChoiceOption, SelectionMarker } from "./choice-list.tsx";
import type { FieldChrome } from "./field-context.ts";
import { fontFamilyStyle } from "./palette.ts";
import { createThemedStyles, useNativeTheme, useThemedStyles } from "./theme.tsx";

const DIALOG_RADIUS = 28;
const DIALOG_PADDING = 24;
const SCRIM_COLOR = "rgba(0,0,0,0.32)";

export type AndroidDialogButton = {
  readonly text: string;
  readonly style?: "default" | "cancel" | "destructive";
  readonly onPress?: () => void;
};

/** A text field in the dialog: every button but the cancel one stays locked until the typed text equals `expected`. */
export type AndroidDialogInput = {
  readonly label: string;
  readonly expected: string;
};

export type AndroidDialogSpec = {
  readonly title: string;
  readonly message?: string | undefined;
  readonly buttons: readonly AndroidDialogButton[];
  readonly input?: AndroidDialogInput | undefined;
};

export function isDialogInputSatisfied(
  input: AndroidDialogInput | undefined,
  typed: string,
): boolean {
  return input === undefined || (input.expected !== "" && typed === input.expected);
}

const dialogStyles = createThemedStyles((colors) => {
  const font = fontFamilyStyle(colors.fontFamily);
  return StyleSheet.create({
    scrim: {
      flex: 1,
      backgroundColor: SCRIM_COLOR,
      alignItems: "center",
      justifyContent: "center",
      paddingHorizontal: DIALOG_PADDING,
      paddingVertical: DIALOG_PADDING,
    },
    surface: {
      width: "100%",
      maxWidth: 560,
      backgroundColor: colors.card,
      borderRadius: DIALOG_RADIUS,
      padding: DIALOG_PADDING,
    },
    title: {
      fontSize: 24,
      lineHeight: 32,
      color: colors.foreground,
      ...fontFamilyStyle(colors.headingFontFamily ?? colors.fontFamily),
    },
    message: {
      marginTop: 16,
      fontSize: 14,
      lineHeight: 20,
      color: colors.mutedForeground,
      ...font,
    },
    body: { marginTop: 16 },
    buttons: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "flex-end",
      flexWrap: "wrap",
      gap: 8,
      marginTop: 24,
    },
    button: {
      minHeight: 40,
      justifyContent: "center",
      paddingHorizontal: 12,
      borderRadius: 20,
    },
    buttonLabel: { fontSize: 14, fontWeight: "500", color: colors.primary, ...font },
    buttonLabelDestructive: { color: colors.destructive },
    option: { flexDirection: "row", alignItems: "center", gap: 16, minHeight: 48 },
    optionDim: { opacity: 0.5 },
    inputText: { flex: 1, fontSize: 16, color: colors.foreground, ...font },
    buttonLocked: { opacity: 0.38 },
    optionLabel: { flex: 1, fontSize: 16, color: colors.foreground, ...font },
  });
});

function DialogFrame({
  visible,
  onCancel,
  title,
  message,
  body,
  children,
}: {
  readonly visible: boolean;
  readonly onCancel: () => void;
  readonly title: string;
  readonly message?: string | undefined;
  readonly body?: ReactNode;
  readonly children?: ReactNode;
}): ReactNode {
  const styles = useThemedStyles(dialogStyles);
  return (
    <Modal
      transparent
      statusBarTranslucent
      navigationBarTranslucent
      visible={visible}
      animationType="fade"
      onRequestClose={onCancel}
    >
      <Pressable style={styles.scrim} testID="android-dialog-scrim" onPress={onCancel}>
        {/* Swallows taps inside the surface so only the scrim cancels. */}
        <Pressable style={styles.surface} testID="android-dialog" accessible={false}>
          <Text role="heading" style={styles.title}>
            {title}
          </Text>
          {message === undefined ? null : <Text style={styles.message}>{message}</Text>}
          {body === undefined ? null : <View style={styles.body}>{body}</View>}
          {children}
        </Pressable>
      </Pressable>
    </Modal>
  );
}

function DialogTextButton({
  button,
  onPress,
  locked = false,
}: {
  readonly button: AndroidDialogButton;
  readonly onPress: () => void;
  readonly locked?: boolean;
}): ReactNode {
  const styles = useThemedStyles(dialogStyles);
  return (
    <Pressable
      role="button"
      accessibilityLabel={button.text}
      accessibilityState={{ disabled: locked }}
      disabled={locked}
      onPress={onPress}
      style={[styles.button, locked ? styles.buttonLocked : undefined]}
    >
      <Text
        style={[
          styles.buttonLabel,
          button.style === "destructive" ? styles.buttonLabelDestructive : undefined,
        ]}
      >
        {button.text}
      </Text>
    </Pressable>
  );
}

type DialogState = {
  readonly spec: AndroidDialogSpec | undefined;
  readonly open: boolean;
  readonly hosts: readonly symbol[];
  /** Counts the openings, so a reopened dialog starts with an empty text field. */
  readonly opening: number;
};

let dialogState: DialogState = { spec: undefined, open: false, hosts: [], opening: 0 };
const dialogListeners = new Set<() => void>();

function updateDialogState(next: DialogState): void {
  dialogState = next;
  for (const listener of dialogListeners) listener();
}

function subscribeToDialog(listener: () => void): () => void {
  dialogListeners.add(listener);
  return () => dialogListeners.delete(listener);
}

function readDialogState(): DialogState {
  return dialogState;
}

function closeDialog(): void {
  updateDialogState({ ...dialogState, open: false });
}

/** Opens the Material 3 dialog; without a mounted `AndroidDialogHost` the system alert stands in. */
export function showAndroidDialog(spec: AndroidDialogSpec): void {
  if (dialogState.hosts.length === 0) {
    // Without a field to type into, only the way out may stand: the action must never run unasked.
    const offered =
      spec.input === undefined
        ? spec.buttons
        : spec.buttons.filter((button) => button.style === "cancel");
    Alert.alert(
      spec.title,
      spec.message,
      offered.map((button) => ({
        text: button.text,
        ...(button.style !== undefined && { style: button.style }),
        ...(button.onPress !== undefined && { onPress: button.onPress }),
      })),
      { cancelable: true },
    );
    return;
  }
  updateDialogState({ ...dialogState, spec, open: true, opening: dialogState.opening + 1 });
}

/** Renders the dialog `showAndroidDialog` opens; with several hosts mounted, the newest one shows it. */
export function AndroidDialogHost(): ReactNode {
  const id = useRef(Symbol("android-dialog-host"));
  useEffect(() => {
    const host = id.current;
    updateDialogState({ ...dialogState, hosts: [...dialogState.hosts, host] });
    return () => {
      const hosts = dialogState.hosts.filter((candidate) => candidate !== host);
      // No host left: an open dialog would pop up again in the next one.
      updateDialogState(
        hosts.length === 0
          ? { spec: undefined, open: false, hosts, opening: dialogState.opening }
          : { ...dialogState, hosts },
      );
    };
  }, []);
  const state = useSyncExternalStore(subscribeToDialog, readDialogState, readDialogState);
  const { spec } = state;
  if (spec === undefined || state.hosts.at(-1) !== id.current) return null;
  return <HostedDialog key={state.opening} spec={spec} open={state.open} />;
}

function DialogInputField({
  input,
  typed,
  onTypedChange,
}: {
  readonly input: AndroidDialogInput;
  readonly typed: string;
  readonly onTypedChange: (value: string) => void;
}): ReactNode {
  const styles = useThemedStyles(dialogStyles);
  const colors = useNativeTheme();
  const chrome: FieldChrome = {
    shape: "line",
    label: input.label,
    labelId: "android-dialog-input",
    required: false,
    hasError: false,
    outlined: true,
  };
  return (
    <AndroidOutlinedField chrome={chrome} filled={typed !== ""}>
      <OutlineAwareTextInput
        testID="android-dialog-input"
        nativeID={chrome.labelId}
        accessibilityLabel={input.label}
        value={typed}
        onChangeText={onTypedChange}
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="off"
        selectionColor={colors.primary}
        style={styles.inputText}
      />
    </AndroidOutlinedField>
  );
}

function HostedDialog({
  spec,
  open,
}: {
  readonly spec: AndroidDialogSpec;
  readonly open: boolean;
}): ReactNode {
  const styles = useThemedStyles(dialogStyles);
  const [typed, setTyped] = useState("");
  const satisfied = isDialogInputSatisfied(spec.input, typed);
  const press = (button: AndroidDialogButton): void => {
    if (button.style !== "cancel" && !satisfied) return;
    closeDialog();
    button.onPress?.();
  };
  const cancel = (): void => {
    const cancelButton = spec.buttons.find((button) => button.style === "cancel");
    if (cancelButton === undefined) closeDialog();
    else press(cancelButton);
  };
  return (
    <DialogFrame
      visible={open}
      onCancel={cancel}
      title={spec.title}
      message={spec.message}
      body={
        spec.input === undefined ? undefined : (
          <DialogInputField input={spec.input} typed={typed} onTypedChange={setTyped} />
        )
      }
    >
      <View style={styles.buttons}>
        {spec.buttons.map((button) => (
          <DialogTextButton
            key={button.text}
            button={button}
            locked={button.style !== "cancel" && !satisfied}
            onPress={() => press(button)}
          />
        ))}
      </View>
    </DialogFrame>
  );
}

/** A few options as radio rows in a dialog; a tap picks and closes. */
export function AndroidChoiceDialog({
  visible,
  title,
  options,
  isSelected,
  onPick,
  onClose,
}: {
  readonly visible: boolean;
  readonly title: string;
  readonly options: readonly ChoiceOption[];
  readonly isSelected: (option: ChoiceOption) => boolean;
  readonly onPick: (option: ChoiceOption) => void;
  readonly onClose: () => void;
}): ReactNode {
  const styles = useThemedStyles(dialogStyles);
  return (
    <DialogFrame
      visible={visible}
      onCancel={onClose}
      title={title}
      body={options.map((option) => {
        const selected = isSelected(option);
        const blocked = option.disabled === true;
        return (
          <Pressable
            key={option.value}
            role="option"
            aria-selected={selected}
            accessibilityState={{ disabled: blocked, selected }}
            disabled={blocked}
            onPress={() => onPick(option)}
            style={[styles.option, blocked ? styles.optionDim : undefined]}
          >
            <SelectionMarker kind="radio" selected={selected} />
            <Text style={styles.optionLabel}>{option.label}</Text>
          </Pressable>
        );
      })}
    />
  );
}
