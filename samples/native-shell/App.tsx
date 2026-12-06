import { localeDeClient } from "@cosmicdrift/kumiko-locale-de/web";
import { localeEsClient } from "@cosmicdrift/kumiko-locale-es/web";
import { localeFrClient } from "@cosmicdrift/kumiko-locale-fr/web";
import { localeItClient } from "@cosmicdrift/kumiko-locale-it/web";
import { KumikoNativeRoot } from "@cosmicdrift/kumiko-renderer/native";
import type { ReactNode } from "react";
import { StyleSheet, Text, View } from "react-native";
import { APP_NAME, APP_THEME, LOCALE, SERVER_URL } from "./src/config.ts";
import { logGapLine } from "./src/gap-log.ts";

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: "center", justifyContent: "center", padding: 24 },
});

const TRANSLATIONS = [
  localeDeClient().translations,
  localeEsClient().translations,
  localeFrClient().translations,
  localeItClient().translations,
];

export function App(): ReactNode {
  if (SERVER_URL === undefined) {
    return (
      <View style={styles.center}>
        <Text testID="server-missing">EXPO_PUBLIC_KUMIKO_SERVER ist nicht gesetzt.</Text>
      </View>
    );
  }
  return (
    <KumikoNativeRoot
      serverUrl={SERVER_URL}
      appName={APP_NAME}
      appTheme={APP_THEME}
      translations={TRANSLATIONS}
      onGapLine={logGapLine}
      {...(LOCALE !== undefined && { locale: LOCALE })}
    />
  );
}
