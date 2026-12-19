import { PII_ERASED_SENTINEL } from "@cosmicdrift/kumiko-framework/crypto";
import type { TenantDb } from "@cosmicdrift/kumiko-framework/db";
import type { TenantId } from "@cosmicdrift/kumiko-framework/engine";
import { createFallbackLogger } from "@cosmicdrift/kumiko-framework/logging";
import * as z from "zod";
import {
  type AttachmentOrigin,
  type ChannelContext,
  type ChannelMessage,
  currentNotificationType,
  DELIVERY_ATTEMPT_HEADER,
  DELIVERY_UNSUBSCRIBE_ONE_CLICK_HEADER_VALUE,
  DELIVERY_UNSUBSCRIBE_PATH,
  type DeliveryChannel,
  EMAIL_CHANNEL_NAME,
  type EmailAttachmentRef,
  fileAttachmentRefSchema,
  MAX_EMAIL_ATTACHMENTS,
  mergeSender,
  type RenderedMessage,
  renderedPdfAttachmentRefSchema,
  SUBSTITUTE_SUBJECT_PREFIX_DATA_KEY,
  tenantSenderFor,
} from "../delivery/index.ts";
import { decryptStoredPii, extensionForResourceContentType } from "../shared/index.ts";
import { guardEmailMessage } from "./pii-guard.ts";
import type { EmailAttachment, EmailTransport } from "./types.ts";

// Envelope (From / Reply-To / threading headers) rides on the channel data —
// the notification's email template echoes it out of the notify() call, since
// buildMessage collapses the raw data to the template's result. Content
// (subject, html) is rendered; these three are copied straight to the message.
function stringHeaders(raw: unknown): Readonly<Record<string, string>> | undefined {
  if (raw === undefined || raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    return undefined;
  }
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value === "string") out[key] = value;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

const UNSUBSCRIBE_HEADER_NAMES: ReadonlySet<string> = new Set([
  "list-unsubscribe",
  "list-unsubscribe-post",
]);

// Only the framework's own unsubscribe route can honor a one-click POST; an app's
// own unsubscribe page still gets the plain List-Unsubscribe link (RFC 2369).
function listUnsubscribeHeaders(
  data: Readonly<Record<string, unknown>> | undefined,
): Readonly<Record<string, string>> | undefined {
  const rawUrl = data?.["unsubscribeUrl"];
  if (typeof rawUrl !== "string") return undefined;
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return undefined;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return undefined;
  if (url.pathname !== DELIVERY_UNSUBSCRIBE_PATH) {
    return { "List-Unsubscribe": `<${url.toString()}>` };
  }
  return {
    "List-Unsubscribe": `<${url.toString()}>`,
    "List-Unsubscribe-Post": DELIVERY_UNSUBSCRIBE_ONE_CLICK_HEADER_VALUE,
  };
}

// The attempt id ties a provider report to its attempt; caller data must not be able to forge it.
function withoutAttemptHeader(
  headers: Readonly<Record<string, string>> | undefined,
): Readonly<Record<string, string>> | undefined {
  if (headers === undefined) return undefined;
  const kept = Object.entries(headers).filter(
    ([name]) => name.toLowerCase() !== DELIVERY_ATTEMPT_HEADER.toLowerCase(),
  );
  return kept.length > 0 ? Object.fromEntries(kept) : undefined;
}

function emailEnvelopeFrom(data: Readonly<Record<string, unknown>> | undefined): {
  from?: string;
  fromName?: string;
  replyTo?: string;
  headers?: Readonly<Record<string, string>>;
} {
  if (!data) return {};
  const from = typeof data["from"] === "string" ? data["from"] : undefined;
  const fromName = typeof data["fromName"] === "string" ? data["fromName"] : undefined;
  const replyTo = typeof data["replyTo"] === "string" ? data["replyTo"] : undefined;
  const autoHeaders = listUnsubscribeHeaders(data);
  const explicitHeaders = withoutAttemptHeader(stringHeaders(data["headers"]));
  // Header names are case-insensitive, and the auto pair only works together:
  // an explicit override of either half must drop both, or a mail client would
  // one-click POST to a URL that cannot handle it.
  const overridesUnsubscribe =
    explicitHeaders !== undefined &&
    Object.keys(explicitHeaders).some((name) => UNSUBSCRIBE_HEADER_NAMES.has(name.toLowerCase()));
  const headers =
    (!overridesUnsubscribe && autoHeaders) || explicitHeaders
      ? { ...(overridesUnsubscribe ? undefined : autoHeaders), ...explicitHeaders }
      : undefined;
  return {
    ...(from && { from }),
    ...(fromName && { fromName }),
    ...(replyTo && { replyTo }),
    ...(headers && { headers }),
  };
}

