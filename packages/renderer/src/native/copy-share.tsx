import { type ReactNode, useEffect, useState } from "react";
import { Linking, Pressable, Share, StyleSheet, Text } from "react-native";
import type { CopyButtonProps, ShareButtonProps } from "../primitives-share-types.ts";
import { buildWhatsAppShareUrl } from "../share-links.ts";
import { NativeButton } from "./button.tsx";
import { fontFamilyStyle } from "./palette.ts";
import { useSystemControls } from "./system-controls.ts";
import { ControlSymbol } from "./system-symbol.tsx";
import { createThemedStyles, useNativeTheme, useThemedStyles } from "./theme.tsx";

const COPIED_FEEDBACK_MS = 2000;
const MIN_TAP_SIZE = 44;

const copyStyles = createThemedStyles((colors) =>
  StyleSheet.create({
    textButton: {
      alignSelf: "flex-start",
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      minHeight: MIN_TAP_SIZE,
    },
    textLabel: { fontSize: 17, color: colors.primary, ...fontFamilyStyle(colors.fontFamily) },
    iconButton: {
      width: MIN_TAP_SIZE,
      height: MIN_TAP_SIZE,
      alignItems: "center",
      justifyContent: "center",
    },
  }),
);

type CopyAction = {
  readonly copied: boolean;
  readonly copy: () => Promise<void>;
};

/** Undefined where the app binding has no clipboard. */
function useCopyAction(text: string, onCopied?: () => void): CopyAction | undefined {
  const { copyText, haptic } = useSystemControls();
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), COPIED_FEEDBACK_MS);
    return () => clearTimeout(timer);
  }, [copied]);

  if (copyText === undefined) return undefined;
  return {
    copied,
    copy: async () => {
      try {
        await copyText(text);
      } catch {
        return;
      }
      haptic?.("success");
      setCopied(true);
      onCopied?.();
    },
  };
}

/** A bare symbol button for a copyable value in its row. */
export function CopyIconButton({
  text,
  label,
  copiedLabel,
  testId,
  onCopied,
}: Pick<CopyButtonProps, "text" | "label" | "copiedLabel" | "testId" | "onCopied">): ReactNode {
  const styles = useThemedStyles(copyStyles);
  const colors = useNativeTheme();
  const action = useCopyAction(text, onCopied);
  if (action === undefined) return null;
  return (
    <Pressable
      role="button"
      accessibilityRole="button"
      accessibilityLabel={action.copied ? copiedLabel : label}
      testID={testId}
      onPress={action.copy}
      style={styles.iconButton}
    >
      <ControlSymbol name={action.copied ? "check" : "copy"} size={20} color={colors.primary} />
    </Pressable>
  );
}

export function NativeCopyButton({
  text,
  label,
  copiedLabel,
  testId,
  onCopied,
}: CopyButtonProps): ReactNode {
  const styles = useThemedStyles(copyStyles);
  const colors = useNativeTheme();
  const action = useCopyAction(text, onCopied);
  if (action === undefined) return null;
  const shownLabel = action.copied ? copiedLabel : label;
  return (
    <Pressable
      role="button"
      accessibilityRole="button"
      accessibilityLabel={shownLabel}
      testID={testId}
      onPress={action.copy}
      style={styles.textButton}
    >
      <ControlSymbol name={action.copied ? "check" : "copy"} size={17} color={colors.primary} />
      <Text style={styles.textLabel}>{shownLabel}</Text>
    </Pressable>
  );
}

export function NativeShareButton(props: ShareButtonProps): ReactNode {
  const { text, label, variant = "secondary", testId } = props;
  const share = async (): Promise<void> => {
    try {
      if (props.target === "whatsapp") {
        await Linking.openURL(buildWhatsAppShareUrl(text, props.phone));
        return;
      }
      await Share.share({
        message: text,
        ...(props.title !== undefined && { title: props.title }),
        ...(props.url !== undefined && { url: props.url }),
      });
    } catch {
      // The user closed the sheet, or no app handles the link: nothing to report.
    }
  };
  return (
    <NativeButton variant={variant} {...(testId !== undefined && { testId })} onClick={share}>
      {label}
    </NativeButton>
  );
}
