import type {
  DeliveryErrorCode,
  NotificationTemplateContext,
  NotifyDispatched,
  NotifyOptions,
  NotifyPriority,
  TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  assertNotificationVariables,
  SYSTEM_TENANT_ID,
} from "@cosmicdrift/kumiko-framework/engine";
import { InternalError } from "@cosmicdrift/kumiko-framework/errors";
import { createFallbackLogger } from "@cosmicdrift/kumiko-framework/logging";
import { assertNotifyTargetsOwnTenant } from "@cosmicdrift/kumiko-framework/pipeline";
import { generateId } from "@cosmicdrift/kumiko-framework/utils";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { fileContextFromResolver } from "../file-foundation/index.ts";
import { errorKindOf } from "../shared/index.ts";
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
import { collectedOriginFor } from "./collected-origin.ts";
import {
  COLLECTED_MAIL_NOTIFICATION,
  DeliveryJobs,
  deliveryPriorityRank,
  EMAIL_CHANNEL_NAME,
} from "./constants.ts";
import type { AddressOptOutKey } from "./db/queries/address-opt-outs.ts";
import { type NotificationPolicyRow, selectPoliciesForMembers } from "./db/queries/policies.ts";
import { appHasInbox } from "./delivery-channels.ts";
import {
  type ChannelGate,
  onBehalfMessage,
  onBehalfTitle,
  uncatalogedPreferenceVerdict,
} from "./delivery-gates.ts";
import { isHeldNow } from "./delivery-hold.ts";
import {
  claimDeliveryIdempotency,
  jobIdempotencyKeyFor,
  releaseIdempotencyIfNothingDelivered,
} from "./delivery-idempotency.ts";
import { buildChannelMessage } from "./delivery-message.ts";
import { checkDeliveryRateLimit, registerDeliveryRateLimitScript } from "./delivery-rate-limit.ts";
import {
  type DeliverArgs,
  type NotifyRun,
  recordDelivery,
  withIdempotencyKey,
} from "./delivery-run.ts";
import type { DeliveryServiceOptions } from "./delivery-service-options.ts";
import { assertSubjectKey, wasWithdrawn } from "./delivery-withdrawal.ts";
import { sealJobContent } from "./job-content-seal.ts";
import { killSwitchVerdictOf } from "./kill-switch.ts";
import { createMailLinks } from "./mail-links.ts";
import {
  catalogEntryOf,
  catalogPreferenceVerdict,
  IN_APP_CHANNEL_NAME,
  isChannelAllowedByCatalog,
  overridesOptOut,
  preferenceTypeNamesFor,
} from "./notification-catalog.ts";
import { targetOf } from "./notification-link.ts";
import { loadPreferencesByUser, type PreferencesByUser } from "./notification-preference-gate.ts";
import { notificationTypeNames } from "./notification-type-aliases.ts";
import { sealMailProof } from "./proofs.ts";
import { isAddressSuppressed, loadSuppressedAddresses } from "./suppressed-addresses.ts";
import { createTemplateContextResolver, TENANT_LOCALE_CONFIG_KEY } from "./template-context.ts";
import { resolveUserIdsForTenant } from "./tenant-recipients.ts";
import type {
  ChannelResult,
  DeliveryChannel,
  DeliveryLogEntry,
  DeliveryService,
  RenderedMessage,
} from "./types.ts";

