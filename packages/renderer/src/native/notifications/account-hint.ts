import type { DevicesData } from "@cosmicdrift/kumiko-types/notification-settings";
import { useQuery, useTranslation } from "../../index.ts";
import { PUSH_QUERY_MY_DEVICES, phonesWithoutAlarms } from "./model.ts";

/** Red hint for the account entry "Notifications": how many phones the person would miss. Undefined while all is fine. */
export function useNotificationsHint(options?: {
  readonly hasAlarms?: boolean;
}): string | undefined {
  const variant = options?.hasAlarms === true ? "alarm" : "notice";
  const t = useTranslation();
  const devices = useQuery<DevicesData>(PUSH_QUERY_MY_DEVICES, {});
  const count = devices.data === null ? 0 : phonesWithoutAlarms(devices.data.rows).length;
  if (count === 0) return undefined;
  return count === 1
    ? t(`kumiko.native.notifications.accountHint.${variant}.one`)
    : t(`kumiko.native.notifications.accountHint.${variant}.many`, { count });
}
