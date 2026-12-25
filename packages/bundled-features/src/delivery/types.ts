import type { SseBroker } from "@cosmicdrift/kumiko-framework/api";
import type { DbConnection, TenantDb, UncheckedSystemDb } from "@cosmicdrift/kumiko-framework/db";
import type {
  ConfigAccessor,
  DeliveryErrorCode,
  NotifyDeliveryStatus,
  NotifyDispatched,
  NotifyJobDispatcher,
  NotifyOptions,
  NotifyPriority,
  Registry,
  SessionUser,
  TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import type { FileProviderResolver } from "@cosmicdrift/kumiko-framework/files";
import type { Logger } from "@cosmicdrift/kumiko-framework/logging";
import type { SecretsContext } from "@cosmicdrift/kumiko-framework/secrets";
import type { MailPayload, RenderedTemplateRef } from "../renderer-foundation/index.ts";
import type { EmailAttachmentRef } from "./attachment-ref.ts";
import { DELIVERY_CHANNEL_EXTENSION, DELIVERY_PLATFORM_MAIL_EXTENSION } from "./constants.ts";

// --- Channel Interface ---

export type RenderedMail = {
  readonly subject: string;
  readonly html: string;
  readonly text: string;
  readonly previewText?: string;
  readonly fromName?: string;
  readonly replyTo?: string;
  readonly attachments?: readonly EmailAttachmentRef[];
  /** The layout version the html was rendered through; the editor preview names it. */
  readonly layout?: RenderedTemplateRef;
};

export type ChannelContext = {
  readonly db: TenantDb;
  // Only set for a channel whose feature declares r.systemScope(). Such a channel reaches one recipient's rows in other
  // tenants through it (push devices across administrations) and must filter by the recipient.
  readonly systemDb?: UncheckedSystemDb;
  readonly registry: Registry;
  readonly sseBroker: SseBroker | undefined;
  readonly tenantId: TenantId;
  // Chat channels read their per-tenant webhook URL / bot token from it.
  // Absent when no secrets feature/KEK is wired.
  readonly secrets?: SecretsContext | undefined;
  // The tenant's own config accessor, built server-side for this tenantId. Absent when the
  // delivery service has no tenantConfigFor and the job context carries no config.
  readonly config?: ConfigAccessor | undefined;
  // The notify() idempotencyKey of the call, so a channel can store it next to what it sends.
  readonly idempotencyKey?: string | undefined;
  // Identifies this notify() call across the channels it reaches; unlike the idempotencyKey it is always set by the service.
  readonly notifyCallId?: string | undefined;
  // Names the occasion of the notify() call; withdrawing it later retracts what was sent for it.
  readonly subjectKey?: string | undefined;
  // When a queued message was queued; its time to live counts from here, not from the send.
  readonly queuedAtEpochMs?: number | undefined;
  // When notify() was called; a withdrawal from then on also covers this message.
  readonly notifiedAtEpochMs?: number | undefined;
  // The attempt this send is logged under; a mail channel stamps it on the message so a provider report finds it again.
  readonly deliveryAttemptId?: string | undefined;
  // Lets a channel report a failure it handles itself without failing the whole delivery.
  readonly log?: Pick<Logger, "warn"> | undefined;
  // Renders a stored mail template, the tenant's own or the system fallback.
  readonly renderMail?: (payload: MailPayload) => Promise<RenderedMail>;
  // Reads the bytes behind an attachment ref at send time. Absent when no file storage is wired.
  readonly readAttachment?: (
    ref: EmailAttachmentRef,
    origin?: AttachmentOrigin,
  ) => Promise<{ readonly content: Uint8Array; readonly contentType: string } | null>;
};

// "template": the renderer returned the ref from the stored template (own or system). "message":
// the ref came from notify data, so a caller chose it. Unset means "message".
export type AttachmentOrigin = "template" | "message";

export type ChannelMessage = {
  readonly notificationType: string;
  readonly title: string;
  readonly body: string | undefined;
  readonly data: Readonly<Record<string, unknown>> | undefined;
  readonly locale?: string | undefined;
};

export type ChannelResult = {
  readonly status: "sent" | "failed" | "skipped";
  readonly error?: DeliveryErrorCode;
  // Only ever set to false: the provider accepted the message but did not confirm delivery.
  readonly confirmed?: false;
  readonly address?: string;
};

// Thrown by send() when the provider asks to come back later. The send job waits `delayMs` without
// using up a retry; where nothing can wait (inline send) it counts as a failed send.
export class ChannelDeferredError extends Error {
  constructor(readonly delayMs: number) {
    super("send_failed");
    this.name = "ChannelDeferredError";
  }
}

// Output of a channel's render step, passed into send(). Only channels that
// declare render() (email) produce one; inline channels (inApp) and channels
// without an expensive render step (in-memory or test channels) receive `undefined`.
export type RenderedMessage = {
  readonly html: string;
  readonly subject: string;
  readonly text?: string;
  readonly fromName?: string;
  readonly replyTo?: string;
  readonly attachments?: readonly EmailAttachmentRef[];
};

// `mode` decides how the delivery-service dispatches a channel:
//   inline — sent synchronously inside notify() (inApp: DB insert + SSE).
//   queued — sent asynchronously via the delivery.send job, which also runs
//            the channel's render().
export const DELIVERY_CHANNEL_MODES = ["inline", "queued"] as const;
export type DeliveryChannelMode = (typeof DELIVERY_CHANNEL_MODES)[number];

export type DeliveryChannel = {
  readonly name: string;
  readonly mode: DeliveryChannelMode;
  // Absent for channels addressed only through `route` (tenant-owned chat
  // targets): deliverToUser skips them without writing a no_address row.
  resolve?(userId: string, ctx: ChannelContext): Promise<string | null>;
  // "connection-name": the address is a tenant-chosen connection name (chat webhooks), not
  // personal data, so the attempt log keeps it unmasked. Absent = personal, masked.
  readonly addressKind?: "connection-name";
  render?(message: ChannelMessage, ctx: ChannelContext): Promise<RenderedMessage>;
  send(
    address: string,
    message: ChannelMessage,
    ctx: ChannelContext,
    rendered?: RenderedMessage,
  ): Promise<ChannelResult>;
  // Whether the person has read what this channel stored for that notify() call. Absent = the
  // channel cannot tell; no stored message counts as unread.
  wasRead?(db: DbConnection, message: DeliveredMessageRef): Promise<boolean>;
  // Retracts what this channel stored or showed for the occasion; absent = nothing to retract.
  // Returns the users whose view changed, so open sessions can reload; empty when nothing changed.
  withdraw?(
    db: TenantDb,
    args: { tenantId: TenantId; subjectKey: string },
  ): Promise<readonly string[]>;
};

export type DeliveredMessageRef = {
  readonly tenantId: TenantId;
  readonly userId: string;
  readonly notifyCallId: string;
};

// --- Delivery Log Entry ---

export type DeliveryLogEntry = {
  readonly tenantId: TenantId;
  readonly notificationType: string;
  readonly channel: string;
  readonly recipientId: string | null;
  readonly recipientAddress: string | null;
  readonly status: NotifyDeliveryStatus;
  readonly error: DeliveryErrorCode | null;
  readonly priority: NotifyPriority;
  readonly confirmed?: false;
  readonly idempotencyKey?: string;
  // For entries without a stored address (a blocked address): the hash the address search finds the row by.
  readonly addressHash?: string;
  readonly collectedIntoAttemptId?: string;
  // The absent person a substitute's copy went out for.
  readonly onBehalfOfUserId?: string;
  // The absences behind that copy, comma separated.
  readonly onBehalfAbsenceIds?: string;
  // The page the notification is about, as given by the caller's data.target.
  readonly targetScreenId?: string;
  readonly targetEntityId?: string;
};

// --- Delivery Service ---

export type DeliveryService = {
  notify(
    notificationType: string,
    options: NotifyOptions,
    user: SessionUser,
    tenantId: TenantId,
    jobDispatcher?: NotifyJobDispatcher,
    deliveryDb?: DbConnection,
    fileProviderResolver?: FileProviderResolver,
  ): Promise<NotifyDispatched>;
  logAttempt(entry: DeliveryLogEntry, deliveryDb?: DbConnection): Promise<void>;
};

// r.applyExtension options-shape: `name` is NOT part of the registration
// payload — collectChannels derives it from the usage's entityName instead.
export type DeliveryChannelPlugin = Omit<DeliveryChannel, "name">;

const OPTIONAL_FUNCTION_HOOKS = ["render", "resolve", "wasRead", "withdraw"] as const;

function hasOptionalHooks(o: object): boolean {
  const functionHooksValid = OPTIONAL_FUNCTION_HOOKS.every(
    (hook) =>
      !(hook in o) ||
      Reflect.get(o, hook) === undefined ||
      typeof Reflect.get(o, hook) === "function",
  );
  return (
    functionHooksValid &&
    (!("addressKind" in o) || o.addressKind === undefined || o.addressKind === "connection-name")
  );
}

export function isDeliveryChannelPlugin(o: unknown): o is DeliveryChannelPlugin {
  return (
    typeof o === "object" &&
    o !== null &&
    "mode" in o &&
    DELIVERY_CHANNEL_MODES.some((mode) => mode === o.mode) &&
    hasOptionalHooks(o) &&
    "send" in o &&
    typeof o.send === "function"
  );
}

// r.applyExtension options-shape, co-located since the framework never imports upward.
declare module "@cosmicdrift/kumiko-framework/engine" {
  interface KumikoExtensionOptionsMap {
    [DELIVERY_CHANNEL_EXTENSION]: DeliveryChannelPlugin;
    [DELIVERY_PLATFORM_MAIL_EXTENSION]: Readonly<Record<string, unknown>>;
  }
}
