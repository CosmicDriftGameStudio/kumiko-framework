import type { NotificationTemplateContext } from "@cosmicdrift/kumiko-framework/engine";
import { errorKindOf } from "../shared/index.ts";
import { type CollectedOrigin, collectedOriginFor } from "./collected-origin.ts";
import { EMAIL_CHANNEL_NAME } from "./constants.ts";
import { onBehalfMessage, onBehalfTitle } from "./delivery-gates.ts";
import { buildChannelMessage } from "./delivery-message.ts";
import { checkDeliveryRateLimit } from "./delivery-rate-limit.ts";
import { type Attempt, logSkip, type NotifyRun } from "./delivery-run.ts";
import { deliverViaChannel } from "./delivery-send.ts";
import { wasWithdrawn } from "./delivery-withdrawal.ts";
import { IN_APP_CHANNEL_NAME } from "./notification-catalog.ts";
import { TENANT_LOCALE_CONFIG_KEY } from "./template-context.ts";
import type { ChannelMessage } from "./types.ts";

// The limit caps what leaves the app. The app entry always shows, and a sign-in code must arrive
// even when other mails used up the hour.
async function withinRateLimit(run: NotifyRun, channelName: string): Promise<boolean> {
  const { rateLimit, logError } = run.service;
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

// Resolved per recipient for every template: arity cannot tell whether a wrapped, bound or
// defaulted template reads the context. A catalog notification gets it without a template too,
// because its mail footer and the default mail template render in the recipient's language.
async function templateContextFor(
  run: NotifyRun,
  userId: string | null,
  channelName: string,
): Promise<NotificationTemplateContext | undefined> {
  const { registry, templateResolver, tenantConfigFor } = run.service;
  const templateFn = registry.getAllNotifications().get(run.notificationType)?.templates?.[
    channelName
  ];
  if (templateFn === undefined && run.catalogEntry === undefined) return undefined;
  const key = `${run.tenantId}\u0000${userId ?? ""}`;
  return run.templateContexts.getOrInsertComputed(key, () => {
    const tenantConfig = tenantConfigFor?.(run.tenantId);
    return templateResolver.forRecipient({
      db: run.db,
      userId,
      requestedLocale: run.locale,
      tenantLocale: async () =>
        tenantConfig === undefined ? undefined : tenantConfig(TENANT_LOCALE_CONFIG_KEY),
    });
  });
}

async function composeMessage(
  run: NotifyRun,
  { channel, recipient }: Attempt,
): Promise<{ readonly message: ChannelMessage; readonly origin?: CollectedOrigin }> {
  const { registry, templateResolver } = run.service;
  const userId = recipient.kind === "user" ? recipient.userId : null;
  const templateContext = await templateContextFor(run, userId, channel.name);
  const message = buildChannelMessage(
    registry,
    templateResolver,
    run.notificationType,
    run.data,
    channel.name,
    run.locale,
    templateContext,
  );
  const origin =
    recipient.kind === "user"
      ? collectedOriginFor(registry, channel.name, run.data, message, templateContext)
      : undefined;
  if (run.onBehalf === undefined) return { message, origin };
  const speaker = templateContext ?? templateResolver.withoutLookup(run.locale);
  const isMail = channel.name === EMAIL_CHANNEL_NAME;
  return {
    message: onBehalfMessage(speaker, run.onBehalf, message, isMail),
    origin:
      origin?.title === undefined
        ? origin
        : { ...origin, title: onBehalfTitle(speaker, run.onBehalf, origin.title) },
  };
}

// Inside the caller's try: a failing language lookup or template fails this one delivery and
// leaves the other recipients untouched.
export async function sendUnlessSkipped(run: NotifyRun, attempt: Attempt): Promise<void> {
  const { channel, channelCtx, address, recipientId, recipient } = attempt;
  const skipReason = await skipReasonBeforeSend(run, channel.name);
  if (skipReason !== undefined) {
    // The send job logs a withdrawn mail without its address too.
    const extra =
      recipient.kind === "address" && skipReason === "rate_limited"
        ? { recipientAddress: address }
        : undefined;
    await logSkip(run, channel.name, recipientId, skipReason, extra);
    return;
  }
  const { message, origin } = await composeMessage(run, attempt);
  await deliverViaChannel(run, {
    ...attempt,
    message: await run.service.withMailLinks(run, message, channel.name, recipient, channelCtx),
    ...(origin !== undefined && { origin }),
  });
}
