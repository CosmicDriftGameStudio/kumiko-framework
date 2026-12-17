import { Linking, Platform } from "react-native";

// iOS 16 and later open the app's notification page straight away; the general entry only lands on
// the start list of the Settings app. Android keeps the app's settings page: the notification page
// needs the app's package name, which only a native module knows.
const IOS_NOTIFICATION_SETTINGS_URL = "app-settings:notifications";

export function openAppNotificationSettings(): void {
  const fallback = () => void Linking.openSettings();
  if (Platform.OS !== "ios") {
    fallback();
    return;
  }
  Linking.openURL(IOS_NOTIFICATION_SETTINGS_URL).catch(fallback);
}
