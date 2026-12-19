import type { SseBroker } from "@cosmicdrift/kumiko-framework/api";
import type { DbConnection } from "@cosmicdrift/kumiko-framework/db";
import type {
  ConfigAccessor,
  EscapeHatchAuditSink,
  NotifyJobDispatcher,
  Registry,
  TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import type { FileContext } from "@cosmicdrift/kumiko-framework/files";
import type { Logger } from "@cosmicdrift/kumiko-framework/logging";
import type { EnvelopeCipher, SecretsContext } from "@cosmicdrift/kumiko-framework/secrets";
import type { Redis } from "ioredis";
import type { RateLimitConfig } from "./delivery-rate-limit.ts";
import type { KillSwitchResolver } from "./kill-switch.ts";
import type { DeliveryChannel } from "./types.ts";
import type { UnsubscribeLinkConfig } from "./unsubscribe-link.ts";

export type DeliveryServiceOptions = {
  readonly db: DbConnection;
  readonly registry: Registry;
  readonly sseBroker?: SseBroker;
  readonly channels: readonly DeliveryChannel[];
  readonly tenantUserIdsQuery?: string;
  readonly rateLimit?: RateLimitConfig;
  readonly isChannelKilled?: KillSwitchResolver; // returns true if channel is disabled for tenant
  // Redis handle used for idempotencyKey dedup. Falls back to rateLimit.redis.
  // Must be present whenever callers rely on idempotencyKey, otherwise notify()
  // throws at the callsite (silent no-op would be a correctness bug).
  readonly idempotencyRedis?: Redis;
  // Job dispatcher for async (queued-mode) channels: email/chat render+send
  // run in the delivery.send job. notify() may override it per
  // call. When neither is present, queued channels fall back to synchronous
  // inline delivery (job-less setups, unit tests).
  readonly jobRunner?: NotifyJobDispatcher;
  // Credentials source for inline-delivered chat channels (webhook URL / bot
  // token). Jobs get ctx.services.secrets from the job runner instead.
  readonly secrets?: SecretsContext;
  // Seals recipient address and message content inside queued job payloads (tenant scope).
  // Absent means the payload carries them as plaintext.
  readonly addressCipher?: EnvelopeCipher;
  // File storage for inline-delivered mails with attachments; jobs use their own ctx instead.
  readonly filesForTenant?: (tenantId: string) => FileContext | undefined;
  // Tenant config for inline rendering (mail layout reads tenant name, locale);
  // job-delivered mails get the same accessor from the job context's configFor.
  readonly tenantConfigFor?: (tenantId: TenantId) => ConfigAccessor;
  // Attributed escape-hatch audit for resolveUserIdsForTenant's ctx.systemDb —
  // absent means an unattributed warn log (see fallbackEscapeHatchReporter).
  readonly escapeHatchAuditSink?: EscapeHatchAuditSink;
  readonly log?: Logger;
  // Signs `data.unsubscribeUrl` for email notifications declared with `unsubscribe: true`.
  // The secret must be the one `createUnsubscribeRoutes` verifies with.
  readonly unsubscribeLinks?: UnsubscribeLinkConfig;
  // Last fallback of a notification template's locale, after the recipient's user.locale, the
  // notify() locale and the tenant's locale setting. Default "en".
  readonly defaultLocale?: string;
};
