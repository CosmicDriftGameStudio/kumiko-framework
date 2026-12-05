import { KumikoNativeApp, NativeThemeProvider } from "@cosmicdrift/kumiko-renderer/native";
import { type ReactNode, useSyncExternalStore } from "react";
import { StyleSheet, Text, View } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { SERVER_URL, THEME } from "./src/config.ts";
import { logGapLine } from "./src/gap-log.ts";
import { LoginPage } from "./src/login-page.tsx";
import { getSession, setSession, subscribeSession } from "./src/session.ts";

const styles = StyleSheet.create({
  fill: { flex: 1 },
  center: { flex: 1, alignItems: "center", justifyContent: "center", padding: 24 },
});

const getToken = (): string | undefined => getSession()?.token;
const endSession = (): void => setSession(undefined);

function Shell({ serverUrl }: { readonly serverUrl: string }): ReactNode {
  const session = useSyncExternalStore(subscribeSession, getSession);
  if (session === undefined) return <LoginPage serverUrl={serverUrl} />;
  return (
    <View style={styles.fill}>
      <KumikoNativeApp
        // A new token means a new user: remount so nothing of the previous session lingers.
        key={session.token}
        serverUrl={serverUrl}
        getToken={getToken}
        user={session.user}
        theme={THEME}
        onSessionEnded={endSession}
        onGapLine={logGapLine}
      />
    </View>
  );
}

export function App(): ReactNode {
  return (
    <SafeAreaProvider>
      <NativeThemeProvider theme={THEME}>
        {SERVER_URL === undefined ? (
          <View style={styles.center}>
            <Text testID="server-missing">EXPO_PUBLIC_KUMIKO_SERVER ist nicht gesetzt.</Text>
          </View>
        ) : (
          <Shell serverUrl={SERVER_URL} />
        )}
      </NativeThemeProvider>
    </SafeAreaProvider>
  );
}
