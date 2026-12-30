import type { SseBroker } from "@cosmicdrift/kumiko-framework/api";
import {
  createSystemDbView,
  type DbConnection,
  type TenantDb,
} from "@cosmicdrift/kumiko-framework/db";
import type { ConfigAccessor, Registry, TenantId } from "@cosmicdrift/kumiko-framework/engine";
import { SYSTEM_TENANT_ID } from "@cosmicdrift/kumiko-framework/engine";
import { type FileContext, FileObjectMissingError } from "@cosmicdrift/kumiko-framework/files";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import { createFallbackLogger, type Logger } from "@cosmicdrift/kumiko-framework/logging";
import type { SecretsContext } from "@cosmicdrift/kumiko-framework/secrets";
import {
  type FileRefContent,
  FileStorageUnavailableError,
  readFileRefContent,
} from "../file-foundation/index.ts";
import {
  collectRendererPlugins,
  type MailPayload,
  RendererError,
  selectRendererPlugin,
} from "../renderer-foundation/index.ts";
import { FALLBACK_LOCALE } from "../template-resolver/contract.ts";
import type { EmailAttachmentRef, RenderedPdfAttachmentRef } from "./attachment-ref.ts";
import { DELIVERY_CHANNEL_EXTENSION, DELIVERY_PLATFORM_MAIL_EXTENSION } from "./constants.ts";
import { currentNotificationType } from "./notification-type-aliases.ts";
import type { AttachmentOrigin, ChannelContext, RenderedMail } from "./types.ts";

export function hasMailRenderer(registry: Registry): boolean {
  return collectRendererPlugins(registry).some((plugin) => plugin.kinds.includes("mail"));
}

/** True when the mail of this notification wears the look of the app's operator, not of the recipient's administration. */
export function isPlatformNotification(registry: Registry, notificationType: string): boolean {
  const current = currentNotificationType(registry, notificationType);
  const entry = registry.getAllNotifications().get(current)?.catalog;
  if (entry?.sender !== undefined) return entry.sender === "platform";
  // Security mails are about the account at the operator, unless they go to an address without one.
  const operatorMail =
    (entry?.kind === "security" && entry.audience !== "address") ||
    registry
      .getExtensionUsages(DELIVERY_PLATFORM_MAIL_EXTENSION)
      .some((usage) => currentNotificationType(registry, usage.entityName) === current);
  // An app without a platform brand has no operator look to give them; its system tenant has no name.
  return (
    operatorMail &&
    collectRendererPlugins(registry).some((plugin) => plugin.hasPlatformBrand === true)
  );
}

export function createTemplateMailRenderer(
  db: DbConnection | TenantDb,
  registry: Registry,
  tenantId: TenantId,
  config: ConfigAccessor | undefined,
  platformConfig?: ConfigAccessor,
): (payload: MailPayload) => Promise<RenderedMail> {
  return async (payload) => {
    const plugin = selectRendererPlugin(collectRendererPlugins(registry), "mail");
    // A mail of the operator renders wholly as the system tenant: name, logo, color, layout and
    // config all come from one brand, never a mix with the recipient's administration.
    const asPlatform = isPlatformNotification(registry, payload.slug);
    const renderTenantId = asPlatform ? SYSTEM_TENANT_ID : tenantId;
    const renderConfig = asPlatform ? platformConfig : config;
    const response = await plugin.render(
      { kind: "mail", payload },
      {
        db,
        registry,
        tenantId: renderTenantId,
        ...(renderConfig !== undefined && { config: renderConfig }),
      },
    );
    if (response.kind !== "mail") {
      throw new RendererError(
        `[delivery] renderer "${plugin.name}" answered a mail request with kind "${response.kind}"`,
        "other",
      );
    }
    return {
      subject: response.subject,
      html: response.html,
      text: response.text,
      ...(response.previewText !== undefined && { previewText: response.previewText }),
      ...(response.fromName !== undefined && { fromName: response.fromName }),
      ...(response.replyTo !== undefined && { replyTo: response.replyTo }),
      ...(response.attachments !== undefined && { attachments: response.attachments }),
      ...(response.layout !== undefined && { layout: response.layout }),
    };
  };
}

const INLINE_IMAGE_CONTENT_TYPE_PREFIX = "image/";
const PDF_CONTENT_TYPE = "application/pdf";

// Renders at send time so the job payload carries variables, not bytes. A failure throws:
// the send job retries instead of mailing without the document the recipient expects.
function createPdfRenderer(
  db: DbConnection | TenantDb,
  registry: Registry,
  tenantId: TenantId,
  config: ConfigAccessor | undefined,
  filesForTenant: (tenantId: string) => FileContext | undefined,
) {
  return async (ref: RenderedPdfAttachmentRef) => {
    const plugin = selectRendererPlugin(collectRendererPlugins(registry), "document-pdf");
    const response = await plugin.render(
      {
        kind: "document-pdf",
        payload: {
          slug: ref.templateSlug,
          locale: ref.locale ?? FALLBACK_LOCALE,
          variables: ref.variables,
        },
      },
      { db, registry, tenantId, filesForTenant, ...(config !== undefined && { config }) },
    );
    if (response.kind !== "document-pdf") {
      throw new RendererError(
        `[delivery] renderer "${plugin.name}" answered a document-pdf request with kind "${response.kind}"`,
        "other",
      );
    }
    return { content: response.pdfBytes, contentType: PDF_CONTENT_TYPE };
  };
}

