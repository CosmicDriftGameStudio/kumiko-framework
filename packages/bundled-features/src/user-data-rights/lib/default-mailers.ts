// Default send*Email callbacks for the GDPR notifications, plus the anonymous
// deletion verify mail, which has no callback and is always sent from here.
// The app writes no callback code: it mounts delivery + channel-email (+ the template stack) and
// sets appExportDownloadUrl for export mails. Own send*Email options win over
// these defaults (opt-override in feature.ts).
//
// Export-ready/-failed and deletion-requested go through ctx.notify addressed
// to the user, so delivery resolves the address and the attempt row carries
// the recipientId the forget path erases. Deletion-executed cannot: the user
// is gone by then, and an attempt row written after the erasure would be new
// personal data. It renders the seeded template and sends it straight through the
// email channel (or, without one, the tenant's mail transport), with no delivery log.

import type { EmailTransport } from "@cosmicdrift/kumiko-bundled-features/channel-email";
import { MAIL_TRANSPORT_EXTENSION } from "@cosmicdrift/kumiko-bundled-features/mail-foundation";
import type { DbConnection } from "@cosmicdrift/kumiko-framework/db";
import type {
  ConfigAccessor,
  NotifyFn,
  NotifyOptions,
  Registry,
  TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { hasMailTranslations } from "@cosmicdrift/kumiko-framework/i18n";
import type { Logger } from "@cosmicdrift/kumiko-framework/logging";
import { TENANT_TIMEZONE_CONFIG_KEY } from "@cosmicdrift/kumiko-framework/pipeline";
import type { SecretsContext } from "@cosmicdrift/kumiko-framework/secrets";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import {
  buildChannelContext,
  collectChannels,
  DELIVERY_CHANNEL_EXTENSION,
  type DeliveryChannel,
  EMAIL_CHANNEL_NAME,
  zoneOrUtc,
} from "../../delivery/index.ts";
import { collectRendererPlugins, selectRendererPlugin } from "../../renderer-foundation/index.ts";
import { recipientTimeZone } from "../../shared/index.ts";
import {
  formatGdprMailTimestamp,
  type GdprMailLocale,
  normalizeGdprMailLocale,
} from "../email-templates.ts";
import type { SendDeletionRequestedEmailFn } from "../handlers/request-deletion.write.ts";
import { GdprMailNotificationTypes, gdprMailTemplateLocale } from "../mail-notifications.ts";
import type { SendExportFailedEmailFn, SendExportReadyEmailFn } from "../run-export-jobs.ts";
import type { SendDeletionExecutedEmailFn } from "../run-forget-cleanup.ts";

export type GdprMailDefaults = {
  readonly locale?: GdprMailLocale;
  readonly appName: string;
};

// The notify-based defaults need the delivery pipeline with an email channel.
export function isGdprMailDeliveryAvailable(registry: Registry): boolean {
  return registry
    .getExtensionUsages(DELIVERY_CHANNEL_EXTENSION)
    .some((usage) => usage.entityName === "email");
}

export function isMailTransportAvailable(registry: Registry): boolean {
  return registry.getExtensionUsages(MAIL_TRANSPORT_EXTENSION).length > 0;
}

export function isMailRendererAvailable(registry: Registry): boolean {
  return collectRendererPlugins(registry).some((plugin) => plugin.kinds.includes("mail"));
}

export type NotifyForTenant = (tenantId: TenantId) => NotifyFn;

// Per-recipient locale wins (user.locale); defaults.locale is the fallback
// for unknown/unsupported user.locale values (handlers put the request locale
// there, jobs the app's mailDefaults.locale); a locale without a template for
// this notification falls back to en.
function mailLocaleFor(
  notificationType: string,
  userLocale: string | null,
  defaults: GdprMailDefaults,
): string {
  const user = normalizeGdprMailLocale(userLocale);
  const preferred = user !== undefined && hasMailTranslations(user) ? user : defaults.locale;
  return gdprMailTemplateLocale(notificationType, preferred ?? "en");
}

// Delivery failures come back as results, not throws; the callers' best-effort
// handling only sees them if they throw.
async function notifyImmediately(
  notify: NotifyFn,
  notificationType: string,
  options: NotifyOptions,
): Promise<{ readonly sent: boolean }> {
  const result = await notify(notificationType, { ...options, immediate: true });
  const failed = result.deliveries.find((delivery) => delivery.status === "failed");
  if (failed) {
    throw new Error(`${notificationType} delivery failed: ${failed.error ?? "unknown"}`);
  }
  return { sent: result.deliveries.some((delivery) => delivery.status === "sent") };
}

export function makeDefaultExportReadyEmail(
  notifyFor: NotifyForTenant,
  defaults: GdprMailDefaults,
): SendExportReadyEmailFn {
  return async (args) => {
    const type = GdprMailNotificationTypes.exportReady;
    const locale = mailLocaleFor(type, args.userLocale, defaults);
    // immediate: the plain magic-link token must not land in a delivery job payload.
    await notifyImmediately(notifyFor(args.tenantId), type, {
      to: args.userId,
      locale,
      data: {
        appName: defaults.appName,
        actionUrl: args.downloadUrl,
        validUntil: formatGdprMailTimestamp(args.expiresAt, locale, args.userTimeZone ?? undefined),
        accountEmail: args.userEmail,
        ...(args.requestedAt !== undefined && {
          requestedAt: formatGdprMailTimestamp(
            args.requestedAt,
            locale,
            args.userTimeZone ?? undefined,
          ),
        }),
      },
    });
  };
}

export function makeDefaultExportFailedEmail(
  notifyFor: NotifyForTenant,
  defaults: GdprMailDefaults,
): SendExportFailedEmailFn {
  return async (args) => {
    const type = GdprMailNotificationTypes.exportFailed;
    const locale = mailLocaleFor(type, args.userLocale, defaults);
    await notifyImmediately(notifyFor(args.tenantId), type, {
      to: args.userId,
      locale,
      data: {
        appName: defaults.appName,
        accountEmail: args.userEmail,
        ...(args.requestedAt !== undefined && {
          requestedAt: formatGdprMailTimestamp(
            args.requestedAt,
            locale,
            args.userTimeZone ?? undefined,
          ),
        }),
      },
    });
  };
}

export function makeDefaultDeletionRequestedEmail(
  notify: NotifyFn,
  defaults: GdprMailDefaults,
): SendDeletionRequestedEmailFn {
  return async (args) => {
    const type = GdprMailNotificationTypes.deletionRequested;
    const locale = mailLocaleFor(type, args.userLocale, defaults);
    const options: NotifyOptions = {
      to: args.userId,
      locale,
      data: {
        appName: defaults.appName,
        deletionDate: formatGdprMailTimestamp(
          args.gracePeriodEnd,
          locale,
          args.userTimeZone ?? undefined,
        ),
        accountEmail: args.userEmail,
        requestedAt: formatGdprMailTimestamp(
          Temporal.Now.instant().toString(),
          locale,
          args.userTimeZone ?? undefined,
        ),
        ...(args.cancelUrl !== undefined
          ? { cancelUrl: args.cancelUrl }
          : { signInToCancel: "true" }),
      },
    };
    // immediate: the cancel token must not land in a delivery job payload.
    if (args.cancelUrl === undefined) {
      await notify(type, options);
      return;
    }
    // The caller ends the sessions once the link is out, so a skipped mail may not pass as sent.
    const { sent } = await notifyImmediately(notify, type, options);
    if (!sent) throw new Error(`${type} was not sent`);
  };
}

export type DeletionVerificationMailArgs = {
  readonly email: string;
  readonly userLocale: string | null;
  readonly userTimeZone?: string | null;
  readonly verifyUrl: string;
  readonly expiresAt: string;
  readonly graceDays: number;
};

export async function sendDefaultDeletionVerificationEmail(
  notify: NotifyFn,
  defaults: GdprMailDefaults,
  args: DeletionVerificationMailArgs,
): Promise<void> {
  const type = GdprMailNotificationTypes.deletionVerification;
  const locale = mailLocaleFor(type, args.userLocale, defaults);
  // Deferred after commit like the auth magic links: an immediate send in the
  // request is the enumeration timing oracle.
  await notify(type, {
    route: { email: args.email },
    locale,
    priority: "critical",
    data: {
      appName: defaults.appName,
      actionUrl: args.verifyUrl,
      validUntil: formatGdprMailTimestamp(args.expiresAt, locale, args.userTimeZone ?? undefined),
      accountEmail: args.email,
      graceDays: String(args.graceDays),
    },
  });
}

export type DeletionExecutedMailDeps = {
  readonly registry: Registry;
  readonly db: DbConnection;
  /** Used only when no email delivery channel is mounted. */
  readonly resolveTransport: (tenantId: string) => Promise<EmailTransport>;
  readonly configFor: (tenantId: TenantId) => ConfigAccessor | undefined;
  readonly secrets?: SecretsContext;
  /** The operator's emergency stop for email; absent = never stopped. */
  readonly isEmailStopped?: (tenantId: TenantId) => Promise<boolean>;
  readonly log?: Pick<Logger, "warn">;
};

function emailChannelOf(registry: Registry): DeliveryChannel | undefined {
  return collectChannels(registry).find((channel) => channel.name === EMAIL_CHANNEL_NAME);
}

export function makeDefaultDeletionExecutedEmail(
  deps: DeletionExecutedMailDeps,
  defaults: GdprMailDefaults,
): SendDeletionExecutedEmailFn {
  return async (args) => {
    // The user is global, but the mail transport is tenant-specific, so use the
    // first membership's transport. An orphan user has no tenant identity, so no
    // transport can be resolved and the mail is omitted.
    const tenantId = args.tenantIds[0];
    if (tenantId === undefined) {
      // skip: orphan user has no tenant whose transport could send the mail
      return;
    }
    if (await deps.isEmailStopped?.(tenantId)) {
      deps.log?.warn("deletion-executed mail not sent: the email channel is stopped", { tenantId });
      // skip: the operator's emergency stop holds back every mail; the deletion itself is done
      return;
    }
    const type = GdprMailNotificationTypes.deletionExecuted;
    const locale = mailLocaleFor(type, args.userLocale, defaults);
    const plugin = selectRendererPlugin(collectRendererPlugins(deps.registry), "mail");
    const config = deps.configFor(tenantId);
    const timeZone = recipientTimeZone(
      { timezone: args.userTimeZone },
      zoneOrUtc(await config?.(TENANT_TIMEZONE_CONFIG_KEY)),
    );
    const rendered = await plugin.render(
      {
        kind: "mail",
        payload: {
          slug: type,
          locale,
          variables: {
            appName: defaults.appName,
            executedAt: formatGdprMailTimestamp(args.executedAt, locale, timeZone),
            accountEmail: args.userEmail,
          },
        },
      },
      {
        db: deps.db,
        registry: deps.registry,
        tenantId,
        ...(config !== undefined && { config }),
      },
    );
    if (rendered.kind !== "mail") {
      throw new Error(`deletion-executed mail: renderer answered with kind "${rendered.kind}"`);
    }
    // The channel picks the same transport as every other mail of this notification
    // (the app transport unless it is declared tenantTransport), so a tenant without
    // its own mail provider still gets the confirmation. channel.send writes no attempt row.
    const channel = emailChannelOf(deps.registry);
    if (channel !== undefined) {
      const result = await channel.send(
        args.userEmail,
        {
          notificationType: type,
          title: rendered.subject,
          body: undefined,
          data: undefined,
          locale,
        },
        buildChannelContext(deps.db, deps.registry, undefined, tenantId, deps.secrets, config),
        { subject: rendered.subject, html: rendered.html, text: rendered.text },
      );
      if (result.status === "failed") {
        // A provider or credential failure must make the deletion job fail visibly.
        throw new Error(`deletion-executed mail not sent: ${result.error ?? result.status}`);
      }
      // skip: the channel sent it or skipped a placeholder address; the transport fallback below is for apps without a channel
      return;
    }
    const transport = await deps.resolveTransport(tenantId);
    await transport.send({
      to: args.userEmail,
      subject: rendered.subject,
      html: rendered.html,
      text: rendered.text,
    });
  };
}
