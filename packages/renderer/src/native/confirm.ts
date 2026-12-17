import { Alert, Platform } from "react-native";
import { type AndroidDialogButton, showAndroidDialog } from "./android-dialog.tsx";
import { untilLocked } from "./app-lock.tsx";
import type { Translate } from "./data-table-text.ts";

export type NativeConfirmSpec = {
  readonly title: string;
  readonly message?: string | undefined;
  readonly confirmLabel: string;
  readonly cancelLabel?: string | undefined;
  readonly destructive: boolean;
  /** The word the user has to type before the action runs. */
  readonly typeToConfirm?: string | undefined;
  readonly onConfirm: () => void;
  readonly onCancel?: (() => void) | undefined;
};

// The iOS prompt capitalises the first letter and that cannot be switched off, so case never counts there.
function typedWordMatches(typed: string | undefined, expected: string): boolean {
  const word = expected.trim();
  return word !== "" && typed?.trim().toLowerCase() === word.toLowerCase();
}

function promptMessageOf(
  spec: NativeConfirmSpec,
  expected: string,
  mismatch: boolean,
  t: Translate,
): string {
  return [
    spec.message,
    mismatch ? t("kumiko.dialog.typeToConfirm.mismatch") : undefined,
    t("kumiko.dialog.typeToConfirm", { value: expected }),
  ]
    .filter((part): part is string => part !== undefined && part !== "")
    .join("\n\n");
}

function promptForWord(
  spec: NativeConfirmSpec,
  expected: string,
  t: Translate,
  retry: { readonly typed: string } | undefined,
  answer: (typed?: string) => void,
): void {
  Alert.prompt(
    spec.title,
    promptMessageOf(spec, expected, retry !== undefined, t),
    [
      {
        text: spec.cancelLabel ?? t("kumiko.dialog.cancel"),
        style: "cancel",
        onPress: () => spec.onCancel?.(),
      },
      {
        text: spec.confirmLabel,
        style: spec.destructive ? "destructive" : "default",
        onPress: answer,
      },
    ],
    "plain-text",
    retry?.typed ?? "",
  );
}

function showAndroidConfirm(spec: NativeConfirmSpec, t: Translate): void {
  const buttons: AndroidDialogButton[] = [
    {
      text: spec.cancelLabel ?? t("kumiko.dialog.cancel"),
      style: "cancel",
      ...(spec.onCancel !== undefined && { onPress: spec.onCancel }),
    },
    {
      text: spec.confirmLabel,
      style: spec.destructive ? "destructive" : "default",
      onPress: untilLocked(spec.onConfirm, spec.onCancel),
    },
  ];
  showAndroidDialog({
    title: spec.title,
    message: spec.message,
    buttons,
    ...(spec.typeToConfirm !== undefined && {
      input: {
        label: t("kumiko.dialog.typeToConfirm", { value: spec.typeToConfirm }),
        expected: spec.typeToConfirm,
      },
    }),
  });
}

/** The system's own question: an alert, or one with a text field where a word has to be typed. */
export function showNativeConfirm(spec: NativeConfirmSpec, t: Translate): void {
  if (Platform.OS === "android") {
    showAndroidConfirm(spec, t);
    return;
  }
  if (spec.typeToConfirm !== undefined) {
    const expected = spec.typeToConfirm;
    // One guard for the first prompt and every repeat, so a lock engaged in between still counts.
    const answer = untilLocked((typed?: string) => {
      if (typedWordMatches(typed, expected)) spec.onConfirm();
      else promptForWord(spec, expected, t, { typed: typed ?? "" }, answer);
    }, spec.onCancel);
    promptForWord(spec, expected, t, undefined, answer);
    return;
  }
  Alert.alert(spec.title, spec.message, [
    {
      text: spec.cancelLabel ?? t("kumiko.dialog.cancel"),
      style: "cancel",
      ...(spec.onCancel !== undefined && { onPress: spec.onCancel }),
    },
    {
      text: spec.confirmLabel,
      style: spec.destructive ? "destructive" : "default",
      onPress: untilLocked(spec.onConfirm, spec.onCancel),
    },
  ]);
}
