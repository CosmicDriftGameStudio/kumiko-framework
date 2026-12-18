import type { NotificationTemplateContext, Registry } from "@cosmicdrift/kumiko-framework/engine";
import * as z from "zod";
import { EMAIL_CHANNEL_NAME } from "./constants.ts";
import { IN_APP_CHANNEL_NAME } from "./notification-catalog.ts";

// What a line of the collected mail needs from the notification as the caller sent it. An email
// template replaces the message data, so link and wording would be lost if the line only read that.
export const collectedOriginSchema = z.object({
  url: z.string().optional(),
  target: z.unknown().optional(),
  title: z.string().optional(),
  text: z.string().optional(),
  // The words are the app's own mail template's: a missing title or text stays missing.
  mailTemplate: z.boolean().optional(),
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
  const templates = registry.getAllNotifications().get(notificationType)?.templates;
  const url = nonEmptyString(data["url"]);
  const link = {
    ...(url !== undefined && { url }),
    ...(data["target"] !== undefined && { target: data["target"] }),
  };
  // The app's own mail template decides what the mail may say: wording of the list stays out.
  const mailTemplate = templates?.[EMAIL_CHANNEL_NAME];
  if (mailTemplate !== undefined) {
    let own: Readonly<Record<string, unknown>> = {};
    if (context !== undefined) {
      try {
        own = mailTemplate({ ...data }, context);
      } catch {
        // skip: a template that cannot render here leaves the line with the name of its kind only
      }
    }
    const title = nonEmptyString(own["title"]);
    const text = nonEmptyString(own["body"]);
    return {
      ...link,
      mailTemplate: true,
      ...(title !== undefined && { title }),
      ...(text !== undefined && { text }),
    };
  }
  const inApp = templates?.[IN_APP_CHANNEL_NAME];
  let shown: Readonly<Record<string, unknown>> = data;
  if (inApp !== undefined && context !== undefined) {
    try {
      shown = inApp({ ...data }, context);
    } catch {
      // skip: a template that cannot render here leaves the line to the call's own title and body
    }
  }
  const title = nonEmptyString(shown["title"]) ?? nonEmptyString(data["title"]);
  const text = nonEmptyString(shown["body"]) ?? nonEmptyString(data["body"]);
  return {
    ...link,
    ...(title !== undefined && { title }),
    ...(text !== undefined && { text }),
  };
}
