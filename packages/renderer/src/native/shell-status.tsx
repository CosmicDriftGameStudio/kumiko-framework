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
}: {
  readonly text: string;
  readonly onRetry?: () => void;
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
    </View>
  );
}

export function SchemaStatus({
  state,
  onRetry,
}: {
  readonly state: Exclude<SchemaState, { kind: "loaded" }>;
  readonly onRetry: () => void;
}): ReactNode {
  const t = useTranslation();
  switch (state.kind) {
    case "loading":
      return <StatusMessage text={t("kumiko.native.loading")} />;
    case "unauthorized":
      return <StatusMessage text={t("kumiko.native.unauthorized")} />;
    case "failed":
      return <StatusMessage text={t("kumiko.native.loadFailed")} onRetry={onRetry} />;
  }
}
