import type { NotificationTemplateContext, Registry } from "@cosmicdrift/kumiko-framework/engine";
import * as z from "zod";
import { IN_APP_CHANNEL_NAME } from "./notification-catalog.ts";

// What a line of the collected mail needs from the notification as the caller sent it. An email
// template replaces the message data, so link and wording would be lost if the line only read that.
export const collectedOriginSchema = z.object({
  url: z.string().optional(),
  target: z.unknown().optional(),
  title: z.string().optional(),
  text: z.string().optional(),
});

export type CollectedOrigin = z.infer<typeof collectedOriginSchema>;

const nonEmptyString = (value: unknown): string | undefined =>
  typeof value === "string" && value !== "" ? value : undefined;

// Title and text as the in-app list shows them (its template, else the call's own title and body).
export function collectedOriginOf(
  registry: Registry,
  notificationType: string,
  data: Readonly<Record<string, unknown>> | undefined,
  context: NotificationTemplateContext | undefined,
): CollectedOrigin | undefined {
  if (data === undefined) return undefined;
  const inApp = registry.getAllNotifications().get(notificationType)?.templates?.[
    IN_APP_CHANNEL_NAME
  ];
  let shown: Readonly<Record<string, unknown>> = data;
  if (inApp !== undefined && context !== undefined) {
    try {
      shown = inApp({ ...data }, context);
    } catch {
      // skip: a template that cannot render here leaves the line to the call's own title and body
    }
  }
  const url = nonEmptyString(data["url"]);
  const title = nonEmptyString(shown["title"]) ?? nonEmptyString(data["title"]);
  const text = nonEmptyString(shown["body"]) ?? nonEmptyString(data["body"]);
  return {
    ...(url !== undefined && { url }),
    ...(data["target"] !== undefined && { target: data["target"] }),
    ...(title !== undefined && { title }),
    ...(text !== undefined && { text }),
  };
}
