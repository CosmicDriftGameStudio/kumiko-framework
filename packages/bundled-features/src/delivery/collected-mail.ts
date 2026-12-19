import { createHash } from "node:crypto";
import {
  type DbConnection,
  deleteMany,
  fetchOne,
  selectMany,
  updateMany,
} from "@cosmicdrift/kumiko-framework/db";
import {
  type DeliveryErrorCode,
  type FeatureRegistrar,
  type JobContext,
  type NotificationLocalizedTemplate,
  type NotificationTemplateContext,
  type NotifyDelivery,
  type Registry,
  type TemplateVariables,
  type TenantId,
  templateVariable,
} from "@cosmicdrift/kumiko-framework/engine";
import { InternalError } from "@cosmicdrift/kumiko-framework/errors";
import {
  createDeclaredI18n,
  hasMailTranslationKey,
  listMailLocales,
  mailT,
  resolveMailLocale,
} from "@cosmicdrift/kumiko-framework/i18n";
import { escapeHtml } from "@cosmicdrift/kumiko-renderer/headless";
import type { InAppNotificationTarget } from "@cosmicdrift/kumiko-types/in-app-notification-types";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import * as z from "zod";
import { errorKindOf, mailParagraph } from "../shared/index.ts";
import { wasSubstitutionEnded } from "./absence-substitutes.ts";
import { appendAttemptEvent } from "./attempt-log.ts";
import { DELIVERY_COLLECTED_HOURS_EXTENSION } from "./collected-mail-hours.ts";
import {
  COLLECTED_MAIL_NOTIFICATION,
  DEFAULT_COLLECTED_MAIL_HOURS,
  EMAIL_CHANNEL_NAME,
} from "./constants.ts";
import { isHeldNow, wasDiscardedByRelease } from "./delivery-hold.ts";
import { wasWithdrawn } from "./delivery-withdrawal.ts";
import { type DeliveryJobContent, openJobContent } from "./job-content-seal.ts";
import {
  deliveryModeNow,
  entryFor,
  recipientBlockReason,
  requireTenantScopedDeps,
  wasReadInApp,
} from "./jobs.ts";
import { isDeliveryChannelStopped } from "./kill-switch.ts";
import { SUBSTITUTE_SUBJECT_PREFIX_DATA_KEY } from "./mail-footer-note.ts";
import { hasUserFeature } from "./member-settings-data.ts";
import { catalogEntryOf, isExpired } from "./notification-catalog.ts";
import { createNotificationLabeller } from "./notification-label.ts";
import { readOwnEmail } from "./own-address.ts";
import { SealedPayloadInvalidError } from "./parse-sealed-payload.ts";
import { isAddressSuppressed, loadSuppressedAddresses } from "./suppressed-addresses.ts";
import {
  deliveryAttemptsTable,
  deliveryCollectedItemsTable,
  deliveryCollectedItemsTableMeta,
} from "./tables.ts";
import { createTemplateContextResolver, TENANT_LOCALE_CONFIG_KEY } from "./template-context.ts";
import { loadTenantNames } from "./tenant-names.ts";

const SUBJECT_ONE_KEY = "mail.collected.subjectOne";

type Priority = "critical" | "normal" | "low";

type CollectedItemRow = {
  readonly id: string;
  readonly recipientId: string;
  readonly deliveryAttemptId: string;
  readonly notificationType: string;
  readonly priority: Priority;
  readonly notifyCallId: string | null;
  readonly subjectKey: string | null;
  readonly queuedAt: Temporal.Instant;
  readonly mailKey: string | null;
  readonly content: string;
};

// What a collected mail turned down for good ends the waiting items with the same reason.
const FINAL_MAIL_REFUSALS: ReadonlySet<DeliveryErrorCode> = new Set([
  "address_blocked",
  "no_address",
  "recipient_deleted",
  "not_a_member",
  "preference_disabled",
]);

