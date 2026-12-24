import { type ReactNode, useEffect, useRef, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { useTranslation } from "../i18n.tsx";
import type { DialogProps } from "../primitives.tsx";
import { NativeBanner } from "./banner.tsx";
import { NativeButton } from "./button.tsx";
import { fontFamilyStyle } from "./palette.ts";
import { failureTextOf } from "./row-actions.ts";
import { NativeSheet, SheetTextInput } from "./sheet.tsx";
import { createThemedStyles, useThemedStyles } from "./theme.tsx";

const dialogSheetStyles = createThemedStyles((colors) => {
  const font = fontFamilyStyle(colors.fontFamily);
  return StyleSheet.create({
    description: { fontSize: 15, color: colors.mutedForeground, ...font },
    typeLabel: { fontSize: 15, color: colors.foreground, ...font },
    typeField: { gap: 6 },
    buttons: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 8,
    },
    buttonsSolo: { justifyContent: "flex-end" },
  });
});

function TypeToConfirmField({
  expected,
  typed,
  onTypedChange,
}: {
  readonly expected: string;
  readonly typed: string;
  readonly onTypedChange: (value: string) => void;
}): ReactNode {
  const styles = useThemedStyles(dialogSheetStyles);
  const t = useTranslation();
  const label = t("kumiko.dialog.typeToConfirm", { value: expected });
  return (
    <View style={styles.typeField}>
      <Text style={styles.typeLabel}>{label}</Text>
      <SheetTextInput value={typed} onChangeText={onTypedChange} accessibilityLabel={label} />
    </View>
  );
}

function useTypeToConfirm(open: boolean, expected: string | undefined) {
  const [typed, setTyped] = useState("");
  useEffect(() => {
    if (!open) setTyped("");
  }, [open]);
  const confirmLocked = expected !== undefined && (expected === "" || typed !== expected);
  return { typed, setTyped, confirmLocked };
}

// The ref blocks a second tap before the loading state has rendered.
// A failure shows inside the sheet: a toast would sit under the modal.
function useConfirmRun({
  open,
  onConfirm,
  onOpenChange,
}: Pick<DialogProps, "open" | "onConfirm" | "onOpenChange">) {
  const t = useTranslation();
  const [loading, setLoading] = useState(false);
  const [failure, setFailure] = useState<string | undefined>(undefined);
  const running = useRef(false);
  useEffect(() => {
    if (!open) setFailure(undefined);
  }, [open]);
  const run = async (): Promise<void> => {
    if (running.current) return;
    running.current = true;
    setLoading(true);
    setFailure(undefined);
    try {
      await onConfirm();
      onOpenChange(false);
    } catch (error) {
      setFailure(failureTextOf(error, t));
    } finally {
      running.current = false;
      setLoading(false);
    }
  };
  return { loading, failure, run };
}

export function SheetDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  cancelLabel,
  hideCancel = false,
  variant = "default",
  onConfirm,
  typeToConfirm,
  confirmDisabled = false,
  children,
  testId,
}: DialogProps): ReactNode {
  const styles = useThemedStyles(dialogSheetStyles);
  const t = useTranslation();
  const { typed, setTyped, confirmLocked } = useTypeToConfirm(open, typeToConfirm);
  const { loading, failure, run } = useConfirmRun({ open, onConfirm, onOpenChange });
  const close = (): void => {
    if (!loading) onOpenChange(false);
  };
  const footer = (
    <View style={[styles.buttons, hideCancel ? styles.buttonsSolo : undefined]}>
      {hideCancel ? null : (
        <NativeButton
          variant="secondary"
          disabled={loading}
          onClick={close}
          testId={testId === undefined ? undefined : `${testId}-cancel`}
        >
          {cancelLabel ?? t("kumiko.dialog.cancel")}
        </NativeButton>
      )}
      <NativeButton
        variant={variant === "danger" ? "danger" : "primary"}
        loading={loading}
        disabled={confirmLocked || confirmDisabled}
        onClick={() => void run()}
        testId={testId === undefined ? undefined : `${testId}-confirm`}
      >
        {confirmLabel ?? t("kumiko.dialog.confirm")}
      </NativeButton>
    </View>
  );
  return (
    <NativeSheet visible={open} title={title} onClose={close} footer={footer} testID={testId}>
      {failure === undefined ? null : (
        <NativeBanner variant="error" title={t("kumiko.rowAction.failed")}>
          {failure}
        </NativeBanner>
      )}
      {description === undefined ? null : <Text style={styles.description}>{description}</Text>}
      {children}
      {typeToConfirm === undefined ? null : (
        <TypeToConfirmField expected={typeToConfirm} typed={typed} onTypedChange={setTyped} />
      )}
    </NativeSheet>
  );
}
