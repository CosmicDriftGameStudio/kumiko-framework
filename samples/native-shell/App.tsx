import { channelPushClient } from "@cosmicdrift/kumiko-bundled-features/channel-push/web";
import { customFieldsClient } from "@cosmicdrift/kumiko-bundled-features/custom-fields/web";
import { localeDeClient } from "@cosmicdrift/kumiko-locale-de/web";
import { localeEsClient } from "@cosmicdrift/kumiko-locale-es/web";
import { localeFrClient } from "@cosmicdrift/kumiko-locale-fr/web";
import { localeItClient } from "@cosmicdrift/kumiko-locale-it/web";
import {
  type AccountEntry,
  createNotificationScreens,
  KumikoNativeRoot,
  NOTIFICATION_SETTINGS_SCREEN_ID,
  NotificationHomeNotice,
  useNotificationsHint,
} from "@cosmicdrift/kumiko-renderer/native";
import type { ReactNode } from "react";
import { Linking, StyleSheet, Text, View } from "react-native";
import { deviceControls } from "./device-controls.ts";
import { APP_NAME, APP_THEME, HAS_ALARMS, LOCALE, SERVER_URL } from "./src/config.ts";
import { logGapLine } from "./src/gap-log.ts";
import { SystemSymbol } from "./src/symbol.tsx";

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: "center", justifyContent: "center", padding: 24 },
});

const SYSTEM_CONTROLS = { ...deviceControls, Symbol: SystemSymbol };

// The renderer cannot import bundled features (they import it), so the shell hands in the framework's own sections.
const CUSTOM_FIELDS = customFieldsClient();

const CHANNEL_PUSH = channelPushClient({ appName: APP_NAME });

const NOTIFICATIONS_ENTRY_LABEL_KEY = "shell.account.notifications";

const LOCK_SCREEN_NOTE_KEY = "shell.notifications.lockScreenNote";

const SHELL_TRANSLATIONS = {
  en: {
    [NOTIFICATIONS_ENTRY_LABEL_KEY]: "Notifications",
    [LOCK_SCREEN_NOTE_KEY]: "Messages appear on the lock screen, even when the app is closed.",
  },
  de: {
    [NOTIFICATIONS_ENTRY_LABEL_KEY]: "Mitteilungen",
    [LOCK_SCREEN_NOTE_KEY]: "Mitteilungen erscheinen auch bei gesperrtem Bildschirm.",
  },
};

const NOTIFICATION_SCREENS = createNotificationScreens({
  appName: APP_NAME,
  hasAlarms: HAS_ALARMS,
  lockScreenNote: LOCK_SCREEN_NOTE_KEY,
  onRequestHelp: () => {
    void Linking.openURL("mailto:support@example.com").catch(() => undefined);
  },
});

const HomeNotice = (): ReactNode => <NotificationHomeNotice hasAlarms={HAS_ALARMS} />;

const useAccountHint = (): string | undefined => useNotificationsHint({ hasAlarms: HAS_ALARMS });

const ACCOUNT_ENTRIES: readonly AccountEntry[] = [
  {
    screenId: NOTIFICATION_SETTINGS_SCREEN_ID,
    label: NOTIFICATIONS_ENTRY_LABEL_KEY,
    useHint: useAccountHint,
  },
];

const TRANSLATIONS = [
  SHELL_TRANSLATIONS,
  ...(CHANNEL_PUSH.translations === undefined ? [] : [CHANNEL_PUSH.translations]),
  ...(CUSTOM_FIELDS.translations === undefined ? [] : [CUSTOM_FIELDS.translations]),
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
      customScreens={NOTIFICATION_SCREENS}
      accountEntries={ACCOUNT_ENTRIES}
      homeNotice={HomeNotice}
      extensionSections={CUSTOM_FIELDS.extensionSectionComponents}
      systemControls={SYSTEM_CONTROLS}
      onGapLine={logGapLine}
      accountActions={{ changePassword: true }}
      {...(LOCALE !== undefined && { locale: LOCALE })}
    />
  );
}