type SkipReason =
  | "expired"
  | "withdrawn"
  | "recipient_deleted"
  | "not_a_member"
  | "preference_disabled"
  | "already_read"
  | "held"
  | "unsubscribed";

// Not an end: the item stays and is looked at again at the next collection.
const STILL_HELD = "still_held";

type OpenItem = {
  readonly row: CollectedItemRow;
  readonly address: string;
  readonly title: string;
  readonly text: string | undefined;
  readonly link: string | undefined;
  readonly categoryLabel: string;
};

export const COLLECTED_MAIL_VARIABLES: TemplateVariables = {
  subject: templateVariable.text({ required: true }),
  intro: templateVariable.text({ required: true }),
  items: templateVariable.list(
    {
      heading: templateVariable.text(),
      title: templateVariable.text({ required: true }),
      text: templateVariable.text(),
      arrived: templateVariable.text({ required: true }),
      link: templateVariable.link(),
    },
    { required: true },
  ),
};

// One column: per entry an optional category heading (where the category changes), title, text,
// arrival time and, when the notification has a target, a link.
function bodyFor(locale: string): string {
  const open = escapeHtml(mailT(locale, "mail.collected.open"));
  const rowHtml = [
    `<h3 data-if="heading"><span data-variable="heading"></span></h3>`,
    `<p><strong><span data-variable="title"></span></strong></p>`,
    `<p data-if="text"><span data-variable="text"></span></p>`,
    `<p data-size="small"><span data-variable="arrived"></span></p>`,
    `<p data-if="link"><a href="{{link}}">${open}</a></p>`,
  ].join("");
  const introHtml = mailParagraph("{intro}");
  return `${introHtml}<table><tbody><tr data-each="items"><td>${rowHtml}</td></tr></tbody></table>`;
}

export function collectedMailTemplate(): NotificationLocalizedTemplate {
  const locales = [
    "en",
    ...listMailLocales().filter(
      (locale) => locale !== "en" && hasMailTranslationKey(locale, SUBJECT_ONE_KEY),
    ),
  ];
  return Object.fromEntries(
    locales.map((locale) => [
      locale,
      {
        body: bodyFor(locale),
        meta: { subject: "{{subject}}", category: "transactional" as const },
      },
    ]),
  );
}

// The last collection time that has already passed, in the tenant's zone.
export function lastCollectionTime(
  now: Temporal.ZonedDateTime,
  hours: readonly number[],
): Temporal.Instant {
  const reached = [0, 1]
    .flatMap((daysBack) =>
      hours.map((hour) =>
        now
          .subtract({ days: daysBack })
          .with({ hour, minute: 0, second: 0, millisecond: 0, microsecond: 0, nanosecond: 0 }),
      ),
    )
    .filter((moment) => Temporal.ZonedDateTime.compare(moment, now) <= 0)
    .sort((a, b) => Temporal.ZonedDateTime.compare(b, a));
  const [latest] = reached;
  if (latest === undefined) {
    throw new InternalError({ message: "collected mail: no collection hour configured" });
  }
  return latest.toInstant();
}

// The next collection time after `now`, in the same zone; the settings screens show it.
export function nextCollectionTime(
  now: Temporal.ZonedDateTime,
  hours: readonly number[],
): Temporal.Instant {
  const [earliest] = [0, 1]
    .flatMap((daysAhead) =>
      hours.map((hour) =>
        now
          .add({ days: daysAhead })
          .with({ hour, minute: 0, second: 0, millisecond: 0, microsecond: 0, nanosecond: 0 }),
      ),
    )
    .filter((moment) => Temporal.ZonedDateTime.compare(moment, now) > 0)
    .sort((a, b) => Temporal.ZonedDateTime.compare(a, b));
  if (earliest === undefined) {
    throw new InternalError({ message: "collected mail: no collection hour configured" });
  }
  return earliest.toInstant();
}

