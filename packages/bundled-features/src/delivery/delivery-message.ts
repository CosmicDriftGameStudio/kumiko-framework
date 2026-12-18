import type { DbRow } from "@cosmicdrift/kumiko-framework/db";
import type { NotificationTemplateContext, Registry } from "@cosmicdrift/kumiko-framework/engine";
import { withoutFooterKeys } from "./mail-footer-note.ts";
import type { createTemplateContextResolver } from "./template-context.ts";
import type { ChannelMessage } from "./types.ts";

export function buildChannelMessage(
  registry: Registry,
  templateContexts: ReturnType<typeof createTemplateContextResolver>,
  notificationType: string,
  data: Readonly<Record<string, unknown>> | undefined,
  channelName: string,
  requestedLocale: string | undefined,
  templateContext?: NotificationTemplateContext,
): ChannelMessage {
  const locale = templateContext?.locale ?? requestedLocale;
  // Look up per-channel template from notification definition
  const notifDef = registry.getAllNotifications().get(notificationType);
  const templateFn = notifDef?.templates?.[channelName];

  if (templateFn && data) {
    const channelData = templateFn(
      data as DbRow,
      templateContext ?? templateContexts.withoutLookup(requestedLocale),
    );
    // @cast-boundary engine-payload — generic notification.data + channel-template result
    return {
      notificationType,
      title: (channelData["title"] as string) ?? (data["title"] as string) ?? notificationType,
      body: channelData["body"] as string | undefined,
      data: withoutFooterKeys(channelData),
      locale,
    };
  }

  // @cast-boundary engine-payload — generic notification.data shape
  return {
    notificationType,
    title: (data?.["title"] as string) ?? notificationType,
    body: data?.["body"] as string | undefined,
    data: withoutFooterKeys(data),
    locale,
  };
}
