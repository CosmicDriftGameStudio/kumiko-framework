import type { ReactNode } from "react";
import { Linking, Pressable, StyleSheet, Text, View } from "react-native";
import { useTranslation } from "../index.ts";
import { fontFamilyStyle } from "./palette.ts";
import { useNativeTheme } from "./theme.tsx";

/** A legal or help page the app points to; `label` is a translation key or plain text. */
export type AppLink = {
  readonly label: string;
  readonly url: string;
};

const HTTPS_URL = /^https:\/\/\S+$/i;

/** Only https addresses are shown and opened; anything else (http, javascript:, tel:) is dropped. */
export function openableLinks(links: readonly AppLink[] | undefined): readonly AppLink[] {
  return (links ?? []).filter((link) => HTTPS_URL.test(link.url.trim()));
}

export function openAppLink(url: string): void {
  Linking.openURL(url.trim()).catch(() => {});
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", flexWrap: "wrap", justifyContent: "center", columnGap: 16 },
  link: { paddingVertical: 8 },
  label: { fontSize: 13 },
});

/** Small links under the sign-in. */
export function SignInLinks({ links }: { readonly links: readonly AppLink[] }): ReactNode {
  const t = useTranslation();
  const colors = useNativeTheme();
  if (links.length === 0) return null;
  return (
    <View style={styles.row} testID="app-links">
      {links.map((link, index) => (
        <Pressable
          key={link.url}
          role="link"
          testID={`app-link-${index}`}
          style={styles.link}
          onPress={() => openAppLink(link.url)}
        >
          <Text
            style={[
              styles.label,
              { color: colors.mutedForeground },
              fontFamilyStyle(colors.fontFamily),
            ]}
          >
            {t(link.label)}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}