const PRIORITY_RANK: Readonly<Record<Priority, number>> = { critical: 0, normal: 1, low: 2 };

// The same checks as before a single send; the reason is what the log then shows.
async function skipReasonNow(
  row: CollectedItemRow,
  db: DbConnection,
  registry: Registry,
  tenantId: TenantId,
): Promise<SkipReason | typeof STILL_HELD | undefined> {
  const entry = catalogEntryOf(registry, row.notificationType);
  const queuedAtMs = row.queuedAt.epochMilliseconds;
  // A type that left the catalog cannot be judged any more; it counts as expired, not as sendable.
  if (entry === undefined || isExpired(entry, queuedAtMs, Date.now())) return "expired";
  if (row.subjectKey !== null && (await wasWithdrawn(db, tenantId, row.subjectKey, queuedAtMs))) {
    return "withdrawn";
  }
  if (
    entry.substitute === true &&
    (await wasSubstitutionEnded(db, tenantId, row.deliveryAttemptId, queuedAtMs))
  ) {
    return "withdrawn";
  }
  // The same operator hold that stops a single mail of this type stops its collected copy.
  const heldMessage = {
    tenantId,
    channel: EMAIL_CHANNEL_NAME,
    notificationType: row.notificationType,
  };
  if (await wasDiscardedByRelease(db, registry, heldMessage, queuedAtMs)) return "held";
  if (await isHeldNow(db, registry, heldMessage)) return STILL_HELD;
  const blocked = await recipientBlockReason(db, registry, tenantId, row.recipientId, entry);
  if (blocked === "recipient_deleted" || blocked === "not_a_member") return blocked;
  const mode = await deliveryModeNow(
    {
      notificationType: row.notificationType,
      channelName: EMAIL_CHANNEL_NAME,
      priority: row.priority,
    },
    db,
    registry,
    tenantId,
    row.recipientId,
    entry,
  );
  if (mode === "never") return "preference_disabled";
  const notifyCallId = row.notifyCallId ?? undefined;
  if (await wasReadInApp(db, registry, { notifyCallId }, tenantId, row.recipientId)) {
    return "already_read";
  }
  return undefined;
}

function logIdentity(row: CollectedItemRow, tenantId: TenantId) {
  return {
    tenantId,
    notificationType: row.notificationType,
    channelName: EMAIL_CHANNEL_NAME,
    recipientId: row.recipientId,
    priority: row.priority,
  };
}

function itemIdsHash(rows: readonly CollectedItemRow[]): string {
  const ids = rows.map((row) => row.deliveryAttemptId).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return createHash("sha256").update(ids.join(",")).digest("hex").slice(0, 16);
}

// A repeat of the same collection finds the mail it already queued instead of sending a second one.
// A refused attempt (skipped, failed) does not count: the items still wait for a mail.
async function existingMailAttempt(
  db: DbConnection,
  tenantId: TenantId,
  idempotencyKey: string,
): Promise<string | undefined> {
  const row = await fetchOne<{ id: string }>(db, deliveryAttemptsTable, {
    tenantId,
    idempotencyKey,
    notificationType: COLLECTED_MAIL_NOTIFICATION,
    status: { in: ["queued", "sent"] },
  });
  return row?.id;
}

// An app maps a notification's in-app target to a page of its own; only an absolute https address is used.
export type CollectedMailLinkFor = (
  target: InAppNotificationTarget,
  args: { readonly tenantId: TenantId },
) => string | undefined;

const targetSchema = z.object({
  screenId: z.string().min(1),
  entityId: z.string().min(1).optional(),
  filter: z
    .object({
      field: z.string().min(1),
      value: z.string().min(1),
      label: z.string().min(1).optional(),
    })
    .optional(),
});

// Parsed, not just compared: the mail's link variable rejects an address that is no URL, and that
// would stop every other line of the mail too.
const isAbsoluteHttps = (value: unknown): value is string =>
  typeof value === "string" && URL.canParse(value) && new URL(value).protocol === "https:";

