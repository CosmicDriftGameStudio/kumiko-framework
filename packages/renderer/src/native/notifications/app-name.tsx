import { createContext, useContext } from "react";

/** The app's name as the texts of the notification masks should say it; without one they say "this app". */
export const AppNameContext = createContext<string | undefined>(undefined);

export function useAppName(): string | undefined {
  return useContext(AppNameContext);
}

/** True when the app has a category of kind alarm: the texts then say "alarms" where they would say "notifications". */
export const HasAlarmsContext = createContext(false);

/** What the app can promise about the lock screen; a text or a translation key. Without it the settings say nothing about it. */
export const LockScreenNoteContext = createContext<string | undefined>(undefined);

/** Opens the app's way to ask for help after a test alarm that did not arrive; without it the masks offer none. */
export const RequestHelpContext = createContext<(() => void) | undefined>(undefined);
