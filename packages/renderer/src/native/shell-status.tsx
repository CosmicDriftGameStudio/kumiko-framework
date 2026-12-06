import type { ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import type { AppSchema } from "../app/feature-schema.ts";
import { useTranslation } from "../index.ts";
import { shellStyles } from "./shell-styles.ts";
import { useThemedStyles } from "./theme.tsx";

export type SchemaState =
  | { readonly kind: "loading" }
  | { readonly kind: "failed" }
  | { readonly kind: "unauthorized" }
  | { readonly kind: "loaded"; readonly app: AppSchema };

function StatusMessage({
  text,
  onRetry,
  onSignOut,
}: {
  readonly text: string;
  readonly onRetry?: () => void;
  readonly onSignOut?: () => void;
}): ReactNode {
  const styles = useThemedStyles(shellStyles);
  const t = useTranslation();
  return (
    <View style={styles.center} testID="shell-status">
      <Text style={styles.message}>{text}</Text>
      {onRetry === undefined ? null : (
        <Pressable role="button" testID="schema-retry" style={styles.retry} onPress={onRetry}>
          <Text style={styles.retryLabel}>{t("kumiko.native.reload")}</Text>
        </Pressable>
      )}
      {onSignOut === undefined ? null : (
        <Pressable role="button" testID="status-sign-out" style={styles.retry} onPress={onSignOut}>
          <Text style={styles.retryLabel}>{t("kumiko.native.signOut")}</Text>
        </Pressable>
      )}
    </View>
  );
}

export function SchemaStatus({
  state,
  onRetry,
  onSignOut,
}: {
  readonly state: Exclude<SchemaState, { kind: "loaded" }>;
  readonly onRetry: () => void;
  /** Without it a refused account could only be left by restarting the app. */
  readonly onSignOut: () => void;
}): ReactNode {
  const t = useTranslation();
  switch (state.kind) {
    case "loading":
      return <StatusMessage text={t("kumiko.native.loading")} />;
    case "unauthorized":
      return <StatusMessage text={t("kumiko.native.unauthorized")} onSignOut={onSignOut} />;
    case "failed":
      return (
        <StatusMessage
          text={t("kumiko.native.loadFailed")}
          onRetry={onRetry}
          onSignOut={onSignOut}
        />
      );
  }
}