// The address the notification brings wins; otherwise its target, if the app can place it.
function linkOf(
  content: DeliveryJobContent,
  tenantId: TenantId,
  linkFor: CollectedMailLinkFor | undefined,
  ctx: JobContext,
): string | undefined {
  // The caller's own data first; content queued before it was kept only has the message data.
  const data = content.message.data;
  const url = content.origin?.url ?? data?.["url"];
  if (isAbsoluteHttps(url)) return url;
  const target = targetSchema.safeParse(content.origin?.target ?? data?.["target"]);
  if (linkFor === undefined || !target.success) return undefined;
  try {
    const link = linkFor(target.data, { tenantId });
    return isAbsoluteHttps(link) ? link : undefined;
  } catch (error) {
    // A broken link mapping costs the line its link, never the mail.
    ctx.obs.log.warn("collected mail link mapping failed", { error: errorKindOf(error) });
    return undefined;
  }
}

type Collection = {
  readonly ctx: JobContext;
  readonly linkFor: CollectedMailLinkFor | undefined;
  readonly db: DbConnection;
  readonly registry: Registry;
  readonly tenantId: TenantId;
  readonly boundary: Temporal.Instant;
  // Undefined for the system tenant, which has no row; the mail then names the platform.
  readonly tenantName: string | undefined;
};

async function removeItem(db: DbConnection, row: CollectedItemRow): Promise<void> {
  await deleteMany(db, deliveryCollectedItemsTable, { id: row.id });
}

type MailBasics = {
  readonly currentAddress: string | undefined;
  readonly context: NotificationTemplateContext;
  readonly locale: string;
  readonly labelOf: (type: string) => string;
};

const CONTENT_BROKEN = "content_broken";
const CONTENT_UNAVAILABLE = "content_unavailable";

// What the cipher says when the stored text is no envelope at all (no key lookup ran).
const ENVELOPE_MALFORMED_KEY = "secrets.errors.envelope_malformed";

// Only content that can never be read again is broken. Everything else (key service unreachable,
// key version not loaded in this worker) may work on the next run, so the item stays; its
// expiry check ends it at the latest.
function isPermanentlyUnreadable(error: unknown): boolean {
  return (
    error instanceof SealedPayloadInvalidError ||
    (error instanceof InternalError && error.i18nKey === ENVELOPE_MALFORMED_KEY)
  );
}

async function openItem(
  collection: Collection,
  row: CollectedItemRow,
): Promise<DeliveryJobContent | typeof CONTENT_BROKEN | typeof CONTENT_UNAVAILABLE> {
  const { ctx, tenantId } = collection;
  try {
    return await openJobContent(
      { sealedContent: row.content },
      tenantId,
      ctx.services.configEncryption,
    );
  } catch (error) {
    ctx.obs.log.warn("collected item could not be opened", { error: errorKindOf(error) });
    return isPermanentlyUnreadable(error) ? CONTENT_BROKEN : CONTENT_UNAVAILABLE;
  }
}

// The substitute prefix lives in the data only; a template without a title would drop it.
function mailTemplateFallbackTitle(
  row: CollectedItemRow,
  message: DeliveryJobContent["message"],
  basics: MailBasics,
): string {
  const label = basics.labelOf(row.notificationType);
  const prefix = message.data?.[SUBSTITUTE_SUBJECT_PREFIX_DATA_KEY];
  return typeof prefix === "string" && prefix !== "" ? `${prefix}: ${label}` : label;
}