const fileAttachmentsSchema = z
  .array(z.discriminatedUnion("kind", [fileAttachmentRefSchema, renderedPdfAttachmentRefSchema]))
  .max(MAX_EMAIL_ATTACHMENTS);

// Only kinds "file" and "rendered-pdf" may come from notify data; inline images are created by the renderer alone.
// Invalid input throws instead of dropping the attachment silently.
export function fileAttachmentsFrom(
  data: Readonly<Record<string, unknown>> | undefined,
  messageLocale?: string,
): readonly EmailAttachmentRef[] {
  const raw = data?.["attachments"];
  if (raw === undefined) return [];
  return fileAttachmentsSchema
    .parse(raw)
    .map((ref) =>
      ref.kind === "rendered-pdf" && ref.locale === undefined && messageLocale !== undefined
        ? { ...ref, locale: messageLocale }
        : ref,
    );
}

type AttachmentSource = { readonly ref: EmailAttachmentRef; readonly origin: AttachmentOrigin };

function inlineFileName(cid: string, contentType: string): string {
  const extension = extensionForResourceContentType(contentType);
  return extension === undefined ? cid : `${cid}.${extension}`;
}

type ResolvedAttachments =
  | { readonly kind: "resolved"; readonly attachments: readonly EmailAttachment[] }
  | { readonly kind: "missing-file"; readonly fileRefId: string };

async function resolveAttachments(
  sources: readonly AttachmentSource[],
  ctx: ChannelContext,
): Promise<ResolvedAttachments> {
  if (sources.length === 0) return { kind: "resolved", attachments: [] };
  if (ctx.readAttachment === undefined) {
    throw new Error(
      "email channel: the message has attachments but the channel context cannot read files",
    );
  }
  const resolved: EmailAttachment[] = [];
  for (const { ref, origin } of sources) {
    const found = await ctx.readAttachment(ref, origin);
    if (ref.kind === "rendered-pdf") {
      if (found === null) {
        throw new Error(`email channel: rendering attachment "${ref.fileName}" returned nothing`);
      }
      resolved.push({
        kind: "rendered-pdf",
        templateSlug: ref.templateSlug,
        fileName: ref.fileName,
        content: found.content,
        contentType: found.contentType,
      });
      continue;
    }
    if (found === null) {
      // A missing inline image only degrades the look; a missing file is content the recipient expects.
      if (ref.kind === "inline") continue;
      return { kind: "missing-file", fileRefId: ref.fileRefId };
    }
    const fileName =
      ref.kind === "file" ? ref.fileName : inlineFileName(ref.cid, found.contentType);
    resolved.push({ ...ref, fileName, content: found.content, contentType: found.contentType });
  }
  return { kind: "resolved", attachments: resolved };
}

/** Resolves the sending tenant's own transport, null when it has none. Built per send and
 *  never cached, so a provider change applies to the next mail; a throw fails the send. */
export type TenantTransportResolver = (ctx: ChannelContext) => Promise<EmailTransport | null>;

// The app transport may only be left out when tenant transports exist: a channel with
// neither could never send.
type EmailChannelTransports =
  | {
      /** The app-wide transport for every mail that does not go through a tenant transport. */
      readonly transport: EmailTransport;
      /** Used only for notifications declared with `tenantTransport: true`. */
      readonly tenantTransport?: TenantTransportResolver;
    }
  | {
      readonly transport?: undefined;
      readonly tenantTransport: TenantTransportResolver;
    };

export type EmailChannelOptions = EmailChannelTransports & {
  readonly resolveEmail: (
    userId: string,
    ctx: { db: TenantDb; tenantId: TenantId },
  ) => Promise<string | null>;
};

// RFC 2606 reserves .invalid, so apps use it for placeholder addresses (guests, anonymized
// users); the mail provider rejects them, and a send attempt would only end as failed.
function isReservedInvalidAddress(address: string): boolean {
  return address.toLowerCase().endsWith(".invalid");
}

function isTenantTransportNotification(ctx: ChannelContext, notificationType: string): boolean {
  const current = currentNotificationType(ctx.registry, notificationType);
  return ctx.registry.getAllNotifications().get(current)?.tenantTransport === true;
}

