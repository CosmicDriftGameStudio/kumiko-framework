import type { ComponentType, ReactNode } from "react";
import {
  AppNameContext,
  HasAlarmsContext,
  LockScreenNoteContext,
  RequestHelpContext,
} from "./app-name.tsx";
import { MyDevicesScreen } from "./devices-screen.tsx";
import { MY_DEVICES_SCREEN_ID, NOTIFICATION_SETTINGS_SCREEN_ID } from "./model.ts";
import { NotificationSettingsScreen } from "./settings-screen.tsx";

/**
 * The two screens of the notification masks, ready for `customScreens`. The app names itself for the texts
 * and may add its own groups (e.g. "For the whole team") below the settings.
 */
export function createNotificationScreens(options?: {
  readonly appName?: string;
  readonly extraGroups?: ReactNode;
  /** The app has alarms: both screens then say "alarms" and the settings name per topic whether it rings. */
  readonly hasAlarms?: boolean;
  /** The sentence under the push switches about the lock screen; only the app can promise it. A text or a translation key; without it the settings say nothing. */
  readonly lockScreenNote?: string;
  /** Opens the app's way to ask for help; shown after a test alarm answered with "nothing arrived". Without it no help is offered. */
  readonly onRequestHelp?: () => void;
}): Readonly<Record<string, ComponentType>> {
  const wrap = (children: ReactNode): ReactNode => (
    <AppNameContext.Provider value={options?.appName}>
      <HasAlarmsContext.Provider value={options?.hasAlarms === true}>
        <RequestHelpContext.Provider value={options?.onRequestHelp}>
          <LockScreenNoteContext.Provider value={options?.lockScreenNote}>
            {children}
          </LockScreenNoteContext.Provider>
        </RequestHelpContext.Provider>
      </HasAlarmsContext.Provider>
    </AppNameContext.Provider>
  );
  return {
    [NOTIFICATION_SETTINGS_SCREEN_ID]: () =>
      wrap(<NotificationSettingsScreen extraGroups={options?.extraGroups} />),
    [MY_DEVICES_SCREEN_ID]: () => wrap(<MyDevicesScreen />),
  };
}

export { useNotificationsHint } from "./account-hint.ts";
export { AppNameContext } from "./app-name.tsx";
export { NotificationHomeNotice } from "./home-notice.tsx";
export { MY_DEVICES_SCREEN_ID, NOTIFICATION_SETTINGS_SCREEN_ID } from "./model.ts";
export { QuietHoursGroup } from "./quiet-hours-group.tsx";
