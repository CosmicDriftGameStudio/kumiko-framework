import type { NotificationTemplateContext, Registry } from "@cosmicdrift/kumiko-framework/engine";
import * as z from "zod";
import { collectedMailHoursOf } from "./collected-mail-hours.ts";
import { EMAIL_CHANNEL_NAME } from "./constants.ts";
import { catalogEntryOf, IN_APP_CHANNEL_NAME, supportsCollected } from "./notification-catalog.ts";
import type { ChannelMessage } from "./types.ts";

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

type Template = (
  data: Record<string, unknown>,
  context: NotificationTemplateContext,
) => Record<string, unknown>;

function renderOrElse(
  template: Template | undefined,
  data: Readonly<Record<string, unknown>>,
  context: NotificationTemplateContext | undefined,
  fallback: Readonly<Record<string, unknown>>,
): Readonly<Record<string, unknown>> {
  if (template === undefined || context === undefined) return fallback;
  try {
    return template({ ...data }, context);
  } catch {
    // skip: a template that cannot render here leaves the line to its fallback
    return fallback;
  }
}

const wordsOf = (title: string | undefined, text: string | undefined) => ({
  ...(title !== undefined && { title }),
  ...(text !== undefined && { text }),
});

// The app's own mail template decides what the mail may say: wording of the list stays out. The
// message data of a templated mail is the template's output (footer keys removed), not the call's.
function ownMailWords(message: ChannelMessage) {
  const own = message.data ?? {};
  return {
    mailTemplate: true,
    ...wordsOf(nonEmptyString(own["title"]), nonEmptyString(own["body"])),
  };
}

// A mail defined by `template`/`localizedTemplate` says only what its declared variables carry.
function declaredVariableWords(
  declared: Readonly<Record<string, unknown>> | undefined,
  data: Readonly<Record<string, unknown>>,
) {
  return {
    mailTemplate: true,
    ...wordsOf(
      declared?.["title"] !== undefined ? nonEmptyString(data["title"]) : undefined,
      declared?.["body"] !== undefined ? nonEmptyString(data["body"]) : undefined,
    ),
  };
}

// Title and text as the in-app list shows them (its template, else the call's own title and body).
function inAppWords(
  template: Template | undefined,
  data: Readonly<Record<string, unknown>>,
  context: NotificationTemplateContext | undefined,
) {
  const shown = renderOrElse(template, data, context, data);
  return wordsOf(
    nonEmptyString(shown["title"]) ?? nonEmptyString(data["title"]),
    nonEmptyString(shown["body"]) ?? nonEmptyString(data["body"]),
  );
}

// A mail that cannot wait still needs the call's link: its button "open in the app" reads it, and
// a mail template replaces the data it would otherwise read.
function linkOriginOf(
  data: Readonly<Record<string, unknown>> | undefined,
): CollectedOrigin | undefined {
  const url = nonEmptyString(data?.["url"]);
  const target = data?.["target"];
  if (url === undefined && target === undefined) return undefined;
  return { ...(url !== undefined && { url }), ...(target !== undefined && { target }) };
}

// A mail that can wait for the collected mail needs the whole origin; another one only its link.
export function collectedOriginFor(
  registry: Registry,
  channelName: string,
  data: Readonly<Record<string, unknown>> | undefined,
  message: ChannelMessage,
  context: NotificationTemplateContext | undefined,
): CollectedOrigin | undefined {
  const { notificationType } = message;
  const entry = catalogEntryOf(registry, notificationType);
  if (entry === undefined) return undefined;
  if (!supportsCollected(entry, channelName, collectedMailHoursOf(registry))) {
    return channelName === EMAIL_CHANNEL_NAME ? linkOriginOf(data) : undefined;
  }
  return collectedOriginOf(registry, notificationType, data, message, context);
}

export function collectedOriginOf(
  registry: Registry,
  notificationType: string,
  data: Readonly<Record<string, unknown>> | undefined,
  message: ChannelMessage,
  context: NotificationTemplateContext | undefined,
): CollectedOrigin | undefined {
  if (data === undefined) return undefined;
  const definition = registry.getAllNotifications().get(notificationType);
  const templates = definition?.templates;
  const url = nonEmptyString(data["url"]);
  const link = {
    ...(url !== undefined && { url }),
    ...(data["target"] !== undefined && { target: data["target"] }),
  };
  const mailTemplate = templates?.[EMAIL_CHANNEL_NAME];
  const words =
    mailTemplate !== undefined
      ? ownMailWords(message)
      : definition?.template !== undefined
        ? declaredVariableWords(definition.variables, data)
        : inAppWords(templates?.[IN_APP_CHANNEL_NAME], data, context);
  return { ...link, ...words };
}
