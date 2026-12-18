import type { SseBroker } from "@cosmicdrift/kumiko-framework/api";
import type { DbConnection } from "@cosmicdrift/kumiko-framework/db";
import type {
  ConfigAccessor,
  DeliveryErrorCode,
  EscapeHatchAuditSink,
  NotificationTemplateContext,
  NotifyDelivery,
  NotifyDispatched,
  NotifyJobDispatcher,
  NotifyOptions,
  NotifyPriority,
  Registry,
  TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { assertNotificationVariables } from "@cosmicdrift/kumiko-framework/engine";
import { InternalError } from "@cosmicdrift/kumiko-framework/errors";
import type { FileContext } from "@cosmicdrift/kumiko-framework/files";
import { createFallbackLogger, type Logger } from "@cosmicdrift/kumiko-framework/logging";
import { assertNotifyTargetsOwnTenant } from "@cosmicdrift/kumiko-framework/pipeline";
import type { EnvelopeCipher, SecretsContext } from "@cosmicdrift/kumiko-framework/secrets";
import { generateId } from "@cosmicdrift/kumiko-framework/utils";
import type { Redis } from "ioredis";
import { fileContextFromResolver } from "../file-foundation/index.ts";
import { collectExtensionOptions, errorKindOf } from "../shared/index.ts";
import {
  resolveSubstituteCopies,
  type SubstituteCopy,
  tenantToday,
} from "./absence-substitutes.ts";
import {
  blockedAddressEntry,
  isSecurityMail,
  loadBlockedAddresses,
  mailAddressHash,
} from "./address-block.ts";
import { appendAttemptEvent, logAttempt } from "./attempt-log.ts";
import { buildChannelContext, withSystemDbFor } from "./channel-context.ts";
import { collectedMailHoursOf } from "./collected-mail-hours.ts";
import { type CollectedOrigin, collectedOriginFor } from "./collected-origin.ts";
import {
  COLLECTED_MAIL_NOTIFICATION,
  DELIVERY_CHANNEL_EXTENSION,
  DeliveryJobs,
  deliveryPriorityRank,
} from "./constants.ts";
import type { AddressOptOutKey } from "./db/queries/address-opt-outs.ts";
import { type NotificationPolicyRow, selectNotificationPolicies } from "./db/queries/policies.ts";
import type { NotificationPreferenceRow } from "./db/queries/preferences.ts";
import { isHeldNow } from "./delivery-hold.ts";
import {
  claimDeliveryIdempotency,
  jobIdempotencyKeyFor,
  releaseIdempotencyIfNothingDelivered,
} from "./delivery-idempotency.ts";
import { buildChannelMessage } from "./delivery-message.ts";
import {
  checkDeliveryRateLimit,
  type RateLimitConfig,
  registerDeliveryRateLimitScript,
} from "./delivery-rate-limit.ts";
import {
  assertNotBroadcastSubjectKey,
  assertSubjectKey,
  BROADCAST_NOTIFICATION_PREFIX,
} from "./delivery-withdrawal.ts";
import { sealJobContent } from "./job-content-seal.ts";
import { type KillSwitchResolver, killSwitchVerdictOf } from "./kill-switch.ts";
import { createMailLinks } from "./mail-links.ts";
import {
  catalogEntryOf,
  catalogPreferenceVerdict,
  isChannelAllowedByCatalog,
  overridesOptOut,
  preferenceTypeNamesFor,
} from "./notification-catalog.ts";
import {
  hasExplicitOptIn,
  isChannelEnabledByPreferences,
  loadPreferencesByUser,
  type PreferencesByUser,
} from "./notification-preference-gate.ts";
import { notificationTypeNames } from "./notification-type-aliases.ts";
import { isAddressSuppressed, loadSuppressedAddresses } from "./suppressed-addresses.ts";
import { createTemplateContextResolver, TENANT_LOCALE_CONFIG_KEY } from "./template-context.ts";
import { resolveUserIdsForTenant } from "./tenant-recipients.ts";
import {
  type ChannelContext,
  type ChannelMessage,
  type ChannelResult,
  type DeliveryChannel,
  type DeliveryLogEntry,
  type DeliveryService,
  isDeliveryChannelPlugin,
  type RenderedMessage,
} from "./types.ts";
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

// Build channel list from registry extension usages
export function collectChannels(registry: Registry): DeliveryChannel[] {
  return collectExtensionOptions(registry, DELIVERY_CHANNEL_EXTENSION, isDeliveryChannelPlugin);
}

export function createDeliveryService(options: DeliveryServiceOptions): DeliveryService {
  const {
    db,
    registry,
    sseBroker,
    channels,
    tenantUserIdsQuery,
    rateLimit,
    isChannelKilled,
    idempotencyRedis,
    jobRunner,
    secrets,
    addressCipher,
    filesForTenant,
    tenantConfigFor,
    escapeHatchAuditSink,
    log,
    unsubscribeLinks,
    defaultLocale,
  } = options;
  const templateContexts = createTemplateContextResolver(registry, defaultLocale);
  const idemRedis = idempotencyRedis ?? rateLimit?.redis;
  const logError = createFallbackLogger("delivery", log);
  const withMailLinks = createMailLinks({ registry, links: unsubscribeLinks, log: logError });

  if (rateLimit) registerDeliveryRateLimitScript(rateLimit.redis);

  const tenantRecipientDeps = { registry, tenantUserIdsQuery, escapeHatchAuditSink, log: logError };

  // State of one notify() call: collects the per-channel outcome returned to
  // the caller. Passed explicitly — the service itself is shared across calls.
  type NotifyRun = {
    // All DB work of the call runs here: inside a write transaction the caller passes the
    // outside-tx pool, because the app pool's slots may all be held by waiting write txs.
    readonly db: DbConnection;
    readonly deliveries: NotifyDelivery[];
    readonly jobDispatcher: NotifyJobDispatcher | undefined;
    readonly locale: string | undefined;
    readonly channelNames: ReadonlySet<string> | undefined;
    // Set only when exactly one channel carries the call: the queued job may then free
    // the key on terminal failure without risking a duplicate send on another channel.
    readonly jobIdempotencyKey: string | undefined;
    // The caller's key as given, stamped on every attempt the call logs.
    readonly idempotencyKey: string | undefined;
    readonly callId: string;
    readonly subjectKey: string | undefined;
    readonly filesForTenant: ((tenantId: string) => FileContext | undefined) | undefined;
    // One kill-switch lookup per tenant and channel per notify() call.
    readonly killSwitchVerdicts: Map<string, Promise<boolean>>;
    // One language lookup per tenant and recipient per notify() call, shared by all channels.
    readonly templateContexts: Map<string, Promise<NotificationTemplateContext>>;
    // Set on the derived run of a substitute's copy; every attempt of that copy names the absent person.
    readonly onBehalf?: SubstituteCopy;
  };

  function recordDelivery(
    run: NotifyRun,
    entry: DeliveryLogEntry,
    deliveryAttemptId?: string,
  ): void {
    run.deliveries.push({
      channel: entry.channel,
      recipientId: entry.recipientId,
      status: entry.status,
      error: entry.error,
      ...(entry.confirmed === false && { confirmed: entry.confirmed }),
      ...(deliveryAttemptId !== undefined && { deliveryAttemptId }),
    });
  }

  // Single-shot terminal log (inline channels, skips, idempotency dups). Async
  // attempts instead append a queued event up front and a terminal event from
  // the send job — see deliverViaChannel + jobs.ts.
  function withIdempotencyKey(run: NotifyRun, entry: DeliveryLogEntry): DeliveryLogEntry {
    return {
      ...entry,
      ...(run.idempotencyKey !== undefined && { idempotencyKey: run.idempotencyKey }),
      ...(run.onBehalf !== undefined && { onBehalfOfUserId: run.onBehalf.onBehalfOfUserId }),
    };
  }

  async function logDelivery(
    run: NotifyRun,
    entry: DeliveryLogEntry,
    chosenAttemptId?: string,
  ): Promise<void> {
    const stamped = withIdempotencyKey(run, entry);
    const attemptId = await logAttempt(run.db, registry, stamped, chosenAttemptId);
    recordDelivery(run, stamped, attemptId);
  }

  // The stored/returned error is only the code; the redacted message goes to the log.
  async function logInlineFailure(
    run: NotifyRun,
    args: {
      readonly channel: DeliveryChannel;
      readonly address: string;
      readonly tenantId: TenantId;
      readonly recipientId: string | null;
      readonly notificationType: string;
      readonly priority: NotifyPriority;
    },
    code: DeliveryErrorCode,
    err: unknown,
    attemptId: string,
  ): Promise<void> {
    logError.error(`${args.channel.name} ${code}: ${errorKindOf(err)}`, {
      notificationType: args.notificationType,
      channel: args.channel.name,
    });
    await logDelivery(
      run,
      {
        tenantId: args.tenantId,
        notificationType: args.notificationType,
        channel: args.channel.name,
        recipientId: args.recipientId,
        recipientAddress: args.address,
        status: "failed",
        error: code,
        priority: args.priority,
      },
      attemptId,
    );
  }

  // Deliver one resolved (channel, address) pair. Inline channels (inApp) and
  // the no-job-runner fallback render + send synchronously and log the terminal
  // status. Queued channels (email, chat) record a `queued` attempt up front and
  // hand off to the delivery.send job, which appends the
  // terminal event on the same attempt stream.
  type DeliverArgs = {
    run: NotifyRun;
    channel: DeliveryChannel;
    address: string;
    message: ChannelMessage;
    channelCtx: ChannelContext;
    tenantId: TenantId;
    recipientId: string | null;
    notificationType: string;
    priority: NotifyPriority;
    recipientIsUser?: boolean;
    origin?: CollectedOrigin;
  };

  async function enqueueSend(args: DeliverArgs): Promise<void> {
    const {
      run,
      channel,
      address,
      message,
      tenantId,
      recipientId,
      notificationType,
      priority,
      recipientIsUser,
      origin,
    } = args;
    if (!run.jobDispatcher || !addressCipher) {
      throw new InternalError({
        message: "delivery: queued send without job dispatcher or cipher",
      });
    }
    // Async hand-off: record the attempt as queued, then dispatch the send
    // job — the terminal sent/failed event is appended by the job, not here.
    const queuedEntry = withIdempotencyKey(run, {
      tenantId,
      notificationType,
      channel: channel.name,
      recipientId,
      recipientAddress: address,
      status: "queued",
      error: null,
      priority,
    });
    const deliveryAttemptId = await logAttempt(run.db, registry, queuedEntry);
    try {
      await run.jobDispatcher.dispatch(
        DeliveryJobs.send,
        {
          channelName: channel.name,
          ...(await sealJobContent(
            { address, message, ...(origin !== undefined && { origin }) },
            tenantId,
            addressCipher,
          )),
          tenantId,
          recipientId,
          notificationType,
          deliveryAttemptId,
          priority,
          ...(run.jobIdempotencyKey !== undefined && { idempotencyKey: run.jobIdempotencyKey }),
          ...(run.idempotencyKey !== undefined && { notifyIdempotencyKey: run.idempotencyKey }),
          notifyCallId: run.callId,
          ...(run.subjectKey !== undefined && { subjectKey: run.subjectKey }),
          // Every type: a hold released with "discard" drops by queue time, catalog entry or not.
          queuedAt: Date.now(),
          // The collected mail has no catalog entry, yet its send job re-checks the person too.
          ...(recipientIsUser === true &&
            (catalogEntryOf(registry, notificationType) !== undefined ||
              notificationType === COLLECTED_MAIL_NOTIFICATION) && { recipientIsUser: true }),
        },
        { priority: deliveryPriorityRank[priority] },
      );
    } catch (err) {
      // Closes the queued attempt on its own stream: a rethrow would make deliverToUser log a
      // second, separate failed attempt and leave this one queued forever.
      const { onBehalfOfUserId: _firstEventOnly, ...queuedWithoutOrigin } = queuedEntry;
      const failedEntry: DeliveryLogEntry = {
        ...queuedWithoutOrigin,
        status: "failed",
        error: "channel_error",
      };
      logError.error(`${channel.name} job dispatch failed: ${errorKindOf(err)}`, {
        notificationType,
        channel: channel.name,
      });
      await appendAttemptEvent(run.db, registry, deliveryAttemptId, failedEntry);
      recordDelivery(run, failedEntry, deliveryAttemptId);
      return;
    }
    recordDelivery(run, queuedEntry, deliveryAttemptId);
  }

  async function sendInline(args: DeliverArgs): Promise<void> {
    const {
      run,
      channel,
      address,
      message,
      channelCtx,
      tenantId,
      recipientId,
      notificationType,
      priority,
    } = args;
    // Inline (inApp), no job runner, or no address cipher: render and send synchronously so no
    // plaintext address lands in a job payload.
    // Chosen before the send: a mail carries it as a header and the log row is written under it.
    const attemptId = generateId();
    const sendCtx = { ...channelCtx, deliveryAttemptId: attemptId };
    let rendered: RenderedMessage | undefined;
    if (channel.render) {
      try {
        rendered = await channel.render(message, sendCtx);
      } catch (err) {
        await logInlineFailure(run, args, "render_failed", err, attemptId);
        // skip: logInlineFailure recorded and logged the failure
        return;
      }
    }
    let result: ChannelResult;
    try {
      result = await channel.send(address, message, sendCtx, rendered);
    } catch (err) {
      await logInlineFailure(run, args, "send_failed", err, attemptId);
      // skip: logInlineFailure recorded and logged the failure
      return;
    }
    const sentEntry: DeliveryLogEntry = {
      tenantId,
      notificationType,
      channel: channel.name,
      recipientId,
      recipientAddress: result.address ?? address,
      status: result.status,
      error: result.error ?? null,
      priority,
      ...(result.confirmed === false && { confirmed: result.confirmed }),
    };
    // The message is out: a throwing log write must not reach the caller's catch, which
    // would book "failed" and free the idempotency key so a retry sends it twice.
    try {
      await logDelivery(run, sentEntry, attemptId);
    } catch (err) {
      logError.error(`${channel.name} sent but attempt log failed: ${errorKindOf(err)}`, {
        notificationType,
        channel: channel.name,
      });
      recordDelivery(run, withIdempotencyKey(run, sentEntry));
    }
  }

  async function deliverViaChannel(args: DeliverArgs): Promise<void> {
    if (args.channel.mode === "queued" && args.run.jobDispatcher && addressCipher) {
      await enqueueSend(args);
    } else if (await heldWithoutJobRunner(args)) {
      const addressHash = mailAddressHash(args.channel.name, args.address);
      await logDelivery(args.run, {
        tenantId: args.tenantId,
        notificationType: args.notificationType,
        channel: args.channel.name,
        recipientId: args.recipientId,
        recipientAddress: null,
        status: "skipped",
        error: "held",
        priority: args.priority,
        ...(addressHash !== undefined && { addressHash }),
      });
    } else {
      await sendInline(args);
    }
  }

  // Without a job runner nothing can wait, so a hold on a queued channel skips the message.
  async function heldWithoutJobRunner(args: DeliverArgs): Promise<boolean> {
    if (args.channel.mode !== "queued") return false;
    return isHeldNow(args.run.db, registry, {
      tenantId: args.tenantId,
      channel: args.channel.name,
      notificationType: args.notificationType,
    });
  }

  // Resolved per recipient for every template: arity cannot tell whether a wrapped, bound or
  // defaulted template reads the context. A catalog notification gets it without a template too,
  // because its mail footer and the default mail template render in the recipient's language.
  async function templateContextFor(
    run: NotifyRun,
    tenantId: TenantId,
    userId: string | null,
    notificationType: string,
    channelName: string,
  ): Promise<NotificationTemplateContext | undefined> {
    const templateFn = registry.getAllNotifications().get(notificationType)?.templates?.[
      channelName
    ];
    if (templateFn === undefined && catalogEntryOf(registry, notificationType) === undefined) {
      return undefined;
    }
    const key = `${tenantId}\u0000${userId ?? ""}`;
    let context = run.templateContexts.get(key);
    if (context === undefined) {
      const tenantConfig = tenantConfigFor?.(tenantId);
      context = templateContexts.forRecipient({
        db: run.db,
        userId,
        requestedLocale: run.locale,
        tenantLocale: async () =>
          tenantConfig === undefined ? undefined : tenantConfig(TENANT_LOCALE_CONFIG_KEY),
      });
      run.templateContexts.set(key, context);
    }
    return context;
  }

  const requiresOptIn = (notificationType: string) =>
    registry.getAllNotifications().get(notificationType)?.requiresOptIn === true;

  // With a catalog entry only kind "security" overrides an opt-out; without one the caller's
  // critical priority still does.

  const recipientChannelKey = (userId: string, channelName: string) => `${userId}|${channelName}`;

  // Without explicit channels a channel outside the catalog entry is no target at all and writes no
  // attempt; one the caller named goes on to evaluateChannelGate and is logged as channel_not_allowed.
  function isChannelSelected(
    run: NotifyRun,
    notificationType: string,
    channelName: string,
  ): boolean {
    if (run.channelNames !== undefined) return run.channelNames.has(channelName);
    const entry = catalogEntryOf(registry, notificationType);
    return entry === undefined || isChannelAllowedByCatalog(entry, channelName);
  }

  type ChannelGate =
    "open" | "channel_not_allowed" | "channel_disabled" | "preference_disabled" | "rate_limited";
  type PrefetchedRecipients = {
    readonly addresses: ReadonlyMap<string, string | null>;
    readonly gates: ReadonlyMap<string, ChannelGate>;
    readonly preferences: PreferencesByUser;
    readonly policies: readonly NotificationPolicyRow[];
  };

  function killSwitchVerdict(
    run: NotifyRun,
    tenantId: TenantId,
    channelName: string,
  ): Promise<boolean> {
    return killSwitchVerdictOf(isChannelKilled, run.killSwitchVerdicts, tenantId, channelName);
  }

  function uncatalogedPreferenceVerdict(
    rows: readonly NotificationPreferenceRow[],
    notificationType: string,
    channelName: string,
    priority: NotifyPriority,
  ): "open" | "preference_disabled" {
    // Consent is not a preference: critical priority cannot send marketing without opt-in.
    if (
      requiresOptIn(notificationType) &&
      !hasExplicitOptIn(registry, rows, notificationType, channelName)
    ) {
      return "preference_disabled";
    }
    // Critical priority skips the preference check
    if (
      priority !== "critical" &&
      !isChannelEnabledByPreferences(
        rows,
        notificationTypeNames(registry, notificationType),
        notificationType,
        channelName,
      )
    ) {
      return "preference_disabled";
    }
    return "open";
  }

  // Catalog channel list, kill switch, then the user's preference, then the rate limit — the order
  // deliverToUser reports skips in. The rate limit consumes a token, so each recipient/channel pair is evaluated once.
  async function evaluateChannelGate(
    run: NotifyRun,
    preferences: PreferencesByUser,
    policies: readonly NotificationPolicyRow[],
    userId: string,
    tenantId: TenantId,
    notificationType: string,
    channelName: string,
    priority: NotifyPriority,
  ): Promise<ChannelGate> {
    const entry = catalogEntryOf(registry, notificationType);
    if (entry !== undefined && !isChannelAllowedByCatalog(entry, channelName)) {
      return "channel_not_allowed";
    }
    if (await killSwitchVerdict(run, tenantId, channelName)) {
      return "channel_disabled";
    }
    const verdict =
      entry !== undefined
        ? catalogPreferenceVerdict({
            entry,
            rows: preferences.get(userId) ?? [],
            policies,
            names: notificationTypeNames(registry, notificationType),
            channelName,
            collectedHours: collectedMailHoursOf(registry),
          })
        : notificationType === COLLECTED_MAIL_NOTIFICATION
          ? // Its items were each judged against the person's own choices already; an old
            // blanket opt-out must not drop what the finer "collected" choice asked for.
            "open"
          : uncatalogedPreferenceVerdict(
              preferences.get(userId) ?? [],
              notificationType,
              channelName,
              priority,
            );
    if (verdict !== "open") return verdict;
    // Per recipient and channel on purpose: every call consumes a rate-limit token.
    if (rateLimit && !(await checkDeliveryRateLimit(rateLimit, tenantId, channelName))) {
      return "rate_limited";
    }
    return "open";
  }

  // Resolves every user's channel addresses up front so the opt-out lookup can
  // cover them all at once. A resolve that throws stays out of the address map:
  // the delivery loop resolves it again and reports channel_error as before.
  // Channels that are gated (kill switch, preferences, rate limit) are never resolved
  // here: resolve may have side effects and deliverToUser skips those channels. The
  // gate verdict is kept so deliverToUser does not query it a second time.
  async function prefetchRecipients(
    run: NotifyRun,
    userIds: readonly string[],
    tenantId: TenantId,
    notificationType: string,
    priority: NotifyPriority,
  ): Promise<PrefetchedRecipients> {
    const addresses = new Map<string, string | null>();
    const gates = new Map<string, ChannelGate>();
    const preferences = await loadPreferencesByUser(
      run.db,
      tenantId,
      userIds,
      preferenceTypeNamesFor(
        notificationTypeNames(registry, notificationType),
        catalogEntryOf(registry, notificationType),
      ),
    );
    const policies =
      catalogEntryOf(registry, notificationType) === undefined
        ? []
        : await selectNotificationPolicies(run.db, tenantId);
    const tenantCtx = buildChannelContext(
      run.db,
      registry,
      sseBroker,
      tenantId,
      secrets,
      tenantConfigFor?.(tenantId),
      run.filesForTenant,
      run.idempotencyKey,
      logError,
      run.callId,
      run.subjectKey,
    );
    for (const userId of userIds) {
      for (const channel of channels) {
        if (!channel.resolve || !isChannelSelected(run, notificationType, channel.name)) continue;
        const key = recipientChannelKey(userId, channel.name);
        try {
          const gate = await evaluateChannelGate(
            run,
            preferences,
            policies,
            userId,
            tenantId,
            notificationType,
            channel.name,
            priority,
          );
          gates.set(key, gate);
          if (gate !== "open") continue;
          addresses.set(
            key,
            await channel.resolve(userId, withSystemDbFor(tenantCtx, run.db, channel.name)),
          );
        } catch (err) {
          // The per-recipient delivery path resolves again and decides the outcome; this only surfaces the early failure.
          logError.warn("channel pre-resolve failed", {
            channel: channel.name,
            notificationType,
            error: errorKindOf(err),
          });
        }
      }
    }
    return { addresses, gates, preferences, policies };
  }

  function onBehalfTitle(
    speaker: NotificationTemplateContext,
    onBehalf: SubstituteCopy,
    title: string,
  ): string {
    const prefix =
      onBehalf.absentNames.length === 0
        ? speaker.t("delivery.absence.titleNoName")
        : speaker.t("delivery.absence.titleFor", { name: onBehalf.absentNames.join(", ") });
    return `${prefix}: ${title}`;
  }

  // After the gate and address checks, inside the caller's try: a failing language lookup or
  // template fails this one delivery and leaves the other recipients untouched.
  async function deliverRenderedToUser(
    args: Omit<DeliverArgs, "message" | "recipientId" | "recipientIsUser" | "origin"> & {
      readonly userId: string;
      readonly data: Readonly<Record<string, unknown>> | undefined;
    },
  ): Promise<void> {
    const {
      run,
      channel,
      channelCtx,
      address,
      tenantId,
      userId,
      notificationType,
      data,
      priority,
    } = args;
    const templateContext = await templateContextFor(
      run,
      tenantId,
      userId,
      notificationType,
      channel.name,
    );
    const builtMessage = buildChannelMessage(
      registry,
      templateContexts,
      notificationType,
      data,
      channel.name,
      run.locale,
      templateContext,
    );
    const collectedOrigin = collectedOriginFor(
      registry,
      channel.name,
      data,
      builtMessage,
      templateContext,
    );
    const speaker = templateContext ?? templateContexts.withoutLookup(run.locale);
    const message =
      run.onBehalf === undefined
        ? builtMessage
        : { ...builtMessage, title: onBehalfTitle(speaker, run.onBehalf, builtMessage.title) };
    const origin =
      run.onBehalf !== undefined && collectedOrigin?.title !== undefined
        ? { ...collectedOrigin, title: onBehalfTitle(speaker, run.onBehalf, collectedOrigin.title) }
        : collectedOrigin;
    await deliverViaChannel({
      run,
      channel,
      address,
      message: await withMailLinks(
        run,
        message,
        channel.name,
        { kind: "user", userId },
        channelCtx,
      ),
      channelCtx,
      tenantId,
      recipientId: userId,
      notificationType,
      priority,
      recipientIsUser: true,
      ...(origin !== undefined && { origin }),
    });
  }

  async function deliverToUser(
    userId: string,
    notificationType: string,
    data: Readonly<Record<string, unknown>> | undefined,
    tenantId: TenantId,
    priority: NotifyPriority,
    run: NotifyRun,
    prefetched: PrefetchedRecipients,
    suppressed: ReadonlySet<AddressOptOutKey>,
    blocked: ReadonlySet<string>,
  ): Promise<void> {
    const tenantCtx = buildChannelContext(
      run.db,
      registry,
      sseBroker,
      tenantId,
      secrets,
      tenantConfigFor?.(tenantId),
      run.filesForTenant,
      run.idempotencyKey,
      logError,
      run.callId,
      run.subjectKey,
    );

    for (const channel of channels) {
      // Route-only channel (no per-user address): not a user-notification target.
      if (!channel.resolve || !isChannelSelected(run, notificationType, channel.name)) continue;
      const channelCtx = withSystemDbFor(tenantCtx, run.db, channel.name);

      const prefetchKey = recipientChannelKey(userId, channel.name);
      const gate =
        prefetched.gates.get(prefetchKey) ??
        (await evaluateChannelGate(
          run,
          prefetched.preferences,
          prefetched.policies,
          userId,
          tenantId,
          notificationType,
          channel.name,
          priority,
        ));
      if (gate !== "open") {
        await logDelivery(run, {
          tenantId,
          notificationType,
          channel: channel.name,
          recipientId: userId,
          recipientAddress: null,
          status: "skipped",
          error: gate,
          priority,
        });
        continue;
      }

      try {
        const wasPrefetched = prefetched.addresses.has(prefetchKey);
        const address = wasPrefetched
          ? prefetched.addresses.get(prefetchKey)
          : await channel.resolve(userId, channelCtx);
        if (!address) {
          await logDelivery(run, {
            tenantId,
            notificationType,
            channel: channel.name,
            recipientId: userId,
            recipientAddress: null,
            status: "skipped",
            error: "no_address",
            priority,
          });
          continue;
        }

        // A fallback resolve yields an address the batched opt-out lookup never covered.
        const suppressedForAddress = wasPrefetched
          ? suppressed
          : await loadSuppressedAddresses(registry, run.db, tenantId, notificationType, priority, [
              address,
            ]);
        if (
          !isSecurityMail(registry, notificationType, priority) &&
          isAddressSuppressed(suppressedForAddress, address, channel.name)
        ) {
          await logDelivery(run, {
            tenantId,
            notificationType,
            channel: channel.name,
            recipientId: userId,
            recipientAddress: null,
            status: "skipped",
            error: "unsubscribed",
            priority,
          });
          continue;
        }

        const blockedForAddress = wasPrefetched
          ? blocked
          : await loadBlockedAddresses(run.db, tenantId, [address]);
        const blockedEntry = await blockedAddressEntry(run.db, registry, blockedForAddress, {
          tenantId,
          notificationType,
          channel: channel.name,
          recipientId: userId,
          address,
          priority,
        });
        if (blockedEntry !== undefined) {
          await logDelivery(run, blockedEntry);
          continue;
        }

        await deliverRenderedToUser({
          run,
          channel,
          channelCtx,
          address,
          tenantId,
          userId,
          notificationType,
          data,
          priority,
        });
      } catch (err) {
        logError.error(`${channel.name} channel_error: ${errorKindOf(err)}`, {
          notificationType,
          channel: channel.name,
        });
        await logDelivery(run, {
          tenantId,
          notificationType,
          channel: channel.name,
          recipientId: userId,
          recipientAddress: null,
          status: "failed",
          error: "channel_error",
          priority,
        });
      }
    }
  }

  async function deliverDirect(
    route: Readonly<Record<string, string>>,
    notificationType: string,
    data: Readonly<Record<string, unknown>> | undefined,
    tenantId: TenantId,
    priority: NotifyPriority,
    recipientId: string | null,
    run: NotifyRun,
  ): Promise<void> {
    const tenantCtx = buildChannelContext(
      run.db,
      registry,
      sseBroker,
      tenantId,
      secrets,
      tenantConfigFor?.(tenantId),
      run.filesForTenant,
      run.idempotencyKey,
      logError,
      run.callId,
      run.subjectKey,
    );
    const suppressed = await loadSuppressedAddresses(
      registry,
      run.db,
      tenantId,
      notificationType,
      priority,
      Object.values(route),
    );
    const blocked = await loadBlockedAddresses(run.db, tenantId, Object.values(route));

    // Direct routing skips preferences (no user account) but NOT rate limit
    // — direct sends can still be abused (webhook replays, test harnesses).
    for (const channel of channels) {
      const address = route[channel.name];
      if (!address) continue;
      const channelCtx = withSystemDbFor(tenantCtx, run.db, channel.name);
      const catalogEntry = catalogEntryOf(registry, notificationType);
      if (catalogEntry !== undefined && !isChannelAllowedByCatalog(catalogEntry, channel.name)) {
        await logDelivery(run, {
          tenantId,
          notificationType,
          channel: channel.name,
          recipientId,
          recipientAddress: null,
          status: "skipped",
          error: "channel_not_allowed",
          priority,
        });
        continue;
      }
      if (await killSwitchVerdict(run, tenantId, channel.name)) {
        await logDelivery(run, {
          tenantId,
          notificationType,
          channel: channel.name,
          recipientId,
          recipientAddress: null,
          status: "skipped",
          error: "channel_disabled",
          priority,
        });
        continue;
      }
      // An address without an account can never have given the explicit consent.
      if (requiresOptIn(notificationType)) {
        await logDelivery(run, {
          tenantId,
          notificationType,
          channel: channel.name,
          recipientId,
          recipientAddress: null,
          status: "skipped",
          error: "preference_disabled",
          priority,
        });
        continue;
      }

      // Address opt-out; the same override rule as user preferences.
      if (
        !isSecurityMail(registry, notificationType, priority) &&
        isAddressSuppressed(suppressed, address, channel.name)
      ) {
        await logDelivery(run, {
          tenantId,
          notificationType,
          channel: channel.name,
          recipientId,
          // The recipient withdrew — suppressed attempts must not keep recording the address.
          recipientAddress: null,
          status: "skipped",
          error: "unsubscribed",
          priority,
        });
        continue;
      }

      const blockedEntry = await blockedAddressEntry(run.db, registry, blocked, {
        tenantId,
        notificationType,
        channel: channel.name,
        recipientId,
        address,
        priority,
      });
      if (blockedEntry !== undefined) {
        await logDelivery(run, blockedEntry);
        continue;
      }

      if (rateLimit) {
        const allowed = await checkDeliveryRateLimit(rateLimit, tenantId, channel.name);
        if (!allowed) {
          await logDelivery(run, {
            tenantId,
            notificationType,
            channel: channel.name,
            recipientId,
            recipientAddress: address,
            status: "skipped",
            error: "rate_limited",
            priority,
          });
          continue;
        }
      }

      try {
        const message = buildChannelMessage(
          registry,
          templateContexts,
          notificationType,
          data,
          channel.name,
          run.locale,
          await templateContextFor(run, tenantId, null, notificationType, channel.name),
        );
        await deliverViaChannel({
          run,
          channel,
          address,
          message: await withMailLinks(
            run,
            message,
            channel.name,
            { kind: "address", address },
            channelCtx,
          ),
          channelCtx,
          tenantId,
          recipientId,
          notificationType,
          priority,
        });
      } catch (err) {
        logError.error(`${channel.name} channel_error: ${errorKindOf(err)}`, {
          notificationType,
          channel: channel.name,
        });
        await logDelivery(run, {
          tenantId,
          notificationType,
          channel: channel.name,
          recipientId,
          recipientAddress: address,
          status: "failed",
          error: "channel_error",
          priority,
        });
      }
    }
  }

  async function dispatchNotification(
    notificationType: string,
    options: NotifyOptions,
    tenantId: TenantId,
    priority: NotifyPriority,
    run: NotifyRun,
  ): Promise<void> {
    const { to, route, data } = options;
    if (route) {
      await deliverDirect(
        route,
        notificationType,
        data,
        tenantId,
        priority,
        options.recipientId ?? null,
        run,
      );
      // skip: explicit route is delivered directly, no recipient resolution needed
      return;
    }

    if (to !== undefined) {
      let userIds: readonly string[];

      if (typeof to === "string") {
        userIds = [to];
      } else if ("tenant" in to) {
        userIds = await resolveUserIdsForTenant(tenantRecipientDeps, run.db, to.tenant, to.roles);
      } else {
        userIds = to;
      }

      const copies = await substituteCopiesFor(run, notificationType, priority, tenantId, userIds);
      const everyone = [...userIds, ...copies.map((copy) => copy.substituteUserId)];
      const prefetched: PrefetchedRecipients = skipsPreferenceLookup(notificationType, priority)
        ? { addresses: new Map(), gates: new Map(), preferences: new Map(), policies: [] }
        : await prefetchRecipients(run, everyone, tenantId, notificationType, priority);
      const suppressed = await loadSuppressedAddresses(
        registry,
        run.db,
        tenantId,
        notificationType,
        priority,
        [...prefetched.addresses.values()].filter((address): address is string => !!address),
      );

      const blocked = await loadBlockedAddresses(
        run.db,
        tenantId,
        [...prefetched.addresses.values()].filter((address): address is string => !!address),
      );

      for (const userId of userIds) {
        await deliverToUser(
          userId,
          notificationType,
          data,
          tenantId,
          priority,
          run,
          prefetched,
          suppressed,
          blocked,
        );
      }

      // The caller's own unsubscribe link belongs to the absent person; the copy gets its own.
      const { unsubscribeUrl: _absentPersonsLink, ...copyData } = data ?? {};
      for (const copy of copies) {
        await deliverToUser(
          copy.substituteUserId,
          notificationType,
          copyData,
          tenantId,
          priority,
          { ...run, onBehalf: copy },
          prefetched,
          suppressed,
          blocked,
        );
      }
    }
  }

  // Never throws: a failing absence lookup must not stop the normal delivery.
  async function substituteCopiesFor(
    run: NotifyRun,
    notificationType: string,
    priority: NotifyPriority,
    tenantId: TenantId,
    userIds: readonly string[],
  ): Promise<readonly SubstituteCopy[]> {
    const entry = catalogEntryOf(registry, notificationType);
    if (entry?.substitute !== true || isSecurityMail(registry, notificationType, priority)) {
      return [];
    }
    try {
      return await resolveSubstituteCopies({
        db: run.db,
        tenantId,
        recipientIds: userIds,
        today: await tenantToday(tenantConfigFor?.(tenantId)),
      });
    } catch (err) {
      logError.warn("substitute lookup failed, the normal delivery goes on", {
        notificationType,
        error: errorKindOf(err),
      });
      return [];
    }
  }

  // Nothing to load when no stored preference can change the outcome.
  function skipsPreferenceLookup(notificationType: string, priority: NotifyPriority): boolean {
    const entry = catalogEntryOf(registry, notificationType);
    if (entry !== undefined) return overridesOptOut(entry);
    return priority === "critical" && !requiresOptIn(notificationType);
  }

  function dispatched(run: NotifyRun): NotifyDispatched {
    return { kind: "dispatched", deliveries: run.deliveries };
  }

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
      const { route, idempotencyKey, subjectKey } = options;
      assertSubjectKey(subjectKey);
      if (!notificationType.startsWith(BROADCAST_NOTIFICATION_PREFIX)) {
        assertNotBroadcastSubjectKey(subjectKey);
      }
      const priority: NotifyPriority = options.priority ?? "normal";
      const run: NotifyRun = {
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
        subjectKey,
        filesForTenant:
          fileProviderResolver === undefined
            ? filesForTenant
            : (fileTenantId) => fileContextFromResolver(fileProviderResolver, fileTenantId),
      };

      if (idempotencyKey) {
        const first = await claimDeliveryIdempotency(idemRedis, tenantId, idempotencyKey);
        if (!first) {
          await logDelivery(run, {
            tenantId,
            notificationType,
            channel: "*",
            recipientId: options.recipientId ?? null,
            recipientAddress: null,
            status: "skipped",
            error: "duplicate_idempotency_key",
            priority,
          });
          return dispatched(run);
        }
      }

      try {
        await dispatchNotification(notificationType, options, tenantId, priority, run);
      } catch (err) {
        await releaseIdempotencyIfNothingDelivered({
          redis: idemRedis,
          log: logError,
          tenantId,
          key: idempotencyKey,
          deliveries: run.deliveries,
          notificationType,
        });
        throw err;
      }
      await releaseIdempotencyIfNothingDelivered({
        redis: idemRedis,
        log: logError,
        tenantId,
        key: idempotencyKey,
        deliveries: run.deliveries,
        notificationType,
      });
      return dispatched(run);
    },
    async logAttempt(entry, deliveryDb) {
      await logAttempt(deliveryDb ?? db, registry, entry);
    },
  };
}
