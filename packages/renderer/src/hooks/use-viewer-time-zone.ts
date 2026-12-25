import { useOptionalCurrentUser } from "../current-user.tsx";
import { useOptionalTimeZone } from "../i18n.tsx";

/** The zone calendar days are counted in: the signed-in user's, else the app's. */
export function useViewerTimeZone(): string {
  const userTimeZone = useOptionalCurrentUser()?.timeZone;
  const appTimeZone = useOptionalTimeZone();
  return userTimeZone ?? appTimeZone;
}
