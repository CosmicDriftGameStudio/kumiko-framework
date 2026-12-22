import type { Registry, TenantId } from "@cosmicdrift/kumiko-framework/engine";
import type { Logger } from "@cosmicdrift/kumiko-framework/logging";
import { COLLECTED_MAIL_NOTIFICATION, EMAIL_CHANNEL_NAME } from "./constants.ts";
import {
  MAIL_SETTINGS_URL_DATA_KEY,
  SUBSTITUTE_SUBJECT_PREFIX_DATA_KEY,
} from "./mail-footer-note.ts";
import { catalogEntryOf } from "./notification-catalog.ts";
import type { ChannelContext, ChannelMessage } from "./types.ts";
import {
  buildUnsubscribeUrl,
  type UnsubscribeLinkConfig,
  type UnsubscribeLinkRecipient,
  unsubscribeLinkOrigin,
} from "./unsubscribe-link.ts";

type AddMailLinks = (
  run: object,
  message: ChannelMessage,
  channelName: string,
  recipient: UnsubscribeLinkRecipient,
  channelCtx: ChannelContext,
) => Promise<ChannelMessage>;

// Adds the unsubscribe and the settings address to a mail. `run` is the notify call the origins are
// remembered for.
export function createMailLinks(args: {
  readonly registry: Registry;
  readonly links: UnsubscribeLinkConfig | undefined;
  readonly log: Pick<Logger, "warn">;
}): AddMailLinks {
  const { registry, log } = args;
  if (args.links === undefined) return async (_run, message) => message;
  const unsubscribeLinks = args.links;
  // The app's tenantOrigin callback typically hits the DB: once per run and tenant, not per recipient.
  const unsubscribeOriginsByRun = new WeakMap<object, Map<TenantId, Promise<string>>>();

  function unsubscribeOriginOnce(
    run: object,
    channelCtx: ChannelContext,
    notificationType: string,
  ): Promise<string> {
    let originsByTenant = unsubscribeOriginsByRun.get(run);
    if (originsByTenant === undefined) {
      originsByTenant = new Map();
      unsubscribeOriginsByRun.set(run, originsByTenant);
    }
    let origin = originsByTenant.get(channelCtx.tenantId);
    if (origin === undefined) {
      origin = unsubscribeLinkOrigin(unsubscribeLinks, channelCtx, (reason) =>
        log.warn(`unsubscribe link falls back to the app origin: ${reason}`, {
          tenantId: channelCtx.tenantId,
          notificationType,
        }),
      );
      originsByTenant.set(channelCtx.tenantId, origin);
    }
    return origin;
  }

  // A caller-supplied unsubscribeUrl wins; the recipient comes from the server-side notify
  // context, never from the notification data.
  async function withUnsubscribeUrl(
    run: object,
    message: ChannelMessage,
    channelName: string,
    recipient: UnsubscribeLinkRecipient,
    channelCtx: ChannelContext,
  ): Promise<ChannelMessage> {
    if (registry.getAllNotifications().get(message.notificationType)?.unsubscribe !== true) {
      return message;
    }
    // A substitute copy must not carry a link that would switch off the substitute's own mails.
    if (typeof message.data?.[SUBSTITUTE_SUBJECT_PREFIX_DATA_KEY] === "string") return message;
    const supplied = message.data?.["unsubscribeUrl"];
    if (typeof supplied === "string" && supplied !== "") return message;
    const origin = await unsubscribeOriginOnce(run, channelCtx, message.notificationType);
    const unsubscribeUrl = await buildUnsubscribeUrl(unsubscribeLinks, origin, recipient, {
      tenantId: channelCtx.tenantId,
      notificationType: message.notificationType,
      channel: channelName,
      locale: message.locale,
    });
    return unsubscribeUrl === undefined
      ? message
      : {
          ...message,
          data: {
            ...message.data,
            unsubscribeUrl,
          },
        };
  }

  // A collected mail that only counts some notices links the app, where all of them are. Never the
  // tenantOrigin: that is the tenant's public site.
  function withMoreUrl(message: ChannelMessage): ChannelMessage {
    if (
      message.notificationType !== COLLECTED_MAIL_NOTIFICATION ||
      typeof message.data?.["more"] !== "string"
    ) {
      return message;
    }
    const { settingsUrl, baseUrl } = unsubscribeLinks;
    const moreUrl = settingsUrl === undefined ? baseUrl : new URL(settingsUrl).origin;
    return { ...message, data: { ...message.data, moreUrl } };
  }

  // The settings link does not depend on the unsubscribe link: a mail the person cannot switch off
  // is the one that most needs the way to the explanation.
  return async function withMailLinks(
    run: object,
    message: ChannelMessage,
    channelName: string,
    recipient: UnsubscribeLinkRecipient,
    channelCtx: ChannelContext,
  ): Promise<ChannelMessage> {
    if (channelName !== EMAIL_CHANNEL_NAME) return message;
    const unsubscribable = await withUnsubscribeUrl(
      run,
      message,
      channelName,
      recipient,
      channelCtx,
    );
    const linked = withMoreUrl(unsubscribable);
    const { settingsUrl } = unsubscribeLinks;
    if (
      settingsUrl === undefined ||
      (catalogEntryOf(registry, message.notificationType) === undefined &&
        message.notificationType !== COLLECTED_MAIL_NOTIFICATION)
    ) {
      return linked;
    }
    return { ...linked, data: { ...linked.data, [MAIL_SETTINGS_URL_DATA_KEY]: settingsUrl } };
  };
}