// A decorative inline image (logo) of a tenant without file storage must not fail the whole mail;
// a file ref whose object is gone is permanent, so it is skipped too; transient read errors rethrow
// so the send job retries.
async function readInlineImageOrNull(
  fileRefId: string,
  read: () => Promise<FileRefContent | null>,
): Promise<FileRefContent | null> {
  try {
    return await read();
  } catch (err) {
    if (!(err instanceof FileStorageUnavailableError || err instanceof FileObjectMissingError)) {
      throw err;
    }
    createFallbackLogger("delivery").warn("inline image could not be read, sending without it", {
      fileRefId,
      errorName: err.name,
    });
    return null;
  }
}

// Inline images and file attachments the renderer took from a template may come from the system
// tenant (system template or tenant override of one). A file ref from notify data stays limited to
// the job's own tenant, since a caller picks it. Inline content that is not an image is dropped, so
// a swapped fileRef id cannot smuggle a document into the mail body.
export function createEmailAttachmentReader(
  db: DbConnection | TenantDb,
  registry: Registry,
  tenantId: TenantId,
  config: ConfigAccessor | undefined,
  filesForTenant: (tenantId: string) => FileContext | undefined,
): NonNullable<ChannelContext["readAttachment"]> {
  const renderPdf = createPdfRenderer(db, registry, tenantId, config, filesForTenant);
  return async (ref: EmailAttachmentRef, origin: AttachmentOrigin = "message") => {
    if (ref.kind === "rendered-pdf") return renderPdf(ref);
    const readRef = () =>
      readFileRefContent({
        db,
        filesForTenant,
        fileRefId: ref.fileRefId,
        allowedTenantIds:
          ref.kind === "file" && origin === "message" ? [tenantId] : [tenantId, SYSTEM_TENANT_ID],
      });
    const found =
      ref.kind === "inline" ? await readInlineImageOrNull(ref.fileRefId, readRef) : await readRef();
    if (found === null) return null;
    if (ref.kind === "inline" && !found.contentType.startsWith(INLINE_IMAGE_CONTENT_TYPE_PREFIX)) {
      return null;
    }
    return { content: found.content, contentType: found.contentType };
  };
}

// Build the per-tenant context a channel's resolve/render/send receives.
// Shared by the synchronous delivery-service path and the async job handlers
// (which pass sseBroker=undefined — only the inline inApp channel uses SSE,
// and it never runs through a job).
export function buildChannelContext(
  db: DbConnection,
  registry: Registry,
  sseBroker: SseBroker | undefined,
  tenantId: TenantId,
  secrets?: SecretsContext,
  tenantConfig?: ConfigAccessor,
  options: {
    readonly filesForTenant?: ((tenantId: string) => FileContext | undefined) | undefined;
    readonly idempotencyKey?: string | undefined;
    readonly log?: Pick<Logger, "warn"> | undefined;
    readonly notifyCallId?: string | undefined;
    readonly subjectKey?: string | undefined;
    readonly notifiedAtEpochMs?: number | undefined;
    readonly platformConfig?: ConfigAccessor | undefined;
  } = {},
): ChannelContext {
  const { filesForTenant, idempotencyKey, log, notifyCallId, subjectKey, platformConfig } = options;
  const { notifiedAtEpochMs } = options;
  return {
    db: createTenantDb({ db, tenantId, mode: "tenant" }),
    registry,
    sseBroker,
    tenantId,
    secrets,
    config: tenantConfig,
    ...(idempotencyKey !== undefined && { idempotencyKey }),
    ...(notifyCallId !== undefined && { notifyCallId }),
    ...(subjectKey !== undefined && { subjectKey }),
    ...(notifiedAtEpochMs !== undefined && { notifiedAtEpochMs }),
    ...(log !== undefined && { log }),
    renderMail: createTemplateMailRenderer(db, registry, tenantId, tenantConfig, platformConfig),
    ...(filesForTenant !== undefined && {
      readAttachment: createEmailAttachmentReader(
        db,
        registry,
        tenantId,
        tenantConfig,
        filesForTenant,
      ),
    }),
  };
}

// Only a channel whose own feature declares r.systemScope() gets the cross-tenant reader; every other
// channel, an app's own included, keeps the db of the message's tenant.
export function withSystemDbFor(
  ctx: ChannelContext,
  db: DbConnection,
  channelName: string,
): ChannelContext {
  const owner = ctx.registry
    .getExtensionUsages(DELIVERY_CHANNEL_EXTENSION)
    .find((usage) => usage.entityName === channelName)?.featureName;
  if (owner === undefined || ctx.registry.getFeature(owner)?.systemScope !== true) return ctx;
  return {
    ...ctx,
    systemDb: createSystemDbView(
      createTenantDb({
        db,
        tenantId: ctx.tenantId,
        mode: "system",
        reason:
          "a delivery channel of a system-scoped feature reaches one recipient's own rows in the other tenants they belong to, for example push devices across administrations",
      }),
    ),
  };
}