// A type with its own mail template gets only the words of that template. Others show the title of
// the app list, else the mail's own. Without any title: the translated name of the kind.
function lineOf(
  row: CollectedItemRow,
  content: DeliveryJobContent,
  basics: MailBasics,
): { readonly title: string; readonly text: string | undefined } {
  const { message, origin } = content;
  if (origin?.mailTemplate === true) {
    return {
      title: origin.title ?? mailTemplateFallbackTitle(row, message, basics),
      text: origin.text,
    };
  }
  if (origin?.title !== undefined) {
    return { title: origin.title, text: origin.text ?? message.body };
  }
  if (message.title !== "" && message.title !== row.notificationType) {
    return { title: message.title, text: message.body };
  }
  return { title: basics.labelOf(row.notificationType), text: origin?.text ?? message.body };
}

// Turns one waiting row into a line, or ends/keeps it: null means "not in this mail".
async function openForMail(
  collection: Collection,
  basics: MailBasics,
  row: CollectedItemRow,
  recheck: boolean,
): Promise<OpenItem | undefined> {
  const { ctx, db, registry, tenantId } = collection;
  const reason = recheck ? await skipReasonNow(row, db, registry, tenantId) : undefined;
  if (reason === STILL_HELD) return undefined;
  if (reason !== undefined) {
    await appendAttemptEvent(
      db,
      registry,
      row.deliveryAttemptId,
      entryFor(logIdentity(row, tenantId), "skipped", reason, null),
    );
    await removeItem(db, row);
    return undefined;
  }
  const content = await openItem(collection, row);
  if (content === CONTENT_UNAVAILABLE) return undefined;
  if (content === CONTENT_BROKEN) {
    await appendAttemptEvent(
      db,
      registry,
      row.deliveryAttemptId,
      entryFor(logIdentity(row, tenantId), "failed", "send_failed", null),
    );
    await removeItem(db, row);
    return undefined;
  }
  const { address } = content;
  if (recheck && (await wasUnsubscribedSince(collection, row, [address, basics.currentAddress]))) {
    await appendAttemptEvent(
      db,
      registry,
      row.deliveryAttemptId,
      entryFor(logIdentity(row, tenantId), "skipped", "unsubscribed", null),
    );
    await removeItem(db, row);
    return undefined;
  }
  const entry = catalogEntryOf(registry, row.notificationType);
  const line = lineOf(row, content, basics);
  return {
    row,
    address,
    title: line.title,
    text: line.text,
    link: linkOf(content, tenantId, collection.linkFor, ctx),
    categoryLabel: basics.context.t(`delivery.category.${entry?.category ?? ""}.label`),
  };
}

// The person may have used the unsubscribe link of an earlier mail after this item was queued.
async function wasUnsubscribedSince(
  collection: Collection,
  row: CollectedItemRow,
  addresses: readonly (string | undefined)[],
): Promise<boolean> {
  const { db, registry, tenantId } = collection;
  const known = addresses.filter((address): address is string => address !== undefined);
  const suppressed = await loadSuppressedAddresses(
    registry,
    db,
    tenantId,
    row.notificationType,
    row.priority,
    known,
  );
  return known.some((address) => isAddressSuppressed(suppressed, address, EMAIL_CHANNEL_NAME));
}

