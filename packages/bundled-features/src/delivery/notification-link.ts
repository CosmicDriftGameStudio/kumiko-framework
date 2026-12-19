import type { TenantId } from "@cosmicdrift/kumiko-framework/engine";
import type { InAppNotificationTarget } from "@cosmicdrift/kumiko-types/in-app-notification-types";
import * as z from "zod";
import type { DeliveryJobContent } from "./job-content-seal.ts";

// An app maps a notification's in-app target to a page of its own; only an absolute https address is used.
export type NotificationLinkFor = (
  target: InAppNotificationTarget,
  args: { readonly tenantId: TenantId },
) => string | undefined;

const targetSchema = z.object({
  screenId: z.string().min(1),
  entityId: z.string().min(1).optional(),
  filter: z
    .object({
      field: z.string().min(1),
      value: z.string().min(1),
      label: z.string().min(1).optional(),
    })
    .optional(),
});

// What is kept about a target: the page and the record, never the wording of a filter.
export type NotificationTargetRef = { readonly screenId: string; readonly entityId?: string };

export function notificationTargetRefOf(raw: unknown): NotificationTargetRef | undefined {
  const parsed = targetSchema.safeParse(raw);
  if (!parsed.success) return undefined;
  const { screenId, entityId } = parsed.data;
  return { screenId, ...(entityId !== undefined && { entityId }) };
}

// Parsed, not just compared: the mail's link variable rejects an address that is no URL, and that
// would stop every other line of the mail too.
const isAbsoluteHttps = (value: unknown): value is string =>
  typeof value === "string" && URL.canParse(value) && new URL(value).protocol === "https:";

// The caller's own data first; content queued before it was kept only has the message data.
export function linkSourceOf(content: DeliveryJobContent): {
  readonly url: unknown;
  readonly target: unknown;
} {
  const data = content.message.data;
  return {
    url: content.origin?.url ?? data?.["url"],
    target: content.origin?.target ?? data?.["target"],
  };
}

// The address the notification brings wins; otherwise its target, if the app can place it.
export function notificationLinkOf(
  source: { readonly url: unknown; readonly target: unknown },
  tenantId: TenantId,
  linkFor: NotificationLinkFor | undefined,
  onMappingError: (error: unknown) => void,
): string | undefined {
  if (isAbsoluteHttps(source.url)) return source.url;
  const target = targetSchema.safeParse(source.target);
  if (linkFor === undefined || !target.success) return undefined;
  try {
    const link = linkFor(target.data, { tenantId });
    return isAbsoluteHttps(link) ? link : undefined;
  } catch (error) {
    onMappingError(error);
    return undefined;
  }
}

// For the proof page the person's target is all there is: the page the app maps it to, if any.
export function linkOfTargetRef(
  target: NotificationTargetRef,
  tenantId: TenantId,
  linkFor: NotificationLinkFor | undefined,
  onMappingError: (error: unknown) => void,
): string | undefined {
  return notificationLinkOf({ url: undefined, target }, tenantId, linkFor, onMappingError);
}

// The part of a call's data.target kept on the attempt: spread into the run.
export function targetOf(data: Record<string, unknown> | undefined): {
  readonly target?: NotificationTargetRef;
} {
  const target = notificationTargetRefOf(data?.["target"]);
  return target === undefined ? {} : { target };
}
