import type { ReactNode } from "react";
import { KeyboardAvoidingView, Platform, StyleSheet } from "react-native";

const styles = StyleSheet.create({ fill: { flex: 1 } });

/** Android draws edge to edge, so the window no longer shrinks for the keyboard: a page that fits the screen could not scroll its last field into view. iOS scroll views make the room themselves (`automaticallyAdjustKeyboardInsets`). */
export function KeyboardRoom({ children }: { readonly children: ReactNode }): ReactNode {
  if (Platform.OS !== "android") return children;
  return (
    <KeyboardAvoidingView testID="keyboard-room" behavior="padding" style={styles.fill}>
      {children}
    </KeyboardAvoidingView>
  );
}