async function collectForRecipient(
  collection: Collection,
  recipientId: string,
  rows: readonly CollectedItemRow[],
): Promise<void> {
  const { ctx, db, registry } = collection;
  // A missing cipher is a broken deployment, not a broken item: stop for the person, keep everything.
  if (ctx.services.configEncryption === undefined) {
    throw new InternalError({
      message: "collected mail: process has no master key (configEncryption)",
    });
  }
  const tenantConfig = ctx.config;
  const context = await createTemplateContextResolver(registry, ctx.defaultLocale).forRecipient({
    db,
    userId: recipientId,
    requestedLocale: undefined,
    tenantLocale: async () => tenantConfig?.(TENANT_LOCALE_CONFIG_KEY),
  });
  const language = resolveMailLocale(context.locale);
  const basics: MailBasics = {
    // Once per person and run: the address may have changed since the items were queued.
    // Without the user feature there is no user table to ask; the sealed address is checked anyway.
    currentAddress: hasUserFeature(registry)
      ? await readOwnEmail(db, recipientId, "delivery:collected-mail-recheck")
      : undefined,
    context,
    locale: hasMailTranslationKey(language, SUBJECT_ONE_KEY) ? language : "en",
    labelOf: createNotificationLabeller(registry, context.locale),
  };

  // A run that stopped halfway left rows tied to a mail. Only a mail that really exists is finished
  // here; a key without a mail means notify never accepted it, so those rows go through the full
  // check again like fresh ones (hold, withdrawal, read state, membership, opt-out).
  const assigned = Map.groupBy(
    rows.filter((row) => row.mailKey !== null),
    (row) => row.mailKey,
  );
  const reopened: CollectedItemRow[] = [];
  for (const [mailKey, group] of assigned) {
    if (mailKey === null) continue;
    if ((await existingMailAttempt(db, collection.tenantId, mailKey)) === undefined) {
      await clearMailKey(
        db,
        group.map((row) => row.id),
      );
      reopened.push(...group.map((row) => ({ ...row, mailKey: null })));
      continue;
    }
    const items = await openAll(collection, basics, group, false);
    if (items.length > 0) await sendMail(collection, basics, recipientId, items, mailKey);
  }

  // The collected mail never goes out under an operator hold: the items stay and the next run
  // after the release checks them again.
  const heldMail = {
    tenantId: collection.tenantId,
    channel: EMAIL_CHANNEL_NAME,
    notificationType: COLLECTED_MAIL_NOTIFICATION,
  };
  if (await isHeldNow(db, registry, heldMail)) return;

  const kept = await openAll(
    collection,
    basics,
    [...rows.filter((row) => row.mailKey === null), ...reopened],
    true,
  );
  if (kept.length === 0) return;
  const idempotencyKey = `collected-mail:${recipientId}:${collection.boundary.toString()}:${itemIdsHash(kept.map((item) => item.row))}`;
  await updateMany(
    db,
    deliveryCollectedItemsTable,
    { mailKey: idempotencyKey },
    { id: { in: kept.map((item) => item.row.id) } },
  );
  await sendMail(collection, basics, recipientId, kept, idempotencyKey);
}

async function openAll(
  collection: Collection,
  basics: MailBasics,
  rows: readonly CollectedItemRow[],
  recheck: boolean,
): Promise<readonly OpenItem[]> {
  const items: OpenItem[] = [];
  for (const row of rows) {
    const item = await openForMail(collection, basics, row, recheck);
    if (item !== undefined) items.push(item);
  }
  return items;
}

async function clearMailKey(db: DbConnection, ids: readonly string[]): Promise<void> {
  await updateMany(db, deliveryCollectedItemsTable, { mailKey: null }, { id: { in: [...ids] } });
}

