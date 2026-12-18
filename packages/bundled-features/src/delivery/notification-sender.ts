import type { Registry } from "@cosmicdrift/kumiko-framework/engine";
import { currentNotificationType } from "./notification-type-aliases.ts";

/** True when the mail of this notification wears the look of the app's operator, not of the recipient's administration. */
export function isPlatformNotification(registry: Registry, notificationType: string): boolean {
  const current = currentNotificationType(registry, notificationType);
  return registry.getAllNotifications().get(current)?.catalog?.sender === "platform";
}
