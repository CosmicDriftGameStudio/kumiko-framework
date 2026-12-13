import { type ComponentType, createElement, type ReactNode, useContext } from "react";
import { Linking, ScrollView, StyleSheet } from "react-native";
import { useTranslation } from "../i18n.tsx";
import { ActiveWorkspaceContext } from "./account-context.ts";
import { NativeButton } from "./button.tsx";
import { webAddressOf } from "./custom-screen-web.ts";
import { EmptyStateLayout } from "./empty-state.tsx";
import { ReportGap } from "./placeholders.tsx";

const styles = StyleSheet.create({ page: { flexGrow: 1, justifyContent: "center" } });

function CustomScreenPlaceholderFrame({
  screenId,
  webBaseUrl,
  webOnly,
}: {
  readonly screenId: string;
  readonly webBaseUrl: string | undefined;
  readonly webOnly: boolean;
}): ReactNode {
  const workspaceId = useContext(ActiveWorkspaceContext);
  const webUrl =
    webBaseUrl === undefined ? undefined : webAddressOf({ webBaseUrl, workspaceId, screenId });
  const t = useTranslation();
  return (
    <ScrollView contentContainerStyle={styles.page} contentInsetAdjustmentBehavior="automatic">
      {webOnly ? null : <ReportGap name={`custom:${screenId}`} />}
      <EmptyStateLayout
        symbol="globe"
        title={t("kumiko.native.webOnly.title")}
        description={t("kumiko.native.webOnly.body")}
        testId={`placeholder-custom-${screenId}`}
      >
        {webUrl === undefined ? null : (
          <NativeButton
            variant="primary"
            testId={`open-in-web-${screenId}`}
            onClick={() => {
              Linking.openURL(webUrl).catch(() => {});
            }}
          >
            {t("kumiko.native.webOnly.open")}
          </NativeButton>
        )}
      </EmptyStateLayout>
    </ScrollView>
  );
}

/**
 * Stand-in for a hand-built (`custom`) screen without a native component; the button opens its address under
 * `webBaseUrl`. A screen declared `native: "web-only"` (`webOnly`) is meant to be like this and is no gap.
 */
export function createCustomScreenPlaceholder(
  screenId: string,
  webBaseUrl?: string,
  webOnly = false,
): ComponentType {
  const placeholder = (): ReactNode =>
    createElement(CustomScreenPlaceholderFrame, { screenId, webBaseUrl, webOnly });
  placeholder.displayName = `NativeCustomScreenPlaceholder(${screenId})`;
  return placeholder;
}
