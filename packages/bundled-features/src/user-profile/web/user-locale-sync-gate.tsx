import { useDispatcher, useLocale, useOnKeyChange } from "@cosmicdrift/kumiko-renderer";
import { type ReactNode, useContext } from "react";
import { SessionContext } from "../../auth-email-password/web/index.ts";
import { saveOwnLocale } from "./save-own-locale.ts";

/** Saves the language the UI currently shows as `user.locale` once, for a signed-in user who
 *  has none yet. Without it a user whose browser already picks the right language never
 *  touches the switcher, and notifications and mails fall back to the tenant language.
 *  Runs once per user per page load; a failed save is not retried until the next load. */
export function UserLocaleSyncGate({ children }: { readonly children: ReactNode }): ReactNode {
  const session = useContext(SessionContext);
  const dispatcher = useDispatcher();
  const localeResolver = useLocale();
  const user = session?.status === "authenticated" ? session.user : null;
  const needsLocale = user !== null && !user.locale;
  useOnKeyChange(needsLocale ? user.id : null, () => {
    void saveOwnLocale(dispatcher, localeResolver.locale(), { onlyIfUnset: true });
  });
  return children;
}