export { collectChannels } from "./delivery-channels.ts";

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

  // The limit caps what leaves the app. The app entry always shows, and a sign-in code must arrive
  // even when other mails used up the hour.
  async function withinRateLimit(
    tenantId: TenantId,
    channelName: string,
    notificationType: string,
    priority: NotifyPriority,
  ): Promise<boolean> {
    if (rateLimit === undefined || channelName === IN_APP_CHANNEL_NAME) return true;
    if (isSecurityMail(registry, notificationType, priority)) return true;
    try {
      return await checkDeliveryRateLimit(rateLimit, tenantId, channelName);
    } catch (err) {
      // Redis down: a mail over the limit is the smaller harm than a lost one.
      logError.warn("rate limit unavailable, sending without it", {
        channel: channelName,
        notificationType,
        error: errorKindOf(err),
      });
      return true;
    }
  }

  // Consumes a rate-limit token, so it runs last: only a message that can go out counts.
  async function skipReasonBeforeSend(
    run: NotifyRun,
    tenantId: TenantId,
    channelName: string,
    notificationType: string,
    priority: NotifyPriority,
  ): Promise<"withdrawn" | "rate_limited" | undefined> {
    if (
      run.subjectKey !== undefined &&
      (await wasWithdrawn(run.db, tenantId, run.subjectKey, run.notifiedAtEpochMs))
    ) {
      return "withdrawn";
    }
    const allowed = await withinRateLimit(tenantId, channelName, notificationType, priority);
    return allowed ? undefined : "rate_limited";
  }

  const tenantRecipientDeps = { registry, tenantUserIdsQuery, escapeHatchAuditSink, log: logError };

  async function logDelivery(
    run: NotifyRun,
    entry: DeliveryLogEntry,
    chosenAttemptId?: string,
  ): Promise<void> {
    const stamped = withIdempotencyKey(run, entry);
    const attemptId = await logAttempt(run.db, registry, stamped, chosenAttemptId);
    recordDelivery(run, stamped, attemptId);
  }

  async function logSkip(
    run: NotifyRun,
    skip: Omit<DeliveryLogEntry, "status" | "error" | "recipientAddress"> & {
      readonly recipientAddress?: string;
    },
    error: DeliveryErrorCode,
  ): Promise<void> {
    await logDelivery(run, { recipientAddress: null, ...skip, status: "skipped", error });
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
          notifiedAt: run.notifiedAtEpochMs,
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
      const {
        onBehalfOfUserId: _firstEventOnly,
        onBehalfAbsenceIds: _alsoFirstEventOnly,
        targetScreenId: _targetFirstEventOnly,
        targetEntityId: _targetEntityFirstEventOnly,
        ...queuedWithoutOrigin
      } = queuedEntry;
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
    if (rendered !== undefined) {
      try {
        await sealMailProof(
          run.db,
          {
            registry,
            channelName: channel.name,
            notificationType,
            tenantId,
            deliveryAttemptId: attemptId,
            recipientId,
            address,
            rendered,
            now: () => Temporal.Now.instant(),
          },
          addressCipher,
        );
      } catch (err) {
        await logInlineFailure(run, args, "send_failed", err, attemptId);
        // skip: the text could not be sealed, so the mail does not leave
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
      await logSkip(
        args.run,
        {
          tenantId: args.tenantId,
          notificationType: args.notificationType,
          channel: args.channel.name,
          recipientId: args.recipientId,
          priority: args.priority,
          ...(addressHash !== undefined && { addressHash }),
        },
        "held",
      );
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

  type PrefetchedRecipients = {
    readonly addresses: ReadonlyMap<string, string | null>;
    readonly gates: ReadonlyMap<string, ChannelGate>;
    readonly preferences: PreferencesByUser;
    readonly policies: ReadonlyMap<string, readonly NotificationPolicyRow[]>;
  };

  function killSwitchVerdict(
    run: NotifyRun,
    tenantId: TenantId,
    channelName: string,
  ): Promise<boolean> {
    return killSwitchVerdictOf(isChannelKilled, run.killSwitchVerdicts, tenantId, channelName);
  }

  // Catalog channel list, kill switch, then the user's preference — the order deliverToUser reports
  // skips in.
  async function evaluateChannelGate(
    run: NotifyRun,
    preferences: PreferencesByUser,
    policies: ReadonlyMap<string, readonly NotificationPolicyRow[]>,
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
            policies: policies.get(userId) ?? [],
            names: notificationTypeNames(registry, notificationType),
            channelName,
            collectedHours: collectedMailHoursOf(registry),
            hasInbox: appHasInbox(registry),
          })
        : notificationType === COLLECTED_MAIL_NOTIFICATION
          ? // Its items were each judged against the person's own choices already; an old
            // blanket opt-out must not drop what the finer "collected" choice asked for.
            "open"
          : uncatalogedPreferenceVerdict(
              registry,
              preferences.get(userId) ?? [],
              notificationType,
              channelName,
              priority,
            );
    return verdict;
  }

  // Resolves every user's channel addresses up front so the opt-out lookup can
  // cover them all at once. A resolve that throws stays out of the address map:
  // the delivery loop resolves it again and reports channel_error as before.
  // Channels that are gated (kill switch, preferences) are never resolved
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
        ? new Map<string, readonly NotificationPolicyRow[]>()
        : await selectPoliciesForMembers(run.db, tenantId, userIds);
    const tenantCtx = buildChannelContext(
      run.db,
      registry,
      sseBroker,
      tenantId,
      secrets,
      tenantConfigFor?.(tenantId),
      {
        filesForTenant: run.filesForTenant,
        idempotencyKey: run.idempotencyKey,
        log: logError,
        notifyCallId: run.callId,
        subjectKey: run.subjectKey,
        notifiedAtEpochMs: run.notifiedAtEpochMs,
        platformConfig: tenantConfigFor?.(SYSTEM_TENANT_ID),
      },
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
        : onBehalfMessage(speaker, run.onBehalf, builtMessage, channel.name === EMAIL_CHANNEL_NAME);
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

  async function deliverToUserOnChannel(args: {
    readonly userId: string;
    readonly notificationType: string;
    readonly data: Readonly<Record<string, unknown>> | undefined;
    readonly tenantId: TenantId;
    readonly priority: NotifyPriority;
    readonly run: NotifyRun;
    readonly prefetched: PrefetchedRecipients;
    readonly suppressed: ReadonlySet<AddressOptOutKey>;
    readonly blocked: ReadonlySet<string>;
    readonly channel: DeliveryChannel;
    readonly channelCtx: ReturnType<typeof withSystemDbFor>;
  }): Promise<void> {
    const { userId, notificationType, data, tenantId, priority, run } = args;
    const { prefetched, suppressed, blocked, channel, channelCtx } = args;
    const skip = {
      tenantId,
      notificationType,
      channel: channel.name,
      recipientId: userId,
      priority,
    };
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
      await logSkip(run, skip, gate);
      return;
    }

    const wasPrefetched = prefetched.addresses.has(prefetchKey);
    const address = wasPrefetched
      ? prefetched.addresses.get(prefetchKey)
      : await channel.resolve?.(userId, channelCtx);
    if (!address) {
      await logSkip(run, skip, "no_address");
      return;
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
      await logSkip(run, skip, "unsubscribed");
      return;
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
      return;
    }

    const skipReason = await skipReasonBeforeSend(
      run,
      tenantId,
      channel.name,
      notificationType,
      priority,
    );
    if (skipReason !== undefined) {
      await logSkip(run, skip, skipReason);
      return;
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
      {
        filesForTenant: run.filesForTenant,
        idempotencyKey: run.idempotencyKey,
        log: logError,
        notifyCallId: run.callId,
        subjectKey: run.subjectKey,
        notifiedAtEpochMs: run.notifiedAtEpochMs,
        platformConfig: tenantConfigFor?.(SYSTEM_TENANT_ID),
      },
    );

    for (const channel of channels) {
      // Route-only channel (no per-user address): not a user-notification target.
      if (!channel.resolve || !isChannelSelected(run, notificationType, channel.name)) continue;
      const channelCtx = withSystemDbFor(tenantCtx, run.db, channel.name);

      try {
        await deliverToUserOnChannel({
          userId,
          notificationType,
          data,
          tenantId,
          priority,
          run,
          prefetched,
          suppressed,
          blocked,
          channel,
          channelCtx,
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
      {
        filesForTenant: run.filesForTenant,
        idempotencyKey: run.idempotencyKey,
        log: logError,
        notifyCallId: run.callId,
        subjectKey: run.subjectKey,
        notifiedAtEpochMs: run.notifiedAtEpochMs,
        platformConfig: tenantConfigFor?.(SYSTEM_TENANT_ID),
      },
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
      const skip = { tenantId, notificationType, channel: channel.name, recipientId, priority };
      const catalogEntry = catalogEntryOf(registry, notificationType);
      if (catalogEntry !== undefined && !isChannelAllowedByCatalog(catalogEntry, channel.name)) {
        await logSkip(run, skip, "channel_not_allowed");
        continue;
      }
      if (await killSwitchVerdict(run, tenantId, channel.name)) {
        await logSkip(run, skip, "channel_disabled");
        continue;
      }
      // An address without an account can never have given the explicit consent.
      if (requiresOptIn(notificationType)) {
        await logSkip(run, skip, "preference_disabled");
        continue;
      }

      // Address opt-out; the same override rule as user preferences. A suppressed attempt records no
      // address: the recipient withdrew.
      if (
        !isSecurityMail(registry, notificationType, priority) &&
        isAddressSuppressed(suppressed, address, channel.name)
      ) {
        await logSkip(run, skip, "unsubscribed");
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

      try {
        const skipReason = await skipReasonBeforeSend(
          run,
          tenantId,
          channel.name,
          notificationType,
          priority,
        );
        if (skipReason !== undefined) {
          const recipientAddress = skipReason === "rate_limited" ? address : undefined;
          await logSkip(run, { ...skip, recipientAddress }, skipReason);
          continue;
        }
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
        ? { addresses: new Map(), gates: new Map(), preferences: new Map(), policies: new Map() }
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

      // The caller's unsubscribe link belongs to the absent person; a substitute copy carries none.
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
        entry,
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
      assertSubjectKey(notificationType, subjectKey);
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
        notifiedAtEpochMs: Date.now(),
        subjectKey,
        ...targetOf(options.data),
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