async function sendMail(
  collection: Collection,
  basics: MailBasics,
  recipientId: string,
  items: readonly OpenItem[],
  idempotencyKey: string,
): Promise<void> {
  const { ctx, db, registry, tenantId } = collection;
  const { locale } = basics;
  const kept = [...items].sort(
    (a, b) =>
      PRIORITY_RANK[a.row.priority] - PRIORITY_RANK[b.row.priority] ||
      a.categoryLabel.localeCompare(b.categoryLabel) ||
      a.row.queuedAt.epochMilliseconds - b.row.queuedAt.epochMilliseconds,
  );
  const timeFormat = new Intl.DateTimeFormat(locale, {
    timeZone: ctx.tz.tenant,
    dateStyle: "medium",
    timeStyle: "short",
  });
  const lines = kept.map((item, index) => ({
    ...(item.categoryLabel !== kept[index - 1]?.categoryLabel && { heading: item.categoryLabel }),
    title: item.title,
    ...(item.text !== undefined && item.text !== "" && { text: item.text }),
    arrived: mailT(locale, "mail.collected.arrived", {
      time: timeFormat.format(item.row.queuedAt.epochMilliseconds),
    }),
    ...(item.link !== undefined && { link: item.link }),
  }));
  const workspace =
    collection.tenantName ??
    createDeclaredI18n(registry).t("delivery.settings.systemTenant", locale);
  const subjectParams = { workspace, count: String(kept.length) };

  const queued = await queueMail(collection, recipientId, idempotencyKey, locale, {
    subject: mailT(
      locale,
      kept.length === 1 ? SUBJECT_ONE_KEY : "mail.collected.subjectMany",
      subjectParams,
    ),
    intro: mailT(
      locale,
      kept.length === 1 ? "mail.collected.introOne" : "mail.collected.introMany",
      subjectParams,
    ),
    items: lines,
  });
  if (queued.kind === "refused") {
    // A refusal that cannot change ends the waiting with its true reason; a passing one (channel
    // paused, on hold, rate limit) leaves the items for the next collection.
    const { reason } = queued;
    if (reason === undefined || !FINAL_MAIL_REFUSALS.has(reason)) {
      ctx.obs.log.warn("collected mail held back", { reason: reason ?? "not_sent" });
      // Without a mail behind the key the next run must judge the items again, not resend blindly.
      await clearMailKey(
        db,
        kept.map((item) => item.row.id),
      );
      return;
    }
    for (const item of kept) {
      await appendAttemptEvent(
        db,
        registry,
        item.row.deliveryAttemptId,
        entryFor(logIdentity(item.row, tenantId), "skipped", reason, null),
      );
      await removeItem(db, item.row);
    }
    return;
  }
  for (const item of kept) {
    await appendAttemptEvent(db, registry, item.row.deliveryAttemptId, {
      ...entryFor(logIdentity(item.row, tenantId), "skipped", "collected_into", null),
      ...(queued.attemptId !== undefined && { collectedIntoAttemptId: queued.attemptId }),
    });
    await removeItem(db, item.row);
  }
}

type MailOutcome =
  | { readonly kind: "queued"; readonly attemptId: string | undefined }
  | { readonly kind: "refused"; readonly reason: DeliveryErrorCode | undefined };

async function queueMail(
  collection: Collection,
  recipientId: string,
  idempotencyKey: string,
  locale: string,
  data: Readonly<Record<string, unknown>>,
): Promise<MailOutcome> {
  const { ctx, db, tenantId } = collection;
  const known = await existingMailAttempt(db, tenantId, idempotencyKey);
  if (known !== undefined) return { kind: "queued", attemptId: known };
  if (ctx.notify === undefined) {
    throw new InternalError({ message: "collected mail: job context has no notify" });
  }
  const result = await ctx.notify(COLLECTED_MAIL_NOTIFICATION, {
    to: recipientId,
    channels: [EMAIL_CHANNEL_NAME],
    data,
    priority: "normal",
    idempotencyKey,
    locale,
  });
  if (result.kind !== "dispatched") {
    throw new InternalError({ message: "collected mail: notify deferred outside a transaction" });
  }
  const mail = result.deliveries.find(
    (delivery: NotifyDelivery) => delivery.channel === EMAIL_CHANNEL_NAME,
  );
  if (mail?.status === "skipped" || mail?.status === "failed") {
    return { kind: "refused", reason: mail.error ?? undefined };
  }
  if (mail?.deliveryAttemptId !== undefined) {
    return { kind: "queued", attemptId: mail.deliveryAttemptId };
  }
  // Delivered inline there is no attempt to point at, but the mail is out and must not be repeated.
  return mail?.status === "sent"
    ? { kind: "queued", attemptId: undefined }
    : { kind: "refused", reason: undefined };
}

