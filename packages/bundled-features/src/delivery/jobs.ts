// delivery.send job handler. Async (queued-mode) channels are delivered here instead of inline in
// notify(): the job renders (if the channel has a render step) and sends in one step. Neither
// rendered HTML nor plaintext content sits in Redis or the job-run table; a retry renders again.
// The `queued` attempt event is written by the delivery-service at dispatch time; this handler
// appends the terminal sent/failed event on the same stream.
//
// Compatibility: jobs queued by earlier versions (delivery.render, and delivery.send carrying
// `address`/`sealedAddress`, `message` and `rendered`) are still in Redis at deploy time and must
// not fail. deliveryRenderJob and the legacy send payload shape drain them; new jobs never use them.

import type { DbConnection } from "@cosmicdrift/kumiko-framework/db";
import { deleteMany, fetchOne, selectMany, type TenantDb } from "@cosmicdrift/kumiko-framework/db";
import {
  type DeliveryErrorCode,
  type JobContext,
  type JobDeferral,
  type JobHandlerFn,
  type NotificationCatalogEntry,
  type Registry,
  SYSTEM_TENANT_ID,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { InternalError } from "@cosmicdrift/kumiko-framework/errors";
import { mailT, resolveMailLocale } from "@cosmicdrift/kumiko-framework/i18n";
import { systemTenantReadRunner } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import type { JobRunner } from "@cosmicdrift/kumiko-framework/jobs";
import type { DeliveryMode } from "@cosmicdrift/kumiko-types/notification-settings";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import * as z from "zod";
import { fileContextForTenant } from "../file-foundation/index.ts";
import { errorKindOf } from "../shared/index.ts";
import { activeMemberTenantIds } from "../tenant/index.ts";
import { isActiveSystemAdmin, USER_STATUS, userTable } from "../user/index.ts";
import { wasSubstitutionEnded } from "./absence-substitutes.ts";
import { isSecurityMail, mailAddressHash, selectBlockedAddressHashes } from "./address-block.ts";
import {
  emailAttachmentRefSchema,
  MAX_EMAIL_ATTACHMENTS,
  toAttachmentRef,
} from "./attachment-ref.ts";
import { appendAttemptEvent } from "./attempt-log.ts";
import { isProviderFeedbackFailure } from "./attempt-log-projection.ts";
import { buildChannelContext, withSystemDbFor } from "./channel-context.ts";
import { queueCollectedItem } from "./collected-items.ts";
import { collectedMailHoursOf } from "./collected-mail-hours.ts";
import {
  COLLECTED_MAIL_NOTIFICATION,
  DeliveryJobs,
  deliveryIdempotencyRedisKey,
  deliveryPriorityRank,
  EMAIL_CHANNEL_NAME,
} from "./constants.ts";
import { type NotificationPolicyRow, selectPoliciesOfMember } from "./db/queries/policies.ts";
import type { NotificationPreferenceRow } from "./db/queries/preferences.ts";
import { appHasInbox, collectChannels } from "./delivery-channels.ts";
import { isHeldNow, wasDiscardedByRelease } from "./delivery-hold.ts";
import { subjectKeySchema, wasWithdrawn } from "./delivery-withdrawal.ts";
import { WHEN_UNREAD_WAIT_MS } from "./effective-delivery-mode.ts";
import {
  channelMessageSchema,
  type DeliveryJobContent,
  jobContentFieldSchema,
  openJobContent,
} from "./job-content-seal.ts";
import { isDeliveryChannelStopped } from "./kill-switch.ts";
import { appPageOf, renderWithAppButton } from "./mail-app-button.ts";
import {
  MAIL_SETTINGS_URL_DATA_KEY,
  mailFooterNoteFor,
  SUBSTITUTE_NAMES_DATA_KEY,
  withMailFooterNote,
} from "./mail-footer-note.ts";
import { hasUserFeature } from "./member-settings-data.ts";
import {
  catalogDeliveryMode,
  catalogEntryOf,
  IN_APP_CHANNEL_NAME,
  isExpired,
  overridesOptOut,
  preferenceTypeNamesFor,
} from "./notification-catalog.ts";
import type { NotificationLinkFor } from "./notification-link.ts";
import { loadPreferencesByUser } from "./notification-preference-gate.ts";
import { notificationTypeNames } from "./notification-type-aliases.ts";
import { sealMailProof } from "./proofs.ts";
import { quietHoursRemainingMs, quietHoursZone, readQuietHours } from "./quiet-hours.ts";
import {
  openRecipientAddress,
  type RecipientAddressField,
  recipientAddressFieldSchema,
} from "./recipient-address-seal.ts";
import { deliveryAttemptsTable, deliveryCollectedItemsTable } from "./tables.ts";
import {
  ChannelDeferredError,
  type ChannelMessage,
  type DeliveryChannel,
  type DeliveryLogEntry,
  type RenderedMessage,
} from "./types.ts";

const jobBaseSchema = z.object({
  channelName: z.string(),
  tenantId: z.string(),
  recipientId: z.string().nullable(),
  notificationType: z.string(),
  deliveryAttemptId: z.string(),
  priority: z.enum(["critical", "normal", "low"]),
  idempotencyKey: z.string().optional(),
  // The notify() key as given, for the channel context; idempotencyKey above is only the release key.
  notifyIdempotencyKey: z.string().optional(),
  // Ties the send to the in-app message of the same notify() call.
  notifyCallId: z.string().optional(),
  // The occasion the call names; a withdrawal of it drops the send.
  subjectKey: subjectKeySchema.optional(),
  // Set only for notifications with a catalog entry; older payloads carry neither and skip the re-check.
  queuedAt: z.number().optional(),
  // When notify() was called, the point a withdrawal is measured from; older payloads carry none.
  notifiedAt: z.number().optional(),
  recipientIsUser: z.boolean().optional(),
});

type JobBase = z.infer<typeof jobBaseSchema>;

const currentSendJobPayloadSchema = jobBaseSchema.and(jobContentFieldSchema);

// Payloads queued before the single send job: message and address travel as separate fields.
const legacyRenderJobPayloadSchema = jobBaseSchema
  .extend({ message: channelMessageSchema })
  .and(recipientAddressFieldSchema);

const legacySendJobPayloadSchema = jobBaseSchema
  .extend({
    message: channelMessageSchema,
    rendered: z
      .object({
        html: z.string(),
        subject: z.string(),
        text: z.string().optional(),
        fromName: z.string().optional(),
        replyTo: z.string().optional(),
        attachments: z.array(emailAttachmentRefSchema).max(MAX_EMAIL_ATTACHMENTS).optional(),
      })
      .optional(),
  })
  .and(recipientAddressFieldSchema);

const sendJobPayloadSchema = z.union([currentSendJobPayloadSchema, legacySendJobPayloadSchema]);

type LegacyRenderJobPayload = z.infer<typeof legacyRenderJobPayloadSchema>;
type LegacySendJobPayload = z.infer<typeof legacySendJobPayloadSchema>;
type LegacyRendered = LegacySendJobPayload["rendered"];

export function requireTenantScopedDeps(
  ctx: JobContext,
  tenantId: TenantId,
): { db: DbConnection; registry: Registry } {
  const registry = ctx.registry;
  if (!registry) throw new Error("delivery job: missing registry in job context");
  // delivery is r.systemScope()'d, so JobContext.systemDb is guaranteed; unsafeRaw
  // hands the underlying DbConnection to both — safe since they filter by tenantId themselves.
  // Attachment lookups read only this tenant's FileRefs, plus the system tenant's for inline images.
  if (!ctx.systemDb) {
    throw new InternalError({
      message: "delivery job: ctx.systemDb missing on a system-scoped job",
    });
  }
  // Also makes ctx.config (built for the job's tenant) the accessor of the payload tenant;
  // job contexts carry no configFor.
  ctx.systemDb.assertTenantMatch(tenantId);
  const db = ctx.systemDb.unsafeRaw(
    "attempt append and channel context filter by this job's tenantId; attachment lookup reads only the job tenant's FileRefs plus, for inline images, the system tenant's",
  ) as DbConnection; // @cast-boundary db-operator — DbRunner narrows to DbConnection, jobs never run inside a DbTx
  return { db, registry };
}

function resolveChannel(registry: Registry, name: string): DeliveryChannel {
  const channel = collectChannels(registry).find((c) => c.name === name);
  if (!channel) throw new Error(`delivery job: unknown channel "${name}"`);
  return channel;
}

function toMessage(message: DeliveryJobContent["message"]): ChannelMessage {
  return {
    notificationType: message.notificationType,
    title: message.title,
    body: message.body,
    data: message.data,
    locale: message.locale,
  };
}

// The collected mail has no catalog entry, so it carries its reason and the settings link itself.
function withCollectedMailFooterNote(message: ChannelMessage): ChannelMessage {
  const lang = resolveMailLocale(message.locale ?? "en");
  const settingsUrl = message.data?.[MAIL_SETTINGS_URL_DATA_KEY];
  return withMailFooterNote(message, {
    reason: mailT(lang, "mail.footerNote.reasonCollected"),
    ...(typeof settingsUrl === "string" && {
      settings: { label: mailT(lang, "mail.footerNote.settingsLink"), url: settingsUrl },
    }),
  });
}

// Mails of the notification catalog say why they come and where to change it.
async function withCatalogFooterNote(
  message: ChannelMessage,
  p: z.infer<typeof sendJobPayloadSchema>,
  ctx: JobContext,
  tenantId: TenantId,
): Promise<ChannelMessage> {
  if (p.notificationType === COLLECTED_MAIL_NOTIFICATION) {
    return withCollectedMailFooterNote(message);
  }
  const entry = catalogEntryOf(ctx.registry, p.notificationType);
  // skip: not a catalog mail to a user, nothing to explain
  if (
    entry === undefined ||
    ctx.registry === undefined ||
    p.channelName !== EMAIL_CHANNEL_NAME ||
    p.recipientIsUser !== true ||
    p.recipientId === null
  ) {
    return message;
  }
  const settingsUrl = message.data?.[MAIL_SETTINGS_URL_DATA_KEY];
  const substituteNames = message.data?.[SUBSTITUTE_NAMES_DATA_KEY];
  const note = await mailFooterNoteFor({
    db: requireTenantScopedDeps(ctx, tenantId).db,
    registry: ctx.registry,
    tenantId,
    userId: p.recipientId,
    entry,
    notificationType: p.notificationType,
    channelName: p.channelName,
    locale: message.locale ?? "en",
    settingsUrl: typeof settingsUrl === "string" ? settingsUrl : undefined,
    hasUnsubscribeLink: typeof message.data?.["unsubscribeUrl"] === "string",
    substituteFor: typeof substituteNames === "string" ? substituteNames : undefined,
  });
  return note === undefined ? message : withMailFooterNote(message, note);
}

// The footer is an add-on: a failing lookup (unreadable name, missing key) must not stop the mail.
async function withCatalogFooterNoteOrPlain(
  message: ChannelMessage,
  p: z.infer<typeof sendJobPayloadSchema>,
  ctx: JobContext,
  tenantId: TenantId,
): Promise<ChannelMessage> {
  try {
    return await withCatalogFooterNote(message, p, ctx, tenantId);
  } catch (err) {
    ctx.obs.log.warn(`delivery.${p.channelName} footer note failed: ${errorKindOf(err)}`, {
      notificationType: p.notificationType,
      channel: p.channelName,
    });
    return message;
  }
}

export function entryFor(
  p: Pick<JobBase, "tenantId" | "notificationType" | "channelName" | "recipientId" | "priority">,
  status: DeliveryLogEntry["status"],
  error: DeliveryErrorCode | null,
  address: string | null,
  confirmed?: false,
): DeliveryLogEntry {
  return {
    tenantId: p.tenantId as TenantId, // @cast-boundary engine-payload — job payload string is the stream tenant
    notificationType: p.notificationType,
    channel: p.channelName,
    recipientId: p.recipientId,
    recipientAddress: address,
    status,
    error,
    priority: p.priority,
    ...(confirmed === false && { confirmed }),
  };
}

// Assumes ctx.services.redis is the handle the service claimed on; runProdApp wires the same
// instance into both.
async function releaseIdempotencyKey(ctx: JobContext, p: JobBase): Promise<void> {
  // skip: no idempotency key was claimed for this notification
  if (!p.idempotencyKey) return;
  if (!ctx.services.redis) {
    ctx.obs.log.warn("delivery: idempotency key not released, job context has no redis", {
      notificationType: p.notificationType,
    });
    return;
  }
  try {
    await ctx.services.redis.del(deliveryIdempotencyRedisKey(p.tenantId, p.idempotencyKey));
  } catch (err) {
    ctx.obs.log.warn(`delivery: idempotency key release failed: ${errorKindOf(err)}`, {
      notificationType: p.notificationType,
    });
  }
}

// Only the final retry frees the key: earlier failures are retried by the runner and
// must still dedup.
async function releaseIdempotencyOnTerminalFailure(ctx: JobContext, p: JobBase): Promise<void> {
  // skip: not the last attempt, the runner retries and the key must keep deduplicating
  if (!ctx.finalAttempt) return;
  await releaseIdempotencyKey(ctx, p);
}

// Covers every throw after the payload parsed, not just the attempt-logged ones: a
// missing registry or unknown channel on the last attempt would otherwise hold the key
// until its TTL.
async function releasingKeyOnTerminalFailure<T>(
  ctx: JobContext,
  p: JobBase,
  run: () => Promise<T>,
): Promise<T> {
  try {
    return await run();
  } catch (err) {
    await releaseIdempotencyOnTerminalFailure(ctx, p);
    throw err;
  }
}

// The job runner stores err.message in the run row, and BullMQ keeps failedReason and
// the stack trace in Redis in plain text, so the rethrown error carries only the code.
// The log gets the error class only: adapter texts can carry names or phone numbers.
async function failAttempt(
  ctx: JobContext,
  db: DbConnection,
  registry: Registry,
  p: JobBase,
  address: string | null,
  code: DeliveryErrorCode,
  err: unknown,
): Promise<never> {
  ctx.obs.log.error(`delivery.${p.channelName} ${code}: ${errorKindOf(err)}`, {
    notificationType: p.notificationType,
    channel: p.channelName,
  });
  // While the runner still retries, the mail is on its way: "failed" would read as the final answer.
  const status = ctx.finalAttempt ? "failed" : "queued";
  await appendAttemptEvent(db, registry, p.deliveryAttemptId, entryFor(p, status, code, address));
  throw new Error(code);
}

// Render (if the channel has a render step) and deliver. On failure: record the terminal
// failed event and rethrow so BullMQ retries the whole job, which renders again.
export function createDeliverySendJob(linkFor: NotificationLinkFor | undefined): JobHandlerFn {
  return async (payload, ctx) => {
    const p = sendJobPayloadSchema.parse(payload);
    return releasingKeyOnTerminalFailure(ctx, p, () => sendStep(p, ctx, linkFor));
  };
}

export const deliverySendJob: JobHandlerFn = createDeliverySendJob(undefined);

// Legacy payloads carry address and message as separate fields, and a send step may already hold
// the rendered message; current payloads carry one content field.
async function openSendContent(
  p: z.infer<typeof sendJobPayloadSchema>,
  tenantId: TenantId,
  ctx: JobContext,
): Promise<{ content: DeliveryJobContent; rendered: LegacyRendered }> {
  if ("message" in p) {
    const address = await openRecipientAddress(p, tenantId, ctx.services.configEncryption);
    return { content: { address, message: p.message }, rendered: p.rendered };
  }
  return {
    content: await openJobContent(p, tenantId, ctx.services.configEncryption),
    rendered: undefined,
  };
}

export async function isRecipientDeleted(
  db: DbConnection | TenantDb,
  registry: Registry,
  userId: string,
): Promise<boolean> {
  // skip: without the user feature there is no user table to ask
  if (!hasUserFeature(registry)) return false;
  const row = await fetchOne<{ status: string; isDeleted: boolean }>(db, userTable, {
    id: userId,
  });
  return row === undefined || row.isDeleted || row.status === USER_STATUS.Deleted;
}

export type SendSkipReason = Extract<
  DeliveryErrorCode,
  | "expired"
  | "recipient_deleted"
  | "not_a_member"
  | "preference_disabled"
  | "already_read"
  | "held"
  | "address_blocked"
  | "withdrawn"
  | "channel_disabled"
  | "collected"
>;

// `mark` is the reason the log shows while the job waits.
type WaitMark = "held" | "quiet_hours";
type SendGate = SendSkipReason | { readonly waitMs: number; readonly mark?: WaitMark } | undefined;

type GateSubject = Pick<
  JobBase,
  | "notificationType"
  | "channelName"
  | "queuedAt"
  | "notifiedAt"
  | "subjectKey"
  | "deliveryAttemptId"
  | "recipientId"
>;

const HOLD_RECHECK_MS = 10 * 60 * 1000;

// A message with no in-app counterpart (channel not mounted, skipped or failed) counts as unread:
// a notification must never be lost.
export async function wasReadInApp(
  db: DbConnection,
  registry: Registry,
  p: Pick<JobBase, "notifyCallId">,
  tenantId: TenantId,
  userId: string,
): Promise<boolean> {
  if (p.notifyCallId === undefined) return false;
  const inApp = collectChannels(registry).find((channel) => channel.name === IN_APP_CHANNEL_NAME);
  const read = await inApp?.wasRead?.(db, { tenantId, userId, notifyCallId: p.notifyCallId });
  return read === true;
}

export async function recipientBlockReason(
  db: DbConnection,
  registry: Registry,
  tenantId: TenantId,
  recipientId: string,
  entry: NotificationCatalogEntry | undefined,
): Promise<SendSkipReason | undefined> {
  // Content is sealed under the app key, not the person's, so erasure alone does not stop this job.
  // The grace period before deletion (deletionRequested) still counts as present.
  if (await isRecipientDeleted(db, registry, recipientId)) return "recipient_deleted";
  if (entry !== undefined && overridesOptOut(entry)) return undefined;
  // delivery requires tenant, so the membership table is always there.
  const memberOf = await activeMemberTenantIds(db, recipientId);
  if (memberOf.has(tenantId)) return undefined;
  // Platform recipients belong to the system tenant by role, not by membership row.
  if (
    tenantId === SYSTEM_TENANT_ID &&
    hasUserFeature(registry) &&
    (await isActiveSystemAdmin(db, recipientId))
  ) {
    return undefined;
  }
  return "not_a_member";
}

export function deliveryModeFrom(
  p: Pick<JobBase, "notificationType" | "channelName" | "priority">,
  registry: Registry,
  entry: NotificationCatalogEntry,
  stored: {
    readonly rows: readonly NotificationPreferenceRow[];
    readonly policies: readonly NotificationPolicyRow[];
  },
): DeliveryMode {
  return catalogDeliveryMode({
    entry,
    rows: stored.rows,
    policies: stored.policies,
    names: notificationTypeNames(registry, p.notificationType),
    channelName: p.channelName,
    priority: p.priority,
    collectedHours: collectedMailHoursOf(registry),
    hasInbox: appHasInbox(registry),
  });
}

export async function deliveryModeNow(
  p: Pick<JobBase, "notificationType" | "channelName" | "priority">,
  db: DbConnection,
  registry: Registry,
  tenantId: TenantId,
  recipientId: string,
  entry: NotificationCatalogEntry,
): Promise<DeliveryMode> {
  const byUser = await loadPreferencesByUser(
    db,
    tenantId,
    [recipientId],
    preferenceTypeNamesFor(notificationTypeNames(registry, p.notificationType), entry),
  );
  return deliveryModeFrom(p, registry, entry, {
    rows: byUser.get(recipientId) ?? [],
    policies: await selectPoliciesOfMember(db, tenantId, recipientId),
  });
}

async function preferenceGate(
  p: JobBase,
  db: DbConnection,
  registry: Registry,
  tenantId: TenantId,
  recipientId: string,
  entry: NotificationCatalogEntry,
  canWait: boolean,
): Promise<SendGate> {
  const mode = await deliveryModeNow(p, db, registry, tenantId, recipientId, entry);
  if (mode === "never") return "preference_disabled";
  if (mode === "immediate") return undefined;
  if (mode === "collected") return "collected";

  const waitedMs = p.queuedAt === undefined ? WHEN_UNREAD_WAIT_MS : Date.now() - p.queuedAt;
  if (waitedMs < WHEN_UNREAD_WAIT_MS && canWait) {
    return { waitMs: Math.ceil(WHEN_UNREAD_WAIT_MS - waitedMs) };
  }
  return (await wasReadInApp(db, registry, p, tenantId, recipientId)) ? "already_read" : undefined;
}

// An operator hold keeps the mail waiting, but never longer than its own lifetime: the expiry
// check above then ends the wait.
async function holdGate(
  p: GateSubject,
  db: DbConnection,
  registry: Registry,
  tenantId: TenantId,
  entry: NotificationCatalogEntry | undefined,
  canWait: boolean,
): Promise<SendGate> {
  // skip: a code or link of one person is never held
  if (entry !== undefined && overridesOptOut(entry)) return undefined;
  const message = { tenantId, channel: p.channelName, notificationType: p.notificationType };
  if (
    p.queuedAt !== undefined &&
    (await wasDiscardedByRelease(db, registry, message, p.queuedAt))
  ) {
    return "held";
  }
  if (!(await isHeldNow(db, registry, message))) return undefined;
  // The collected mail summarises items that may be days old by the time a hold ends: it ends here.
  if (!canWait || p.notificationType === COLLECTED_MAIL_NOTIFICATION) return "held";
  const remainingMs = remainingLifetimeMs(p, entry) ?? HOLD_RECHECK_MS;
  return { waitMs: Math.max(1000, Math.min(HOLD_RECHECK_MS, remainingMs)), mark: "held" };
}

function remainingLifetimeMs(
  p: Pick<GateSubject, "queuedAt">,
  entry: NotificationCatalogEntry | undefined,
): number | undefined {
  if (entry === undefined || p.queuedAt === undefined) return undefined;
  return p.queuedAt + entry.timeToLiveMinutes * 60_000 - Date.now();
}

// Notices and marketing wait for the end of the person's quiet hours; alarms, security messages,
// critical priority and the bell do not. A job that cannot wait sends at once, so the message is never lost.
async function quietHoursGate(
  p: JobBase,
  db: DbConnection,
  registry: Registry,
  recipientId: string,
  entry: NotificationCatalogEntry,
  canWait: boolean,
  tenantZone: () => string,
): Promise<SendGate> {
  if (!canWait || p.channelName === IN_APP_CHANNEL_NAME || p.priority === "critical") {
    return undefined;
  }
  if (entry.kind !== "notice" && entry.kind !== "marketing") return undefined;
  const own = await readQuietHours(systemTenantReadRunner(db), recipientId);
  if (own === undefined) return undefined;
  const zone = await quietHoursZone(db, registry, recipientId, tenantZone);
  const now = Temporal.Instant.fromEpochMilliseconds(Date.now());
  const quietMs = quietHoursRemainingMs(now, zone, own.quietHours);
  if (quietMs === undefined) return undefined;
  const remainingMs = remainingLifetimeMs(p, entry) ?? quietMs;
  // Rechecked like a hold, so a window the person switches off or shortens takes effect.
  const waitMs = Math.max(1000, Math.min(HOLD_RECHECK_MS, quietMs, remainingMs));
  return { waitMs, mark: "quiet_hours" };
}

// The first wait shows its reason in the log; later rechecks write nothing.
async function markWaitingOnce(
  db: DbConnection,
  registry: Registry,
  p: JobBase,
  mark: WaitMark,
): Promise<void> {
  const row = await fetchOne<{ error: string | null }>(db, deliveryAttemptsTable, {
    id: p.deliveryAttemptId,
  });
  if (row?.error === mark) return;
  await appendAttemptEvent(db, registry, p.deliveryAttemptId, entryFor(p, "queued", mark, null));
}

// Dropped after queueing: the sender took the message back, or the substitution it was copied for ended.
async function isWithdrawn(
  p: GateSubject,
  db: DbConnection,
  tenantId: TenantId,
  entry: ReturnType<typeof catalogEntryOf>,
): Promise<boolean> {
  if (p.queuedAt === undefined) return false;
  const notifiedAt = p.notifiedAt ?? p.queuedAt;
  if (p.subjectKey !== undefined && (await wasWithdrawn(db, tenantId, p.subjectKey, notifiedAt))) {
    return true;
  }
  return (
    entry?.substitute === true && (await wasSubstitutionEnded(db, tenantId, p.deliveryAttemptId))
  );
}

// The one order of checks for a single send and for a line of the collected mail. `userId` is only
// set for a recipient with an account; `preference` judges the person's own choice last.
export async function judgeBeforeSend<TVerdict>(args: {
  readonly subject: GateSubject;
  readonly db: DbConnection;
  readonly registry: Registry;
  readonly tenantId: TenantId;
  readonly userId: string | undefined;
  readonly canWait: boolean;
  readonly preference: (entry: NotificationCatalogEntry, userId: string) => Promise<TVerdict>;
  // A caller judging many messages of one person passes a memoized lookup.
  readonly blockReason?: (
    entry: NotificationCatalogEntry | undefined,
    userId: string,
  ) => Promise<SendSkipReason | undefined>;
}): Promise<SendGate | TVerdict> {
  const { subject, db, registry, tenantId, userId, canWait } = args;
  const entry = catalogEntryOf(registry, subject.notificationType);
  const { queuedAt } = subject;
  if (entry !== undefined && queuedAt !== undefined && isExpired(entry, queuedAt, Date.now())) {
    return "expired";
  }
  if (await isWithdrawn(subject, db, tenantId, entry)) return "withdrawn";
  const held = await holdGate(subject, db, registry, tenantId, entry, canWait);
  if (held !== undefined) return held;
  // The collected mail has no catalog entry but still goes to a person who must exist and belong.
  if (entry === undefined && subject.notificationType !== COLLECTED_MAIL_NOTIFICATION) {
    return undefined;
  }
  // skip: no user recipient (route address) or payload from before the re-check
  if (userId === undefined) return undefined;
  const blocked = await (args.blockReason?.(entry, userId) ??
    recipientBlockReason(db, registry, tenantId, userId, entry));
  if (blocked !== undefined || entry === undefined) return blocked;
  return args.preference(entry, userId);
}

// Time, membership and preferences change between queueing and sending; the same gate as at
// queueing decides again, before the sealed content is opened.
async function reasonToSkipBeforeSend(
  p: JobBase,
  db: DbConnection,
  registry: Registry,
  tenantId: TenantId,
  canWait: boolean,
  extensions: Readonly<Record<string, unknown>>,
  tenantZone: () => string,
): Promise<SendGate> {
  if (await isDeliveryChannelStopped(extensions, tenantId, p.channelName)) {
    return "channel_disabled";
  }
  return judgeBeforeSend({
    subject: p,
    db,
    registry,
    tenantId,
    userId: p.recipientIsUser === true ? (p.recipientId ?? undefined) : undefined,
    canWait,
    preference: async (entry, userId) =>
      (await preferenceGate(p, db, registry, tenantId, userId, entry, canWait)) ??
      quietHoursGate(p, db, registry, userId, entry, canWait, tenantZone),
  });
}

// Waiting notices end only once the mail that carries them is known to be out.
export async function settleCollectedItems(
  db: DbConnection,
  registry: Registry,
  tenantId: TenantId,
  mailKey: string,
  collectedIntoAttemptId: string | undefined,
): Promise<void> {
  const rows = await selectMany<{
    id: string;
    recipientId: string;
    deliveryAttemptId: string;
    notificationType: string;
    priority: JobBase["priority"];
  }>(db, deliveryCollectedItemsTable, { tenantId, mailKey });
  for (const row of rows) {
    const identity = { ...row, tenantId, channelName: EMAIL_CHANNEL_NAME };
    await appendAttemptEvent(db, registry, row.deliveryAttemptId, {
      ...entryFor(identity, "skipped", "collected_into", null),
      ...(collectedIntoAttemptId !== undefined && { collectedIntoAttemptId }),
    });
    await deleteMany(db, deliveryCollectedItemsTable, { id: row.id });
  }
}

// The block gate at queueing already let security mails through and counted them; here only the
// block itself is checked again, because the address may have bounced while the job waited.
async function skipBlockedAddress(
  p: JobBase,
  db: DbConnection,
  registry: Registry,
  tenantId: TenantId,
  address: string,
): Promise<boolean> {
  if (isSecurityMail(registry, p.notificationType, p.priority)) return false;
  const addressHash = mailAddressHash(p.channelName, address);
  if (addressHash === undefined) return false;
  const blocked = await selectBlockedAddressHashes(db, tenantId, [addressHash]);
  if (!blocked.has(addressHash)) return false;
  await appendAttemptEvent(db, registry, p.deliveryAttemptId, {
    ...entryFor(p, "skipped", "address_blocked", null),
    addressHash,
  });
  return true;
}

// Either waits and comes back, or ends the job as done: a retry would only reach the same verdict.
async function stopAtGate(
  p: JobBase,
  ctx: JobContext,
  db: DbConnection,
  registry: Registry,
  gate: NonNullable<SendGate>,
): Promise<JobDeferral | undefined> {
  if (typeof gate === "object") {
    if (gate.mark !== undefined) await markWaitingOnce(db, registry, p, gate.mark);
    return ctx.defer(gate.waitMs);
  }
  await appendAttemptEvent(db, registry, p.deliveryAttemptId, entryFor(p, "skipped", gate, null));
  return undefined;
}

// A collected item ends the job as done; a gate that does not apply (or a mail that cannot be
// collected) lets the send go on.
async function stopAtGateOrCollect(
  p: z.infer<typeof sendJobPayloadSchema>,
  ctx: JobContext,
  db: DbConnection,
  registry: Registry,
  gate: SendGate,
): Promise<{ readonly deferral: JobDeferral | undefined } | undefined> {
  if (gate === undefined) return undefined;
  if (gate === "collected") {
    return (await queueForCollectedMail(p, db, registry)) ? { deferral: undefined } : undefined;
  }
  return { deferral: await stopAtGate(p, ctx, db, registry, gate) };
}

// The sealed text must exist before the mail leaves; a failed store fails the send, so the retry
// seals again (the unique attempt id keeps it to one proof).
async function sealProofOf(
  p: z.infer<typeof sendJobPayloadSchema>,
  ctx: JobContext,
  db: DbConnection,
  registry: Registry,
  address: string,
  rendered: RenderedMessage | undefined,
): Promise<{ readonly error: unknown } | undefined> {
  if (rendered === undefined) return undefined;
  try {
    await sealMailProof(
      db,
      {
        registry,
        channelName: p.channelName,
        notificationType: p.notificationType,
        tenantId: p.tenantId,
        deliveryAttemptId: p.deliveryAttemptId,
        recipientId: p.recipientId,
        address,
        rendered,
        now: () => ctx.tz.now(),
      },
      ctx.services.configEncryption,
    );
    return undefined;
  } catch (error) {
    return { error };
  }
}

function sendChannelContext(
  p: z.infer<typeof sendJobPayloadSchema>,
  ctx: JobContext,
  db: DbConnection,
  registry: Registry,
  tenantId: TenantId,
) {
  const tenantCtx = buildChannelContext(
    db,
    registry,
    undefined,
    tenantId,
    ctx.services.secrets,
    ctx.config,
    {
      filesForTenant: (fileTenantId) =>
        fileContextForTenant(ctx, ctx.systemUser.tenantId, fileTenantId),
      idempotencyKey: p.notifyIdempotencyKey,
      log: ctx.obs.log,
      notifyCallId: p.notifyCallId,
      platformConfig: ctx.tenants?.config?.(SYSTEM_TENANT_ID),
    },
  );
  const channelCtx = {
    ...withSystemDbFor(tenantCtx, db, p.channelName),
    ...(p.queuedAt !== undefined && { queuedAtEpochMs: p.queuedAt }),
    ...(p.subjectKey !== undefined && { subjectKey: p.subjectKey }),
    deliveryAttemptId: p.deliveryAttemptId,
  };
  return channelCtx;
}

async function recordSendOutcome(
  p: z.infer<typeof sendJobPayloadSchema>,
  ctx: JobContext,
  db: DbConnection,
  registry: Registry,
  tenantId: TenantId,
  address: string,
  result: Awaited<ReturnType<DeliveryChannel["send"]>>,
): Promise<void> {
  // The message is out: rethrowing here would make BullMQ retry and send it again.
  try {
    await appendAttemptEvent(
      db,
      registry,
      p.deliveryAttemptId,
      entryFor(p, result.status, result.error ?? null, result.address ?? address, result.confirmed),
    );
  } catch (err) {
    ctx.obs.log.error(
      `delivery.${p.channelName} sent but attempt log failed: ${errorKindOf(err)}`,
      { notificationType: p.notificationType, channel: p.channelName },
    );
  }
  if (p.notificationType === COLLECTED_MAIL_NOTIFICATION && result.status === "sent") {
    await settleAfterSend(p, ctx, db, registry, tenantId);
  }
  // A soft failure ends the job successfully, so no retry follows and the caller's
  // retry must not be skipped as a duplicate.
  if (result.status === "failed") await releaseIdempotencyKey(ctx, p);
}

async function sendStep(
  p: z.infer<typeof sendJobPayloadSchema>,
  ctx: JobContext,
  linkFor: NotificationLinkFor | undefined,
): Promise<JobDeferral | undefined> {
  const tenantId = p.tenantId as TenantId; // @cast-boundary engine-payload — stream tenant
  const { db, registry } = requireTenantScopedDeps(ctx, tenantId);
  const gate = await reasonToSkipBeforeSend(
    p,
    db,
    registry,
    tenantId,
    ctx.canDefer,
    ctx.services.extensions,
    () => ctx.tz.tenant,
  );
  const stopped = await stopAtGateOrCollect(p, ctx, db, registry, gate);
  if (stopped !== undefined) return stopped.deferral;
  const channel = resolveChannel(registry, p.channelName);
  const channelCtx = sendChannelContext(p, ctx, db, registry, tenantId);

  // A missing or rotated key must not hide the original failure, so the log row just omits the address.
  let opened: Awaited<ReturnType<typeof openSendContent>>;
  try {
    opened = await openSendContent(p, tenantId, ctx);
  } catch (err) {
    return failAttempt(ctx, db, registry, p, null, "send_failed", err);
  }
  const { content } = opened;
  if (await skipBlockedAddress(p, db, registry, tenantId, content.address)) return undefined;
  let message = await withCatalogFooterNoteOrPlain(toMessage(content.message), p, ctx, tenantId);

  let rendered: RenderedMessage | undefined = opened.rendered;
  const render = channel.render?.bind(channel);
  if (rendered === undefined && render) {
    try {
      const appPage = appPageOf({
        job: p,
        content,
        registry,
        tenantId,
        linkFor,
        onMappingError: (error) =>
          ctx.obs.log.warn("mail link mapping failed", { error: errorKindOf(error) }),
      });
      ({ message, rendered } = await renderWithAppButton(
        (toRender) => render(toRender, channelCtx),
        message,
        appPage,
      ));
    } catch (err) {
      return failAttempt(ctx, db, registry, p, content.address, "render_failed", err);
    }
  }

  const sealed = await sealProofOf(p, ctx, db, registry, content.address, rendered);
  if (sealed !== undefined) {
    return failAttempt(ctx, db, registry, p, content.address, "send_failed", sealed.error);
  }

  let result: Awaited<ReturnType<typeof channel.send>>;
  try {
    result = await channel.send(content.address, message, channelCtx, rendered);
  } catch (err) {
    // The attempt stays queued; the gate ends it as expired if its validity runs out meanwhile.
    if (err instanceof ChannelDeferredError && ctx.canDefer) return ctx.defer(err.delayMs);
    return failAttempt(ctx, db, registry, p, content.address, "send_failed", err);
  }

  await recordSendOutcome(p, ctx, db, registry, tenantId, content.address, result);
  return undefined;
}

// Never throws, the mail is out: items left behind are closed by the next collection run.
async function settleAfterSend(
  p: JobBase,
  ctx: JobContext,
  db: DbConnection,
  registry: Registry,
  tenantId: TenantId,
): Promise<void> {
  if (p.notifyIdempotencyKey === undefined) return;
  try {
    await settleCollectedItems(db, registry, tenantId, p.notifyIdempotencyKey, p.deliveryAttemptId);
  } catch (err) {
    ctx.obs.log.error(`delivery: collected items not closed: ${errorKindOf(err)}`, {
      notificationType: p.notificationType,
    });
  }
}

// A payload from before sealing carries plain content and keeps being sent at once: the waiting
// table only holds sealed content.
async function queueForCollectedMail(
  p: z.infer<typeof sendJobPayloadSchema>,
  db: DbConnection,
  registry: Registry,
): Promise<boolean> {
  if ("message" in p || p.sealedContent === undefined || p.recipientId === null) return false;
  // A retry may come after the collection job took the item (the attempt is then skipped) or after
  // the provider's verdict: it must neither queue the item again nor reopen the log row. A plain
  // "failed" is a send attempt that threw for the retry, so that one still gets collected.
  const row = await fetchOne<{ status: string; error: string | null }>(db, deliveryAttemptsTable, {
    id: p.deliveryAttemptId,
  });
  if (row?.status === "skipped" || row?.status === "sent") return true;
  if (row?.status === "failed" && isProviderFeedbackFailure(row.error)) return true;
  // Event first: if it fails the retry starts over, and a failure after it leaves a retry that
  // still creates the item. The other order lets the collection job finish before the event lands.
  if (row?.error !== "collected") {
    await appendAttemptEvent(
      db,
      registry,
      p.deliveryAttemptId,
      entryFor(p, "queued", "collected", null),
    );
  }
  await queueCollectedItem(db, {
    tenantId: p.tenantId,
    recipientId: p.recipientId,
    deliveryAttemptId: p.deliveryAttemptId,
    notificationType: p.notificationType,
    priority: p.priority,
    notifyCallId: p.notifyCallId,
    subjectKey: p.subjectKey,
    queuedAtEpochMs: p.queuedAt ?? Date.now(),
    sealedContent: p.sealedContent,
  });
  return true;
}

function toSendRendered(rendered: RenderedMessage): LegacyRendered {
  return {
    html: rendered.html,
    subject: rendered.subject,
    ...(rendered.text !== undefined && { text: rendered.text }),
    ...(rendered.fromName !== undefined && { fromName: rendered.fromName }),
    ...(rendered.replyTo !== undefined && { replyTo: rendered.replyTo }),
    ...(rendered.attachments !== undefined && {
      attachments: rendered.attachments.map(toAttachmentRef),
    }),
  };
}

// A missing or rotated key must not hide the original failure, so the log row just omits the address.
async function addressForAttemptLog(
  p: RecipientAddressField & { readonly tenantId: string },
  ctx: JobContext,
): Promise<string | null> {
  try {
    return await openRecipientAddress(
      p,
      p.tenantId as TenantId, // @cast-boundary engine-payload — job payload string is the stream tenant
      ctx.services.configEncryption,
    );
  } catch {
    return null;
  }
}

// Drains render jobs queued before the single send job: renders, then dispatches a legacy-shaped
// send job carrying the rendered message. On failure: record the terminal failed event and
// rethrow so BullMQ retries this step.
export const deliveryRenderJob: JobHandlerFn = async (payload, ctx) => {
  const p = legacyRenderJobPayloadSchema.parse(payload);
  return releasingKeyOnTerminalFailure(ctx, p, () => legacyRenderStep(p, ctx));
};

async function legacyRenderStep(p: LegacyRenderJobPayload, ctx: JobContext): Promise<void> {
  const tenantId = p.tenantId as TenantId; // @cast-boundary engine-payload — stream tenant
  const { db, registry } = requireTenantScopedDeps(ctx, tenantId);
  const channel = resolveChannel(registry, p.channelName);
  const tenantCtx = buildChannelContext(
    db,
    registry,
    undefined,
    tenantId,
    ctx.services.secrets,
    ctx.config,
    {
      filesForTenant: (fileTenantId) =>
        fileContextForTenant(ctx, ctx.systemUser.tenantId, fileTenantId),
      idempotencyKey: p.notifyIdempotencyKey,
      log: ctx.obs.log,
      notifyCallId: p.notifyCallId,
      platformConfig: ctx.tenants?.config?.(SYSTEM_TENANT_ID),
    },
  );
  const channelCtx = withSystemDbFor(tenantCtx, db, p.channelName);

  let rendered: RenderedMessage;
  try {
    if (!channel.render) {
      throw new Error(`delivery.render: channel "${p.channelName}" has no render step`);
    }
    rendered = await channel.render(toMessage(p.message), channelCtx);
  } catch (err) {
    return failAttempt(
      ctx,
      db,
      registry,
      p,
      await addressForAttemptLog(p, ctx),
      "render_failed",
      err,
    );
  }
  try {
    const jobRunner = ctx.services.jobRunner as JobRunner; // @cast-boundary engine-bridge — dispatch lives on the concrete runner
    await jobRunner.dispatch(
      DeliveryJobs.send,
      { ...p, rendered: toSendRendered(rendered) },
      { priority: deliveryPriorityRank[p.priority] },
    );
  } catch (err) {
    return failAttempt(
      ctx,
      db,
      registry,
      p,
      await addressForAttemptLog(p, ctx),
      "channel_error",
      err,
    );
  }
}
