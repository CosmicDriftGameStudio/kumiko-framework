import type {
  InAppNotificationFilter,
  InAppNotificationTarget,
} from "@cosmicdrift/kumiko-types/in-app-notification-types";
import * as z from "zod";

const SCREEN_ID_PATTERN = /^[^\s:]+:screen:[^\s:]+$/;

const targetSchema = z.object({
  screenId: z.string().regex(SCREEN_ID_PATTERN),
  entityId: z.string().min(1).optional(),
  filter: z
    .object({
      field: z.string().min(1),
      value: z.string().min(1),
      label: z.string().min(1).optional(),
    })
    .optional(),
});

export function inAppTarget(
  screenId: string,
  entityId?: string,
  filter?: InAppNotificationFilter,
): InAppNotificationTarget {
  return {
    screenId,
    ...(entityId !== undefined && { entityId }),
    ...(filter !== undefined && { filter }),
  };
}

// Returns null for anything that is not a well-formed target, so a malformed `data.target`
// drops only the link and never the notification.
export function parseInAppTarget(value: unknown): InAppNotificationTarget | null {
  const parsed = targetSchema.safeParse(value);
  if (!parsed.success) return null;
  const { screenId, entityId, filter } = parsed.data;
  return inAppTarget(screenId, entityId, filter);
}

// Reads `target` out of the stored notification data (a JSON string) or out of a raw data object.
export function targetOfNotificationData(data: unknown): InAppNotificationTarget | null {
  if (typeof data !== "object" || data === null || !("target" in data)) return null;
  return parseInAppTarget(data.target);
}

export function parseStoredNotificationData(stored: string | null): unknown {
  if (stored === null) return null;
  try {
    return JSON.parse(stored);
  } catch {
    return null;
  }
}

// The notification data key an app fills with the fields its push payload carries. They are meant
// for the device only, so the inbox does not keep them.
export const PUSH_DATA_KEY = "pushData";

export function withoutPushData(data: Readonly<Record<string, unknown>>): Record<string, unknown> {
  const { [PUSH_DATA_KEY]: _pushOnly, ...rest } = data;
  return rest;
}
