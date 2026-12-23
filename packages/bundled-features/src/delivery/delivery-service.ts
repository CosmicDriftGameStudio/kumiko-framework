import {
  assertNotificationVariables,
  type NotifyPriority,
} from "@cosmicdrift/kumiko-framework/engine";
import { createFallbackLogger } from "@cosmicdrift/kumiko-framework/logging";
import { assertNotifyTargetsOwnTenant } from "@cosmicdrift/kumiko-framework/pipeline";
import { fileContextFromResolver } from "../file-foundation/index.ts";
import { isSecurityMail } from "./address-block.ts";
import { logAttempt } from "./attempt-log.ts";
import { deliverDirect, deliverToRecipients } from "./delivery-fan-out.ts";
import {
  claimDeliveryIdempotency,
  jobIdempotencyKeyFor,
  releaseIdempotencyIfNothingDelivered,
} from "./delivery-idempotency.ts";
import { registerDeliveryRateLimitScript } from "./delivery-rate-limit.ts";
import { type DeliveryRuntime, logSkip, type NotifyRun } from "./delivery-run.ts";
import type { DeliveryServiceOptions } from "./delivery-service-options.ts";
import { assertSubjectKey } from "./delivery-withdrawal.ts";
import { createMailLinks } from "./mail-links.ts";
import { catalogEntryOf } from "./notification-catalog.ts";
import { targetOf } from "./notification-link.ts";
import { createTemplateContextResolver } from "./template-context.ts";
import type { DeliveryService } from "./types.ts";

export { collectChannels } from "./delivery-channels.ts";

export function createDeliveryService(options: DeliveryServiceOptions): DeliveryService {
  const { db, registry, channels, rateLimit, idempotencyRedis, jobRunner, filesForTenant } =
    options;
  const idemRedis = idempotencyRedis ?? rateLimit?.redis;
  const logError = createFallbackLogger("delivery", options.log);
  const service: DeliveryRuntime = {
    ...options,
    logError,
    templateResolver: createTemplateContextResolver(registry, options.defaultLocale),
    withMailLinks: createMailLinks({ registry, links: options.unsubscribeLinks, log: logError }),
  };

  if (rateLimit) registerDeliveryRateLimitScript(rateLimit.redis);

  return {
    async notify(
      notificationType,
      options,
      _user,
      tenantId,
      jobDispatcher,
      deliveryDb,
      fileProviderResolver,
    ) {
      assertNotifyTargetsOwnTenant(options, tenantId);
      assertNotificationVariables(registry, notificationType, options.data);
      const { to, route, data, idempotencyKey, subjectKey } = options;
      assertSubjectKey(notificationType, subjectKey);
      const priority: NotifyPriority = options.priority ?? "normal";
      const run: NotifyRun = {
        service,
        tenantId,
        notificationType,
        priority,
        data,
        catalogEntry: catalogEntryOf(registry, notificationType),
        isSecurity: isSecurityMail(registry, notificationType, priority),
        db: deliveryDb ?? db,
        deliveries: [],
        jobDispatcher: options.immediate ? undefined : (jobDispatcher ?? jobRunner),
        locale: options.locale,
        channelNames: options.channels === undefined ? undefined : new Set(options.channels),
        killSwitchVerdicts: new Map(),
        templateContexts: new Map(),
        jobIdempotencyKey: jobIdempotencyKeyFor(channels, idempotencyKey, route),
        idempotencyKey,
        callId: crypto.randomUUID(),
        notifiedAtEpochMs: Date.now(),
        subjectKey,
        ...targetOf(data),
        filesForTenant:
          fileProviderResolver === undefined
            ? filesForTenant
            : (fileTenantId) => fileContextFromResolver(fileProviderResolver, fileTenantId),
      };

      if (
        idempotencyKey &&
        !(await claimDeliveryIdempotency(idemRedis, tenantId, idempotencyKey))
      ) {
        await logSkip(run, "*", options.recipientId ?? null, "duplicate_idempotency_key");
        return { kind: "dispatched", deliveries: run.deliveries };
      }

      try {
        if (route) {
          await deliverDirect(run, route, options.recipientId ?? null);
        } else if (to !== undefined) {
          await deliverToRecipients(run, to);
        }
      } finally {
        await releaseIdempotencyIfNothingDelivered({
          redis: idemRedis,
          log: logError,
          tenantId,
          key: idempotencyKey,
          deliveries: run.deliveries,
          notificationType,
        });
      }
      return { kind: "dispatched", deliveries: run.deliveries };
    },
    async logAttempt(entry, deliveryDb) {
      await logAttempt(deliveryDb ?? db, registry, entry);
    },
  };
}
