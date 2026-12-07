import { localeDeClient } from "@cosmicdrift/kumiko-locale-de/web";
import { localeEsClient } from "@cosmicdrift/kumiko-locale-es/web";
import { localeFrClient } from "@cosmicdrift/kumiko-locale-fr/web";
import { localeItClient } from "@cosmicdrift/kumiko-locale-it/web";
import { KumikoNativeRoot } from "@cosmicdrift/kumiko-renderer/native";
import { iosSystemControls } from "@cosmicdrift/kumiko-renderer/native-ios";
import type { ReactNode } from "react";
import { StyleSheet, Text, View } from "react-native";
import { deviceControls } from "./device-controls.ts";
import { APP_NAME, APP_THEME, LOCALE, SERVER_URL } from "./src/config.ts";
import { logGapLine } from "./src/gap-log.ts";
import { SystemSymbol } from "./src/symbol.tsx";

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: "center", justifyContent: "center", padding: 24 },
});

const SYSTEM_CONTROLS = { ...iosSystemControls, ...deviceControls, Symbol: SystemSymbol };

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
      systemControls={SYSTEM_CONTROLS}
      onGapLine={logGapLine}
      {...(LOCALE !== undefined && { locale: LOCALE })}
    />
  );
}
