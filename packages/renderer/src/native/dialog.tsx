import { type ReactNode, useEffect, useRef } from "react";
import { Alert, Platform } from "react-native";
import { useTranslation } from "../i18n.tsx";
import type { DialogProps } from "../primitives.tsx";
import { type AndroidDialogButton, showAndroidDialog } from "./android-dialog.tsx";
import { untilLocked } from "./app-lock.tsx";
import { showNativeConfirm } from "./confirm.ts";
import { SheetDialog } from "./dialog-sheet.tsx";
import { isRenderedNode } from "./layout-helpers.tsx";
import { failureTextOf } from "./row-actions.ts";
import { useNativeToast } from "./toast.tsx";

function SystemAlertDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  cancelLabel,
  hideCancel = false,
  variant = "default",
  typeToConfirm,
  onConfirm,
}: DialogProps): ReactNode {
  const t = useTranslation();
  const toast = useNativeToast();

  // The system prompt is already gone after a tap, so the dialog closes on failure too.
  const confirm = async (): Promise<void> => {
    try {
      await onConfirm();
    } catch (error) {
      toast({
        intent: "error",
        title: t("kumiko.rowAction.failed"),
        description: failureTextOf(error, t),
      });
    } finally {
      onOpenChange(false);
    }
  };
  const present = (): void => {
    // A wrong word keeps the dialog open: the prompt asks again and only a right one reaches `confirm`.
    if (typeToConfirm !== undefined) {
      showNativeConfirm(
        {
          title,
          message: description,
          confirmLabel: confirmLabel ?? t("kumiko.dialog.confirm"),
          cancelLabel,
          destructive: variant === "danger",
          typeToConfirm,
          onConfirm: () => void confirm(),
          onCancel: () => onOpenChange(false),
        },
        t,
      );
      return;
    }
    const cancelButtons: AndroidDialogButton[] = hideCancel
      ? []
      : [
          {
            text: cancelLabel ?? t("kumiko.dialog.cancel"),
            style: "cancel",
            onPress: () => onOpenChange(false),
          },
        ];
    const buttons: AndroidDialogButton[] = [
      ...cancelButtons,
      {
        text: confirmLabel ?? t("kumiko.dialog.confirm"),
        style: variant === "danger" ? "destructive" : "default",
        onPress: untilLocked(
          () => void confirm(),
          () => onOpenChange(false),
        ),
      },
    ];
    // A dialog without cancel must not close by a tap outside, which the Material dialog allows.
    if (Platform.OS === "android" && !hideCancel) {
      showAndroidDialog({ title, message: description, buttons });
      return;
    }
    Alert.alert(title, description, buttons, {
      cancelable: !hideCancel,
      onDismiss: () => onOpenChange(false),
    });
  };

  const latestPresent = useRef(present);
  useEffect(() => {
    latestPresent.current = present;
  });
  const presented = useRef(false);
  useEffect(() => {
    if (!open) {
      presented.current = false;
      return;
    }
    if (presented.current) return;
    presented.current = true;
    latestPresent.current();
  }, [open]);
  return null;
}

export function NativeDialog(props: DialogProps): ReactNode {
  if (isRenderedNode(props.children)) {
    return <SheetDialog {...props} />;
  }
  return <SystemAlertDialog {...props} />;
}
