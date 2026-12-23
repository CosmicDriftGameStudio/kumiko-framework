import type {
  DeliveryErrorCode,
  NotificationTemplateContext,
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
  type Attempt,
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
import type { ChannelResult, DeliveryChannel, DeliveryLogEntry, DeliveryService } from "./types.ts";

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
  async function withinRateLimit(run: NotifyRun, channelName: string): Promise<boolean> {
    if (rateLimit === undefined || channelName === IN_APP_CHANNEL_NAME) return true;
    if (run.isSecurity) return true;
    try {
      return await checkDeliveryRateLimit(rateLimit, run.tenantId, channelName);
    } catch (err) {
      // Redis down: a mail over the limit is the smaller harm than a lost one.
      logError.warn("rate limit unavailable, sending without it", {
        channel: channelName,
        notificationType: run.notificationType,
        error: errorKindOf(err),
      });
      return true;
    }
  }

  // Consumes a rate-limit token, so it runs last: only a message that can go out counts.
  async function skipReasonBeforeSend(
    run: NotifyRun,
    channelName: string,
  ): Promise<"withdrawn" | "rate_limited" | undefined> {
    if (
      run.subjectKey !== undefined &&
      (await wasWithdrawn(run.db, run.tenantId, run.subjectKey, run.notifiedAtEpochMs))
    ) {
      return "withdrawn";
    }
    return (await withinRateLimit(run, channelName)) ? undefined : "rate_limited";
  }

  const tenantRecipientDeps = { registry, tenantUserIdsQuery, escapeHatchAuditSink, log: logError };

  const entryFor = (run: NotifyRun, channelName: string, recipientId: string | null) => ({
    tenantId: run.tenantId,
    notificationType: run.notificationType,
    channel: channelName,
    recipientId,
    priority: run.priority,
  });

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
    channelName: string,
    recipientId: string | null,
    error: DeliveryErrorCode,
    extra?: { readonly recipientAddress?: string; readonly addressHash?: string },
  ): Promise<void> {
    await logDelivery(run, {
      recipientAddress: null,
      ...entryFor(run, channelName, recipientId),
      ...extra,
      status: "skipped",
      error,
    });
  }

  function logChannelError(run: NotifyRun, channelName: string, what: string, err: unknown): void {
    logError.error(`${channelName} ${what}: ${errorKindOf(err)}`, {
      notificationType: run.notificationType,
      channel: channelName,
    });
  }

  // The stored/returned error is only the code; the redacted message goes to the log.
  async function logFailure(
    run: NotifyRun,
    channelName: string,
    recipientId: string | null,
    recipientAddress: string | null,
    code: DeliveryErrorCode,
    err: unknown,
    attemptId?: string,
  ): Promise<void> {
    logChannelError(run, channelName, code, err);
    await logDelivery(
      run,
      {
        ...entryFor(run, channelName, recipientId),
        recipientAddress,
        status: "failed",
        error: code,
      },
      attemptId,
    );
  }

  // A queued channel records a `queued` attempt up front and hands off to the delivery.send job,
  // which appends the terminal event on the same attempt stream.
  async function enqueueSend(run: NotifyRun, args: DeliverArgs): Promise<void> {
    const { channel, address, message, recipientId, recipient, origin } = args;
    if (!run.jobDispatcher || !addressCipher) {
      throw new InternalError({
        message: "delivery: queued send without job dispatcher or cipher",
      });
    }
    const entry = {
      ...entryFor(run, channel.name, recipientId),
      recipientAddress: address,
      status: "queued",
      error: null,
    } as const;
    const queuedEntry = withIdempotencyKey(run, entry);
    const deliveryAttemptId = await logAttempt(run.db, registry, queuedEntry);
    try {
      await run.jobDispatcher.dispatch(
        DeliveryJobs.send,
        {
          channelName: channel.name,
          ...(await sealJobContent(
            { address, message, ...(origin !== undefined && { origin }) },
            run.tenantId,
            addressCipher,
          )),
          tenantId: run.tenantId,
          recipientId,
          notificationType: run.notificationType,
          deliveryAttemptId,
          priority: run.priority,
          ...(run.jobIdempotencyKey !== undefined && { idempotencyKey: run.jobIdempotencyKey }),
          ...(run.idempotencyKey !== undefined && { notifyIdempotencyKey: run.idempotencyKey }),
          notifyCallId: run.callId,
          ...(run.subjectKey !== undefined && { subjectKey: run.subjectKey }),
          // Every type: a hold released with "discard" drops by queue time, catalog entry or not.
          queuedAt: Date.now(),
          notifiedAt: run.notifiedAtEpochMs,
          // The collected mail has no catalog entry, yet its send job re-checks the person too.
          ...(recipient.kind === "user" &&
            (run.catalogEntry !== undefined ||
              run.notificationType === COLLECTED_MAIL_NOTIFICATION) && { recipientIsUser: true }),
        },
        { priority: deliveryPriorityRank[run.priority] },
      );
    } catch (err) {
      // Closes the queued attempt on its own stream: a rethrow would make the caller log a second
      // failed attempt and leave this one queued forever. On-behalf and target stay on the first event.
      const failedEntry = withIdempotencyKey(
        { idempotencyKey: run.idempotencyKey },
        { ...entry, status: "failed", error: "channel_error" },
      );
      logChannelError(run, channel.name, "job dispatch failed", err);
      await appendAttemptEvent(run.db, registry, deliveryAttemptId, failedEntry);
      recordDelivery(run, failedEntry, deliveryAttemptId);
      return;
    }
    recordDelivery(run, queuedEntry, deliveryAttemptId);
  }

  // Inline (inApp), no job runner, or no address cipher: render and send synchronously so no
  // plaintext address lands in a job payload.
  async function sendInline(run: NotifyRun, args: DeliverArgs): Promise<void> {
    const { channel, address, message, channelCtx, recipientId } = args;
    // Chosen before the send: a mail carries it as a header and the log row is written under it.
    const attemptId = generateId();
    const sendCtx = { ...channelCtx, deliveryAttemptId: attemptId };
    let failureCode: DeliveryErrorCode = "render_failed";
    let result: ChannelResult;
    try {
      const rendered = await channel.render?.(message, sendCtx);
      // A text that cannot be sealed does not leave.
      failureCode = "send_failed";
      if (rendered !== undefined) {
        await sealMailProof(
          run.db,
          {
            registry,
            channelName: channel.name,
            notificationType: run.notificationType,
            tenantId: run.tenantId,
            deliveryAttemptId: attemptId,
            recipientId,
            address,
            rendered,
            now: () => Temporal.Now.instant(),
          },
          addressCipher,
        );
      }
      result = await channel.send(address, message, sendCtx, rendered);
    } catch (err) {
      await logFailure(run, channel.name, recipientId, address, failureCode, err, attemptId);
      // skip: logFailure recorded and logged the failure
      return;
    }
    const sentEntry: DeliveryLogEntry = {
      ...entryFor(run, channel.name, recipientId),
      recipientAddress: result.address ?? address,
      status: result.status,
      error: result.error ?? null,
      ...(result.confirmed === false && { confirmed: result.confirmed }),
    };
    // The message is out: a throwing log write must not reach the caller's catch, which
    // would book "failed" and free the idempotency key so a retry sends it twice.
    try {
      await logDelivery(run, sentEntry, attemptId);
    } catch (err) {
      logChannelError(run, channel.name, "sent but attempt log failed", err);
      recordDelivery(run, sentEntry);
    }
  }

  async function deliverViaChannel(run: NotifyRun, args: DeliverArgs): Promise<void> {
    const { channel, address, recipientId } = args;
    const queued = channel.mode === "queued";
    if (queued && run.jobDispatcher && addressCipher) {
      await enqueueSend(run, args);
    } else if (
      // Without a job runner nothing can wait, so a hold on a queued channel skips the message.
      queued &&
      (await isHeldNow(run.db, registry, {
        tenantId: run.tenantId,
        channel: channel.name,
        notificationType: run.notificationType,
      }))
    ) {
      const addressHash = mailAddressHash(channel.name, address);
      await logSkip(run, channel.name, recipientId, "held", {
        ...(addressHash !== undefined && { addressHash }),
      });
    } else {
      await sendInline(run, args);
    }
  }

  // Resolved per recipient for every template: arity cannot tell whether a wrapped, bound or
  // defaulted template reads the context. A catalog notification gets it without a template too,
  // because its mail footer and the default mail template render in the recipient's language.
  async function templateContextFor(
    run: NotifyRun,
    userId: string | null,
    channelName: string,
  ): Promise<NotificationTemplateContext | undefined> {
    const templateFn = registry.getAllNotifications().get(run.notificationType)?.templates?.[
      channelName
    ];
    if (templateFn === undefined && run.catalogEntry === undefined) return undefined;
    const key = `${run.tenantId}\u0000${userId ?? ""}`;
    let context = run.templateContexts.get(key);
    if (context === undefined) {
      const tenantConfig = tenantConfigFor?.(run.tenantId);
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

  // Inside the caller's try: a failing language lookup or template fails this one delivery and
  // leaves the other recipients untouched.
  async function sendUnlessSkipped(run: NotifyRun, attempt: Attempt): Promise<void> {
    const { channel, channelCtx, address, recipientId, recipient } = attempt;
    const skipReason = await skipReasonBeforeSend(run, channel.name);
    if (skipReason !== undefined) {
      // A direct route records the address for the rate limit only.
      const extra =
        recipient.kind === "address"
          ? { recipientAddress: skipReason === "rate_limited" ? address : undefined }
          : undefined;
      await logSkip(run, channel.name, recipientId, skipReason, extra);
      return;
    }
    const userId = recipient.kind === "user" ? recipient.userId : null;
    const templateContext = await templateContextFor(run, userId, channel.name);
    let message = buildChannelMessage(
      registry,
      templateContexts,
      run.notificationType,
      run.data,
      channel.name,
      run.locale,
      templateContext,
    );
    let origin =
      recipient.kind === "user"
        ? collectedOriginFor(registry, channel.name, run.data, message, templateContext)
        : undefined;
    if (run.onBehalf !== undefined) {
      const speaker = templateContext ?? templateContexts.withoutLookup(run.locale);
      const isMail = channel.name === EMAIL_CHANNEL_NAME;
      message = onBehalfMessage(speaker, run.onBehalf, message, isMail);
      if (origin?.title !== undefined) {
        origin = { ...origin, title: onBehalfTitle(speaker, run.onBehalf, origin.title) };
      }
    }
    await deliverViaChannel(run, {
      ...attempt,
      message: await withMailLinks(run, message, channel.name, recipient, channelCtx),
      ...(origin !== undefined && { origin }),
    });
  }

  const suppressedAmong = (run: NotifyRun, addresses: Iterable<string>) =>
    loadSuppressedAddresses(
      registry,
      run.db,
      run.tenantId,
      run.notificationType,
      run.priority,
      addresses,
    );

  type AddressLists = {
    readonly suppressed: ReadonlySet<AddressOptOutKey>;
    readonly blocked: ReadonlySet<string>;
  };

  // True when the address opted out or is blocked; the skip is logged then. Without `known`, the
  // lists are loaded for this one address.
  async function skippedForAddress(
    run: NotifyRun,
    { channel, address, recipientId }: Attempt,
    known: AddressLists | undefined,
  ): Promise<boolean> {
    const suppressed = known?.suppressed ?? (await suppressedAmong(run, [address]));
    // Same override rule as user preferences. No address is recorded: the recipient withdrew.
    if (!run.isSecurity && isAddressSuppressed(suppressed, address, channel.name)) {
      await logSkip(run, channel.name, recipientId, "unsubscribed");
      return true;
    }
    const blocked = known?.blocked ?? (await loadBlockedAddresses(run.db, run.tenantId, [address]));
    const blockedEntry = await blockedAddressEntry(run.db, registry, blocked, {
      ...entryFor(run, channel.name, recipientId),
      address,
    });
    if (blockedEntry === undefined) return false;
    await logDelivery(run, blockedEntry);
    return true;
  }

  const requiresOptIn = (run: NotifyRun) =>
    registry.getAllNotifications().get(run.notificationType)?.requiresOptIn === true;

  // Catalog channel list, kill switch, then the preference — the order skips are reported in.
  async function evaluateChannelGate(
    run: NotifyRun,
    channelName: string,
    preferenceVerdict: () => ChannelGate,
  ): Promise<ChannelGate> {
    const { catalogEntry, killSwitchVerdicts, tenantId } = run;
    if (catalogEntry !== undefined && !isChannelAllowedByCatalog(catalogEntry, channelName)) {
      return "channel_not_allowed";
    }
    if (await killSwitchVerdictOf(isChannelKilled, killSwitchVerdicts, tenantId, channelName)) {
      return "channel_disabled";
    }
    return preferenceVerdict();
  }

  type Preferences = {
    readonly preferences: PreferencesByUser;
    readonly policies: ReadonlyMap<string, readonly NotificationPolicyRow[]>;
  };

  function userGate(
    run: NotifyRun,
    { preferences, policies }: Preferences,
    userId: string,
    channelName: string,
  ): Promise<ChannelGate> {
    return evaluateChannelGate(run, channelName, () => {
      const { catalogEntry, notificationType, priority } = run;
      const rows = preferences.get(userId) ?? [];
      if (catalogEntry !== undefined) {
        return catalogPreferenceVerdict({
          entry: catalogEntry,
          rows,
          policies: policies.get(userId) ?? [],
          names: notificationTypeNames(registry, notificationType),
          channelName,
          collectedHours: collectedMailHoursOf(registry),
          hasInbox: appHasInbox(registry),
        });
      }
      // The collected mail's items were each judged against the person's own choices already; an
      // old blanket opt-out must not drop what the finer "collected" choice asked for.
      if (notificationType === COLLECTED_MAIL_NOTIFICATION) return "open";
      return uncatalogedPreferenceVerdict(registry, rows, notificationType, channelName, priority);
    });
  }

  const recipientChannelKey = (userId: string, channelName: string) => `${userId}|${channelName}`;

  // Without explicit channels a channel outside the catalog entry is no target at all and writes no
  // attempt; one the caller named goes on to evaluateChannelGate and is logged as channel_not_allowed.
  function isChannelSelected(run: NotifyRun, channelName: string): boolean {
    if (run.channelNames !== undefined) return run.channelNames.has(channelName);
    return (
      run.catalogEntry === undefined || isChannelAllowedByCatalog(run.catalogEntry, channelName)
    );
  }

  const tenantChannelContext = (run: NotifyRun) =>
    buildChannelContext(
      run.db,
      registry,
      sseBroker,
      run.tenantId,
      secrets,
      tenantConfigFor?.(run.tenantId),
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

  type PrefetchedRecipients = Preferences & {
    readonly addresses: ReadonlyMap<string, string | null>;
    readonly gates: ReadonlyMap<string, ChannelGate>;
  };

  // Resolves every user's channel addresses up front so the opt-out lookup can
  // cover them all at once. A resolve that throws stays out of the address map:
  // the delivery loop resolves it again and reports channel_error as before.
  // Channels that are gated (kill switch, preferences) are never resolved
  // here: resolve may have side effects and deliverToUser skips those channels. The
  // gate verdict is kept so deliverToUser does not query it a second time.
  async function prefetchRecipients(
    run: NotifyRun,
    userIds: readonly string[],
  ): Promise<PrefetchedRecipients> {
    const addresses = new Map<string, string | null>();
    const gates = new Map<string, ChannelGate>();
    const preferences = await loadPreferencesByUser(
      run.db,
      run.tenantId,
      userIds,
      preferenceTypeNamesFor(
        notificationTypeNames(registry, run.notificationType),
        run.catalogEntry,
      ),
    );
    const policies =
      run.catalogEntry === undefined
        ? new Map<string, readonly NotificationPolicyRow[]>()
        : await selectPoliciesForMembers(run.db, run.tenantId, userIds);
    const tenantCtx = tenantChannelContext(run);
    for (const userId of userIds) {
      for (const channel of channels) {
        if (!channel.resolve || !isChannelSelected(run, channel.name)) continue;
        const key = recipientChannelKey(userId, channel.name);
        try {
          const gate = await userGate(run, { preferences, policies }, userId, channel.name);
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
            notificationType: run.notificationType,
            error: errorKindOf(err),
          });
        }
      }
    }
    return { addresses, gates, preferences, policies };
  }

  type Lookups = PrefetchedRecipients & AddressLists;

  async function deliverToUserOnChannel(
    run: NotifyRun,
    lookups: Lookups,
    userId: string,
    channel: DeliveryChannel,
    channelCtx: Attempt["channelCtx"],
  ): Promise<void> {
    const key = recipientChannelKey(userId, channel.name);
    const gate = lookups.gates.get(key) ?? (await userGate(run, lookups, userId, channel.name));
    if (gate !== "open") {
      await logSkip(run, channel.name, userId, gate);
      return;
    }

    const wasPrefetched = lookups.addresses.has(key);
    const address = wasPrefetched
      ? lookups.addresses.get(key)
      : await channel.resolve?.(userId, channelCtx);
    if (!address) {
      await logSkip(run, channel.name, userId, "no_address");
      return;
    }

    const recipient = { kind: "user", userId } as const;
    const attempt = { channel, channelCtx, address, recipientId: userId, recipient };
    // A fallback resolve yields an address the batched lookups never covered.
    if (await skippedForAddress(run, attempt, wasPrefetched ? lookups : undefined)) return;
    await sendUnlessSkipped(run, attempt);
  }

  async function deliverToUser(run: NotifyRun, lookups: Lookups, userId: string): Promise<void> {
    const tenantCtx = tenantChannelContext(run);
    for (const channel of channels) {
      // Route-only channel (no per-user address): not a user-notification target.
      if (!channel.resolve || !isChannelSelected(run, channel.name)) continue;
      const channelCtx = withSystemDbFor(tenantCtx, run.db, channel.name);
      try {
        await deliverToUserOnChannel(run, lookups, userId, channel, channelCtx);
      } catch (err) {
        await logFailure(run, channel.name, userId, null, "channel_error", err);
      }
    }
  }

  async function deliverDirect(
    run: NotifyRun,
    route: Readonly<Record<string, string>>,
    recipientId: string | null,
  ): Promise<void> {
    const tenantCtx = tenantChannelContext(run);
    const lists: AddressLists = {
      suppressed: await suppressedAmong(run, Object.values(route)),
      blocked: await loadBlockedAddresses(run.db, run.tenantId, Object.values(route)),
    };

    // Direct routing skips preferences (no user account) but NOT rate limit
    // — direct sends can still be abused (webhook replays, test harnesses).
    for (const channel of channels) {
      const address = route[channel.name];
      if (!address) continue;
      const channelCtx = withSystemDbFor(tenantCtx, run.db, channel.name);
      // An address without an account can never have given the explicit consent.
      const gate = await evaluateChannelGate(run, channel.name, () =>
        requiresOptIn(run) ? "preference_disabled" : "open",
      );
      if (gate !== "open") {
        await logSkip(run, channel.name, recipientId, gate);
        continue;
      }
      const recipient = { kind: "address", address } as const;
      const attempt = { channel, channelCtx, address, recipientId, recipient };
      if (await skippedForAddress(run, attempt, lists)) continue;
      try {
        await sendUnlessSkipped(run, attempt);
      } catch (err) {
        await logFailure(run, channel.name, recipientId, address, "channel_error", err);
      }
    }
  }

  async function recipientIdsOf(
    run: NotifyRun,
    to: NonNullable<NotifyOptions["to"]>,
  ): Promise<readonly string[]> {
    if (typeof to === "string") return [to];
    if ("tenant" in to) {
      return resolveUserIdsForTenant(tenantRecipientDeps, run.db, to.tenant, to.roles);
    }
    return to;
  }

  // Never throws: a failing absence lookup must not stop the normal delivery.
  async function substituteCopiesFor(
    run: NotifyRun,
    userIds: readonly string[],
  ): Promise<readonly SubstituteCopy[]> {
    const entry = run.catalogEntry;
    if (entry?.substitute !== true || run.isSecurity) return [];
    try {
      return await resolveSubstituteCopies({
        db: run.db,
        tenantId: run.tenantId,
        recipientIds: userIds,
        today: await tenantToday(tenantConfigFor?.(run.tenantId)),
        entry,
      });
    } catch (err) {
      logError.warn("substitute lookup failed, the normal delivery goes on", {
        notificationType: run.notificationType,
        error: errorKindOf(err),
      });
      return [];
    }
  }

  async function deliverToRecipients(
    run: NotifyRun,
    to: NonNullable<NotifyOptions["to"]>,
  ): Promise<void> {
    const userIds = await recipientIdsOf(run, to);
    const copies = await substituteCopiesFor(run, userIds);
    const everyone = [...userIds, ...copies.map((copy) => copy.substituteUserId)];
    // Nothing to load when no stored preference can change the outcome.
    const skipsPreferences =
      run.isSecurity && (run.catalogEntry !== undefined || !requiresOptIn(run));
    const prefetched: PrefetchedRecipients = skipsPreferences
      ? { addresses: new Map(), gates: new Map(), preferences: new Map(), policies: new Map() }
      : await prefetchRecipients(run, everyone);
    const known = [...prefetched.addresses.values()].filter(
      (address): address is string => !!address,
    );
    const lookups: Lookups = {
      ...prefetched,
      suppressed: await suppressedAmong(run, known),
      blocked: await loadBlockedAddresses(run.db, run.tenantId, known),
    };

    for (const userId of userIds) {
      await deliverToUser(run, lookups, userId);
    }

    // The caller's unsubscribe link belongs to the absent person; a substitute copy carries none.
    const { unsubscribeUrl: _absentPersonsLink, ...copyData } = run.data ?? {};
    for (const copy of copies) {
      const copyRun = { ...run, onBehalf: copy, data: copyData };
      await deliverToUser(copyRun, lookups, copy.substituteUserId);
    }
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
      const { to, route, data, idempotencyKey, subjectKey } = options;
      assertSubjectKey(notificationType, subjectKey);
      const priority: NotifyPriority = options.priority ?? "normal";
      const run: NotifyRun = {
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
