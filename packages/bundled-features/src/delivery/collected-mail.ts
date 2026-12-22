import { createHash } from "node:crypto";
import {
  type DbConnection,
  deleteMany,
  selectMany,
  updateMany,
} from "@cosmicdrift/kumiko-framework/db";
import {
  type DeliveryErrorCode,
  type FeatureRegistrar,
  type JobContext,
  type NotificationCatalogEntry,
  type NotificationLocalizedTemplate,
  type NotificationTemplateContext,
  type NotifyDelivery,
  type NotifyPriority,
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
import type { DeliveryMode } from "@cosmicdrift/kumiko-types/notification-settings";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { errorKindOf, mailParagraph } from "../shared/index.ts";
import { appendAttemptEvent } from "./attempt-log.ts";
import { DELIVERY_COLLECTED_HOURS_EXTENSION } from "./collected-mail-hours.ts";
import {
  COLLECTED_MAIL_NOTIFICATION,
  DEFAULT_COLLECTED_MAIL_HOURS,
  deliveryPriorityRank,
  EMAIL_CHANNEL_NAME,
} from "./constants.ts";
import { selectPoliciesOfMember } from "./db/queries/policies.ts";
import { isHeldNow } from "./delivery-hold.ts";
import { type DeliveryJobContent, openJobContent } from "./job-content-seal.ts";
import {
  deliveryModeFrom,
  entryFor,
  judgeBeforeSend,
  recipientBlockReason,
  requireTenantScopedDeps,
  type SendSkipReason,
  settleCollectedItems,
  wasReadInApp,
} from "./jobs.ts";
import { isDeliveryChannelStopped } from "./kill-switch.ts";
import { SUBSTITUTE_SUBJECT_PREFIX_DATA_KEY } from "./mail-footer-note.ts";
import { hasUserFeature } from "./member-settings-data.ts";
import { catalogEntryOf, overridesOptOut, preferenceTypeNamesFor } from "./notification-catalog.ts";
import { createNotificationLabeller } from "./notification-label.ts";
import { linkSourceOf, type NotificationLinkFor, notificationLinkOf } from "./notification-link.ts";
import { loadPreferencesByUser } from "./notification-preference-gate.ts";
import { notificationTypeNames } from "./notification-type-aliases.ts";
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
import { isProviderFeedbackFailure } from "./web/feedback-failure.ts";

const SUBJECT_ONE_KEY = "mail.collected.subjectOne";

// The mail lists this many entries; the rest is only counted.
const MAIL_ENTRY_LIMIT = 50;

// Longer than every retry of the send job: a mail still queued then never got its job.
const ABANDONED_MAIL_MS = 24 * 60 * 60 * 1000;

type CollectedItemRow = {
  readonly id: string;
  readonly recipientId: string;
  readonly deliveryAttemptId: string;
  readonly notificationType: string;
  readonly priority: NotifyPriority;
  readonly notifyCallId: string | null;
  readonly subjectKey: string | null;
  readonly queuedAt: Temporal.Instant;
  readonly createdAt: Temporal.Instant;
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

// Not an end: the item stays and is looked at again at the next collection.
const STILL_HELD = "still_held";

type OpenItem = {
  readonly row: CollectedItemRow;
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
  more: templateVariable.text(),
  moreUrl: templateVariable.link(),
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
  const openInApp = escapeHtml(mailT(locale, "mail.footerNote.openInApp"));
  const moreHtml = [
    mailParagraph("{more}", { showIf: "more" }),
    `<p data-if="moreUrl"><a href="{{moreUrl}}">${openInApp}</a></p>`,
  ].join("");
  return `${introHtml}<table><tbody><tr data-each="items"><td>${rowHtml}</td></tr></tbody></table>${moreHtml}`;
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

type PersonLookups = {
  readonly blockReason: (
    entry: NotificationCatalogEntry | undefined,
  ) => Promise<SendSkipReason | undefined>;
  readonly modeOf: (
    row: CollectedItemRow,
    entry: NotificationCatalogEntry,
  ) => Promise<DeliveryMode>;
};

// Loaded once per person and run: every line of the mail asks the same questions.
function personLookups(
  db: DbConnection,
  registry: Registry,
  tenantId: TenantId,
  recipientId: string,
  rows: readonly CollectedItemRow[],
): PersonLookups {
  const namesOf = (notificationType: string) =>
    preferenceTypeNamesFor(
      notificationTypeNames(registry, notificationType),
      catalogEntryOf(registry, notificationType),
    );
  const blockReasons = new Map<boolean, Promise<SendSkipReason | undefined>>();
  let preferences: ReturnType<typeof loadPreferencesByUser> | undefined;
  let policies: ReturnType<typeof selectPoliciesOfMember> | undefined;
  return {
    blockReason(entry) {
      const ignoresOptOut = entry !== undefined && overridesOptOut(entry);
      const known = blockReasons.get(ignoresOptOut);
      if (known !== undefined) return known;
      const reason = recipientBlockReason(db, registry, tenantId, recipientId, entry);
      blockReasons.set(ignoresOptOut, reason);
      return reason;
    },
    async modeOf(row, entry) {
      preferences ??= loadPreferencesByUser(
        db,
        tenantId,
        [recipientId],
        [...new Set(rows.flatMap((each) => namesOf(each.notificationType)))],
      );
      policies ??= selectPoliciesOfMember(db, tenantId, recipientId);
      const names = new Set<string>(namesOf(row.notificationType));
      const own = (await preferences).get(recipientId) ?? [];
      return deliveryModeFrom(
        {
          notificationType: row.notificationType,
          channelName: EMAIL_CHANNEL_NAME,
          priority: row.priority,
        },
        registry,
        entry,
        {
          rows: own.filter((preference) => names.has(preference.notificationType)),
          policies: await policies,
        },
      );
    },
  };
}

// The same checks as before a single send; the reason is what the log then shows.
async function skipReasonNow(
  row: CollectedItemRow,
  db: DbConnection,
  registry: Registry,
  tenantId: TenantId,
  lookups: PersonLookups,
): Promise<SendSkipReason | typeof STILL_HELD | undefined> {
  // A type that left the catalog cannot be judged any more; it counts as expired, not as sendable.
  if (catalogEntryOf(registry, row.notificationType) === undefined) return "expired";
  const verdict = await judgeBeforeSend({
    subject: {
      notificationType: row.notificationType,
      channelName: EMAIL_CHANNEL_NAME,
      recipientId: row.recipientId,
      deliveryAttemptId: row.deliveryAttemptId,
      queuedAt: row.queuedAt.epochMilliseconds,
      subjectKey: row.subjectKey ?? undefined,
    },
    db,
    registry,
    tenantId,
    userId: row.recipientId,
    canWait: true,
    blockReason: (entry) => lookups.blockReason(entry),
    preference: async (entry, userId) => {
      const mode = await lookups.modeOf(row, entry);
      if (mode === "never") return "preference_disabled";
      const notifyCallId = row.notifyCallId ?? undefined;
      const read = await wasReadInApp(db, registry, { notifyCallId }, tenantId, userId);
      return read ? "already_read" : undefined;
    },
  });
  // Only an operator hold asks to wait here.
  return typeof verdict === "object" ? STILL_HELD : verdict;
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

type MailAttempt = {
  readonly id: string;
  readonly status: string;
  readonly error: string | null;
  readonly createdAt: Temporal.Instant;
};

// Every collected mail ever logged under this key, refused and failed ones included.
function mailAttempts(
  db: DbConnection,
  tenantId: TenantId,
  idempotencyKey: string,
): Promise<readonly MailAttempt[]> {
  return selectMany<MailAttempt>(db, deliveryAttemptsTable, {
    tenantId,
    idempotencyKey,
    notificationType: COLLECTED_MAIL_NOTIFICATION,
    channel: EMAIL_CHANNEL_NAME,
  });
}

function linkOf(
  content: DeliveryJobContent,
  tenantId: TenantId,
  linkFor: NotificationLinkFor | undefined,
  ctx: JobContext,
): string | undefined {
  return notificationLinkOf(linkSourceOf(content), tenantId, linkFor, (error) => {
    // A broken link mapping costs the line its link, never the mail.
    ctx.obs.log.warn("collected mail link mapping failed", { error: errorKindOf(error) });
  });
}

type Collection = {
  readonly ctx: JobContext;
  readonly linkFor: NotificationLinkFor | undefined;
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
  readonly lookups: PersonLookups;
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

// Turns one waiting row into a line, or ends/keeps it: undefined means "not in this mail".
async function openForMail(
  collection: Collection,
  basics: MailBasics,
  row: CollectedItemRow,
): Promise<OpenItem | undefined> {
  const { ctx, db, registry, tenantId } = collection;
  const end = async (status: "skipped" | "failed", error: DeliveryErrorCode) => {
    await appendAttemptEvent(
      db,
      registry,
      row.deliveryAttemptId,
      entryFor(logIdentity(row, tenantId), status, error, null),
    );
    await removeItem(db, row);
    return undefined;
  };
  const reason = await skipReasonNow(row, db, registry, tenantId, basics.lookups);
  if (reason === STILL_HELD) return undefined;
  if (reason !== undefined) return end("skipped", reason);
  const content = await openItem(collection, row);
  if (content === CONTENT_UNAVAILABLE) return undefined;
  if (content === CONTENT_BROKEN) return end("failed", "send_failed");
  if (await wasUnsubscribedSince(collection, row, [content.address, basics.currentAddress])) {
    return end("skipped", "unsubscribed");
  }
  const entry = catalogEntryOf(registry, row.notificationType);
  const line = lineOf(row, content, basics);
  return {
    row,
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
    lookups: personLookups(db, registry, collection.tenantId, recipientId, rows),
  };

  // Rows tied to a mail stay until that mail is known to be out.
  const assigned = Map.groupBy(
    rows.filter((row) => row.mailKey !== null),
    (row) => row.mailKey,
  );
  const reopened: CollectedItemRow[] = [];
  for (const [mailKey, group] of assigned) {
    if (mailKey === null) continue;
    reopened.push(...(await resumeMail(collection, recipientId, mailKey, group)));
  }

  // The collected mail never goes out under an operator hold: the items stay and the next run
  // after the release checks them again.
  const heldMail = {
    tenantId: collection.tenantId,
    channel: EMAIL_CHANNEL_NAME,
    notificationType: COLLECTED_MAIL_NOTIFICATION,
  };
  if (await isHeldNow(db, registry, heldMail)) return;

  const kept: OpenItem[] = [];
  for (const row of [...rows.filter((candidate) => candidate.mailKey === null), ...reopened]) {
    const item = await openForMail(collection, basics, row);
    if (item !== undefined) kept.push(item);
  }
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

async function clearMailKey(db: DbConnection, ids: readonly string[]): Promise<void> {
  await updateMany(db, deliveryCollectedItemsTable, { mailKey: null }, { id: { in: [...ids] } });
}

// What became of the mail these rows wait for. Returns the rows that need a new mail.
async function resumeMail(
  collection: Collection,
  recipientId: string,
  mailKey: string,
  rows: readonly CollectedItemRow[],
): Promise<readonly CollectedItemRow[]> {
  const { db, registry, tenantId } = collection;
  const attempts = await mailAttempts(db, tenantId, mailKey);
  // A hold meeting the queued mail is its intended end: the notices do not come back.
  // A bounce turns a sent mail into "failed": it went out all the same.
  const done =
    attempts.find((attempt) => attempt.status === "sent") ??
    attempts.find(
      (attempt) => attempt.status === "failed" && isProviderFeedbackFailure(attempt.error),
    ) ??
    attempts.find((attempt) => attempt.status === "skipped" && attempt.error === "held");
  if (done !== undefined) {
    await settleCollectedItems(db, registry, tenantId, mailKey, done.id);
    return [];
  }
  const queued = attempts.find((attempt) => attempt.status === "queued");
  if (queued !== undefined) {
    if (Date.now() - queued.createdAt.epochMilliseconds < ABANDONED_MAIL_MS) return [];
    const identity = {
      tenantId,
      notificationType: COLLECTED_MAIL_NOTIFICATION,
      channelName: EMAIL_CHANNEL_NAME,
      recipientId,
      priority: "normal" as const,
    };
    await appendAttemptEvent(
      db,
      registry,
      queued.id,
      entryFor(identity, "failed", "channel_error", null),
    );
  } else if (attempts.length > 0 && mailKey.includes(`:${collection.boundary.toString()}:`)) {
    // A refused or failed mail is replaced at the next collection time, not every quarter hour.
    return [];
  }
  await clearMailKey(
    db,
    rows.map((row) => row.id),
  );
  return rows.map((row) => ({ ...row, mailKey: null }));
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
      deliveryPriorityRank[a.row.priority] - deliveryPriorityRank[b.row.priority] ||
      a.categoryLabel.localeCompare(b.categoryLabel) ||
      a.row.queuedAt.epochMilliseconds - b.row.queuedAt.epochMilliseconds ||
      // One fan-out stamps many notices alike; without this the listed ones change per run.
      Temporal.Instant.compare(a.row.createdAt, b.row.createdAt) ||
      a.row.id.localeCompare(b.row.id),
  );
  const timeFormat = new Intl.DateTimeFormat(locale, {
    timeZone: ctx.tz.tenant,
    dateStyle: "medium",
    timeStyle: "short",
  });
  const listed = kept.slice(0, MAIL_ENTRY_LIMIT);
  const lines = listed.map((item, index) => ({
    ...(item.categoryLabel !== listed[index - 1]?.categoryLabel && { heading: item.categoryLabel }),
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
  const more = kept.length - listed.length;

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
    ...(more > 0 && {
      more: mailT(locale, more === 1 ? "mail.collected.moreOne" : "mail.collected.moreMany", {
        count: String(more),
      }),
    }),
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
  // A queued mail can still fail: its send job closes the items once it is out.
  if (queued.kind === "sent") {
    await settleCollectedItems(db, registry, tenantId, idempotencyKey, queued.attemptId);
  }
}

type MailOutcome =
  | { readonly kind: "sent"; readonly attemptId: string | undefined }
  | { readonly kind: "queued" }
  | { readonly kind: "refused"; readonly reason: DeliveryErrorCode | undefined };

async function queueMail(
  collection: Collection,
  recipientId: string,
  idempotencyKey: string,
  locale: string,
  data: Readonly<Record<string, unknown>>,
): Promise<MailOutcome> {
  const { ctx, db, tenantId } = collection;
  // A repeat of the same collection finds the mail it already queued instead of sending a second one.
  const attempts = await mailAttempts(db, tenantId, idempotencyKey);
  const sent = attempts.find((attempt) => attempt.status === "sent");
  if (sent !== undefined) return { kind: "sent", attemptId: sent.id };
  if (attempts.some((attempt) => attempt.status === "queued")) return { kind: "queued" };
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
  if (mail?.status === "sent") return { kind: "sent", attemptId: mail.deliveryAttemptId };
  return mail?.deliveryAttemptId !== undefined
    ? { kind: "queued" }
    : { kind: "refused", reason: undefined };
}

export async function collectedMailJob(
  ctx: JobContext,
  hours: readonly number[],
  linkFor?: NotificationLinkFor,
): Promise<void> {
  const tenantId = ctx.systemUser.tenantId;
  // A stopped channel would only refuse every mail after it was built; the items simply wait.
  if (await isDeliveryChannelStopped(ctx.services.extensions, tenantId, EMAIL_CHANNEL_NAME)) return;
  const tenantDb = ctx.systemDb?.assertTenantMatch(tenantId) ?? ctx.db;
  const boundary = lastCollectionTime(ctx.tz.nowIn(ctx.tz.tenant), hours);
  const due = { tenantId, queuedAt: { lt: boundary } };
  // Ids first, then one person at a time: a long hold can leave far more waiting than fits at once.
  const recipients = await selectMany<Pick<CollectedItemRow, "recipientId">>(
    tenantDb,
    deliveryCollectedItemsTable,
    due,
    { fields: ["recipientId"], distinctOn: ["recipientId"] },
  );
  if (recipients.length === 0) return;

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
  for (const { recipientId } of recipients) {
    try {
      const rows = await selectMany<CollectedItemRow>(
        tenantDb,
        deliveryCollectedItemsTable,
        { ...due, recipientId },
        { orderBy: { col: "queuedAt", direction: "asc" } },
      );
      await collectForRecipient(collection, recipientId, rows);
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
  linkFor: NotificationLinkFor | undefined,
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
    // Behind every delivery.send (deliveryPriorityRank.low is 3), so a fan-out over all tenants never
    // delays a single mail. A literal for the feature scanner; a test holds it above that rank.
    priority: 4,
    handler: (_payload, ctx) => collectedMailJob(ctx, hours, linkFor),
  });
  r.notification({
    name: "collected-mail",
    variables: COLLECTED_MAIL_VARIABLES,
    localizedTemplate: collectedMailTemplate,
    optionalTemplate: true,
  });
}
