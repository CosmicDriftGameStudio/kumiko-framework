import type { ReactNode } from "react";
import { Linking, Pressable, StyleSheet } from "react-native";
import { parsePath, useOptionalNav } from "../app/nav.tsx";
import { isSafeHref } from "../headless/index.ts";
import type { LinkProps } from "../primitives.tsx";
import { useDeviceFileOpener } from "./file-rows.tsx";
import { useNativeFileServer } from "./file-server.ts";
import { asText } from "./layout-helpers.tsx";
import { fontFamilyStyle, radiusScale } from "./palette.ts";
import { ReportGap } from "./placeholders.tsx";
import { useSystemControls } from "./system-controls.ts";
import { createThemedStyles, useThemedStyles } from "./theme.tsx";

const linkStyles = createThemedStyles((colors) => {
  const font = fontFamilyStyle(colors.fontFamily);
  return StyleSheet.create({
    base: { minHeight: 44, justifyContent: "center", alignSelf: "flex-start" },
    button: {
      alignItems: "center",
      borderRadius: radiusScale(colors.radius).md,
      paddingHorizontal: 16,
      backgroundColor: colors.primary,
    },
    text: { fontSize: 15, color: colors.primary, ...font },
    muted: { fontSize: 14, color: colors.mutedForeground },
    buttonText: { fontWeight: "500", color: colors.primaryForeground },
  });
});

// A scheme in front of the first slash marks an address outside the app.
const EXTERNAL_HREF = /^[a-z][a-z0-9+.-]*:/i;

export function NativeLink({
  href,
  variant = "default",
  download,
  onPress,
  onFollow,
  copyOnFollow,
  opensFile,
  children,
  testId,
}: LinkProps): ReactNode {
  const styles = useThemedStyles(linkStyles);
  const nav = useOptionalNav();
  const fileServer = useNativeFileServer();
  const url = opensFile === undefined ? undefined : fileServer?.serverUrl(href);
  const opener = useDeviceFileOpener(
    opensFile && fileServer && url !== undefined
      ? { ...opensFile, url, headers: fileServer.headers() }
      : undefined,
  );
  const { copyText } = useSystemControls();
  const copy = async (): Promise<boolean> => {
    if (copyOnFollow === undefined || copyText === undefined) return false;
    try {
      await copyText(copyOnFollow);
      return true;
    } catch {
      return false;
    }
  };
  const press = (): void => {
    if (opensFile !== undefined) {
      opener?.open();
      return;
    }
    if (onPress !== undefined) {
      onPress();
      return;
    }
    if (!isSafeHref(href)) return;
    if (download !== undefined || EXTERNAL_HREF.test(href.trim())) {
      // No handler for the address: there is nothing the app could recover.
      // Copy first: switching to the other app may suspend this one.
      void copy().then((copied) => {
        Linking.openURL(href).catch(() => {});
        onFollow?.(copied);
      });
      return;
    }
    if (nav === undefined) return;
    const [pathWithQuery = ""] = href.split("#");
    const [path = "", query] = pathWithQuery.split("?");
    const route = parsePath(path, nav.route?.workspaceId !== undefined);
    if (route === undefined || route.screenId === "") return;
    const searchParams =
      query === undefined ? undefined : Object.fromEntries(new URLSearchParams(query));
    nav.navigate(route, searchParams === undefined ? undefined : { searchParams });
  };
  const textStyle = [
    styles.text,
    variant === "muted" ? styles.muted : undefined,
    variant === "button" ? styles.buttonText : undefined,
  ];
  const cannotOpen = opensFile !== undefined && opener === undefined;
  return (
    <Pressable
      role="link"
      onPress={press}
      disabled={cannotOpen}
      testID={testId}
      style={[styles.base, variant === "button" ? styles.button : undefined]}
    >
      {download === undefined ? null : <ReportGap name="Link download" />}
      {asText(children, textStyle)}
    </Pressable>
  );
}