export async function collectedMailJob(
  ctx: JobContext,
  hours: readonly number[],
  linkFor?: CollectedMailLinkFor,
): Promise<void> {
  const tenantId = ctx.systemUser.tenantId;
  // A stopped channel would only refuse every mail after it was built; the items simply wait.
  if (await isDeliveryChannelStopped(ctx.services.extensions, tenantId, EMAIL_CHANNEL_NAME)) return;
  const tenantDb = ctx.systemDb?.assertTenantMatch(tenantId) ?? ctx.db;
  const boundary = lastCollectionTime(ctx.tz.nowIn(ctx.tz.tenant), hours);
  const rows = await selectMany<CollectedItemRow>(
    tenantDb,
    deliveryCollectedItemsTable,
    { tenantId, queuedAt: { lt: boundary } },
    { orderBy: { col: "queuedAt", direction: "asc" } },
  );
  if (rows.length === 0) return;

  // Only now: the raw handle leaves an audit entry, and most runs of most tenants have nothing to collect.
  const { db, registry } = requireTenantScopedDeps(ctx, tenantId);
  const names = await loadTenantNames(tenantDb, [tenantId]);
  const collection: Collection = {
    ctx,
    linkFor,
    db,
    registry,
    tenantId,
    boundary,
    tenantName: names.get(tenantId),
  };
  const byRecipient = Map.groupBy(rows, (row) => row.recipientId);
  for (const [recipientId, recipientRows] of byRecipient) {
    try {
      await collectForRecipient(collection, recipientId, recipientRows);
    } catch (error) {
      // One person's failure must not hold back everyone else; the items stay and the next run retries.
      ctx.obs.log.error("collected mail failed for one recipient", {
        recipientId,
        error: errorKindOf(error),
      });
    }
  }
}

export function resolveCollectedMailHours(hours: readonly number[] | undefined): readonly number[] {
  if (hours === undefined) return DEFAULT_COLLECTED_MAIL_HOURS;
  if (
    hours.length === 0 ||
    !hours.every((hour) => Number.isInteger(hour) && hour >= 0 && hour <= 23)
  ) {
    throw new Error("delivery: collectedMailHours must list whole hours from 0 to 23");
  }
  return [...new Set(hours)].sort((a, b) => a - b);
}

export function registerCollectedMail(
  r: FeatureRegistrar,
  hours: readonly number[],
  linkFor: CollectedMailLinkFor | undefined,
): void {
  // Sealed notifications waiting for the next collected mail; written and deleted by delivery jobs only.
  r.extendsRegistrar(DELIVERY_COLLECTED_HOURS_EXTENSION, {});
  // One spread: the feature scanner reads a lone spread as an opaque options object, not the `hours` variable.
  const hoursOptions = { hours };
  r.applyExtension({
    name: DELIVERY_COLLECTED_HOURS_EXTENSION,
    entity: "hours",
    ...hoursOptions,
  });
  r.storeTable(deliveryCollectedItemsTableMeta, {
    reason: "read_side.delivery_collected_items_entityless_queue",
  });
  // Per tenant every quarter hour so zones with a half or quarter hour offset hit their collection
  // time; the job itself decides whether one has passed and returns at once without due rows.
  // Literal names: the feature scanner cannot read a constant here. They mirror
  // DeliveryJobNames.collectedMail and COLLECTED_MAIL_NOTIFICATION_NAME.
  r.job({
    name: "collected-mail",
    trigger: { cron: "*/15 * * * *" },
    perTenant: true,
    // The platform tenant has people too (system admins), who may choose "collected" there.
    includeSystemTenant: true,
    // A run that outlasts the quarter hour must not overlap the next one for the same tenant.
    maxPerTenant: { limit: 1, onLimit: "defer" },
    handler: (_payload, ctx) => collectedMailJob(ctx, hours, linkFor),
  });
  r.notification({
    name: "collected-mail",
    variables: COLLECTED_MAIL_VARIABLES,
    localizedTemplate: collectedMailTemplate,
    optionalTemplate: true,
  });
}
