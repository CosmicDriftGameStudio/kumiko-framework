import type { Registry, TenantId } from "@cosmicdrift/kumiko-framework/engine";
import { mailT, resolveMailLocale } from "@cosmicdrift/kumiko-framework/i18n";
import { escapeHtmlAttr } from "@cosmicdrift/kumiko-renderer/headless";
import { EMAIL_CHANNEL_NAME } from "./constants.ts";
import type { DeliveryJobContent } from "./job-content-seal.ts";
import { withOpenInApp } from "./mail-footer-note.ts";
import { catalogEntryOf, overridesOptOut } from "./notification-catalog.ts";
import {
  linkSourceOf,
  type NotificationLinkFor,
  notificationLinkOf,
  withoutTenant,
} from "./notification-link.ts";
import type { ChannelMessage, RenderedMessage } from "./types.ts";

type MailJob = {
  readonly channelName: string;
  readonly notificationType: string;
  readonly recipientId: string | null;
  readonly recipientIsUser?: boolean | undefined;
};

// Only a catalog mail to a person with an account, never a security mail: a recipient without an
// account has no login to open the page with.
export function appPageOf(args: {
  readonly job: MailJob;
  readonly content: DeliveryJobContent;
  readonly registry: Registry;
  readonly tenantId: TenantId;
  readonly linkFor: NotificationLinkFor | undefined;
  readonly onMappingError: (error: unknown) => void;
}): string | undefined {
  const { job, registry, linkFor } = args;
  const entry = catalogEntryOf(registry, job.notificationType);
  if (
    linkFor === undefined ||
    entry === undefined ||
    overridesOptOut(entry) ||
    job.channelName !== EMAIL_CHANNEL_NAME ||
    job.recipientIsUser !== true ||
    job.recipientId === null
  ) {
    return undefined;
  }
  return notificationLinkOf(
    linkSourceOf(args.content),
    args.tenantId,
    linkFor,
    args.onMappingError,
  );
}

// The whole attribute, not the bare address: ".../loan/7" also starts ".../loan/70".
function linksTo(rendered: RenderedMessage, url: string): boolean {
  // Handlebars templates write "=" in an attribute as an entity.
  const html = rendered.html.replaceAll("&#x3D;", "=");
  return [url, withoutTenant(url)]
    .flatMap((address) => [address, escapeHtmlAttr(address)])
    .some((address) => html.includes(`href="${address}"`));
}

// Rendered a second time with the button only when the first mail does not link the page itself.
export async function renderWithAppButton(
  render: (message: ChannelMessage) => Promise<RenderedMessage>,
  message: ChannelMessage,
  appPage: string | undefined,
): Promise<{ readonly message: ChannelMessage; readonly rendered: RenderedMessage }> {
  const plain = await render(message);
  if (appPage === undefined || linksTo(plain, appPage)) return { message, rendered: plain };
  const label = mailT(resolveMailLocale(message.locale ?? "en"), "mail.footerNote.openInApp");
  const withButton = withOpenInApp(message, { label, url: appPage });
  if (withButton === message) return { message, rendered: plain };
  return { message: withButton, rendered: await render(withButton) };
}