export function createEmailChannel(options: EmailChannelOptions): DeliveryChannel {
  const { transport, resolveEmail, tenantTransport } = options;

  // Render runs in the delivery.send job before the SMTP send. Extracted so the inline
  // path can reuse it without going through the channel's own render() indirection.
  async function renderMessage(
    message: ChannelMessage,
    ctx: ChannelContext,
  ): Promise<RenderedMessage> {
    const notificationType = message.notificationType;
    if (ctx.registry.getAllNotifications().get(notificationType)?.template === undefined) {
      throw new Error(
        `email channel: notification "${notificationType}" has no mail template, declare template + meta on r.notification`,
      );
    }
    if (ctx.renderMail === undefined) {
      throw new Error(
        `email channel: notification "${notificationType}" has a mail template but the channel context carries no renderMail`,
      );
    }
    const unsubscribeUrl = message.data?.["unsubscribeUrl"];
    const { subject, html, text, attachments, fromName, replyTo } = await ctx.renderMail({
      slug: notificationType,
      locale: message.locale ?? "en",
      variables: message.data ?? {},
      ...(typeof unsubscribeUrl === "string" && { unsubscribeUrl }),
    });
    // The inbox line must say whom the mail is for before it is opened; the proof keeps what was sent.
    const substitutePrefix = message.data?.[SUBSTITUTE_SUBJECT_PREFIX_DATA_KEY];
    return {
      html,
      subject: typeof substitutePrefix === "string" ? `${substitutePrefix}: ${subject}` : subject,
      text,
      ...(fromName !== undefined && { fromName }),
      ...(replyTo !== undefined && { replyTo }),
      ...(attachments !== undefined && { attachments }),
    };
  }

  async function transportFor(
    message: ChannelMessage,
    ctx: ChannelContext,
  ): Promise<{ readonly transport: EmailTransport | undefined; readonly isAppTransport: boolean }> {
    if (
      tenantTransport === undefined ||
      !isTenantTransportNotification(ctx, message.notificationType)
    ) {
      return { transport, isAppTransport: true };
    }
    const own = await tenantTransport(ctx);
    return own === null
      ? { transport, isAppTransport: true }
      : { transport: own, isAppTransport: false };
  }

  return {
    name: EMAIL_CHANNEL_NAME,
    mode: "queued",

    // resolveEmail typically returns the raw stored user.email, which is ciphertext under an active KMS.
    async resolve(userId, ctx) {
      const stored = await resolveEmail(userId, ctx);
      if (stored === null) return null;
      const address = await decryptStoredPii(stored, "email", "channel-email:resolve");
      if (address === PII_ERASED_SENTINEL || isReservedInvalidAddress(address)) return null;
      return address;
    },

    render(message, ctx) {
      return renderMessage(message, ctx);
    },

    async send(address, message, ctx, rendered) {
      if (isReservedInvalidAddress(address)) return { status: "skipped", error: "no_address" };
      const { html, subject, text, attachments, fromName, replyTo } =
        rendered ?? (await renderMessage(message, ctx));
      // Order: notify data, the template, the Verwaltung's own sender, then the app sender.
      const envelope = {
        ...mergeSender(
          {
            ...(fromName !== undefined && { fromName }),
            ...(replyTo !== undefined && { replyTo }),
          },
          await tenantSenderFor(ctx, message.notificationType),
        ),
        ...emailEnvelopeFrom(message.data),
      };
      const resolution = await resolveAttachments(
        [
          ...(attachments ?? []).map((ref): AttachmentSource => ({ ref, origin: "template" })),
          ...fileAttachmentsFrom(message.data, message.locale).map(
            (ref): AttachmentSource => ({ ref, origin: "message" }),
          ),
        ],
        ctx,
      );
      if (resolution.kind === "missing-file") {
        // A missing file is permanent, a retry cannot bring it back.
        createFallbackLogger("delivery").warn("mail attachment file not found, send failed", {
          fileRefId: resolution.fileRefId,
        });
        return { status: "failed", error: "send_failed", address };
      }
      const resolvedAttachments = resolution.attachments;
      const { transport: sendTransport, isAppTransport } = await transportFor(message, ctx);
      if (sendTransport === undefined) {
        // Configuration, not a transient error: a retry cannot conjure a transport.
        createFallbackLogger("delivery").warn("no mail transport for this mail, send failed", {
          tenantId: ctx.tenantId,
          notificationType: message.notificationType,
        });
        return { status: "failed", error: "missing_credentials", address };
      }
      await sendTransport.send(
        guardEmailMessage({
          to: address,
          subject,
          html,
          ...(text !== undefined && { text }),
          ...envelope,
          // Only the app provider reports back to us; a tenant's own provider never would.
          ...(isAppTransport &&
            ctx.deliveryAttemptId !== undefined && {
              headers: { ...envelope.headers, [DELIVERY_ATTEMPT_HEADER]: ctx.deliveryAttemptId },
            }),
          ...(resolvedAttachments.length > 0 && { attachments: resolvedAttachments }),
        }),
      );
      return { status: "sent", address };
    },
  };
}
