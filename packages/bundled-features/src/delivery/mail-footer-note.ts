import {
  type DbConnection,
  selectMany,
  type UncheckedSystemDb,
} from "@cosmicdrift/kumiko-framework/db";
import type {
  NotificationCatalogEntry,
  Registry,
  TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { createDeclaredI18n, mailT, resolveMailLocale } from "@cosmicdrift/kumiko-framework/i18n";
import { WHEN_UNREAD_WAIT_MINUTES } from "@cosmicdrift/kumiko-types/notification-settings";
import type { MAIL_FOOTER_NOTE_VARIABLE, MailFooterNote } from "../renderer-foundation/index.ts";
import { decryptTenantNames, tenantTable } from "../tenant/index.ts";
import { selectNotificationPolicies } from "./db/queries/policies.ts";
import { readOwnMemberships, resolvePersonNames, setterOf } from "./member-settings-data.ts";
import {
  catalogDeliveryMode,
  categoryPreferenceType,
  overridesOptOut,
  preferenceTypeNamesFor,
  teamDefaultFor,
} from "./notification-catalog.ts";
import { loadPreferencesByUser } from "./notification-preference-gate.ts";
import { notificationTypeNames } from "./notification-type-aliases.ts";
import type { ChannelMessage } from "./types.ts";
import type { UNSUBSCRIBE_PAGE_EN } from "./unsubscribe-page-strings.ts";
import "./unsubscribe-page-strings.ts";

// Data key the app's settings address travels under; set at queueing from the link config.
export const MAIL_SETTINGS_URL_DATA_KEY = "mailSettingsUrl";

type NoteReason = Extract<keyof typeof UNSUBSCRIBE_PAGE_EN, `mail.footerNote.reason${string}`>;

// Typed against the foundation constant so the two sides cannot drift; a value import would close
// an import cycle between the delivery and the mail renderer features.
const FOOTER_NOTE_KEY: typeof MAIL_FOOTER_NOTE_VARIABLE = "mailFooterNote";

// The mail renderer trusts these keys: left in a caller's data, they would put a foreign link into
// the footer of a system mail.
export function withoutFooterKeys(
  data: Readonly<Record<string, unknown>> | undefined,
): Readonly<Record<string, unknown>> | undefined {
  if (data === undefined) return undefined;
  const { [MAIL_SETTINGS_URL_DATA_KEY]: _settingsUrl, [FOOTER_NOTE_KEY]: _note, ...rest } = data;
  return rest;
}

type Params = Record<string, string>;

// A platform recipient (SystemAdmin) reaches the system tenant without a membership row there.
async function readTenantNameById(
  systemDb: UncheckedSystemDb,
  tenantId: TenantId,
): Promise<string> {
  const db = systemDb.acknowledgeCrossTenant(
    "reads the name of the tenant a notification is sent in, for a recipient without a membership there",
  );
  const [row] = await selectMany<{ readonly name?: unknown }>(db, tenantTable, { id: tenantId });
  const [named] = await decryptTenantNames(row ? [row] : [], tenantId);
  return typeof named?.name === "string" ? named.name : "";
}

async function lockedReason(args: {
  readonly systemDb: UncheckedSystemDb;
  readonly tenantId: TenantId;
  readonly userId: string;
  readonly entry: NotificationCatalogEntry;
  readonly channelName: string;
  readonly lang: string;
  readonly whenUnread: boolean;
  readonly policies: Awaited<ReturnType<typeof selectNotificationPolicies>>;
  readonly params: Params;
}): Promise<string> {
  const { systemDb, tenantId, userId, entry, channelName, lang, params, whenUnread } = args;
  const policy = args.policies.find(
    (row) => row.category === entry.category && row.channel === channelName,
  );
  const setterId = policy?.setByUserId ?? null;
  const person = setterOf(
    await resolvePersonNames(systemDb.scopedTo(tenantId), [setterId]),
    setterId,
  );
  const workspace =
    (await readOwnMemberships(systemDb, userId)).find((m) => m.tenantId === tenantId)?.tenantName ??
    (await readTenantNameById(systemDb, tenantId));
  if (person.kind === "person") {
    return mailT(
      lang,
      whenUnread ? "mail.footerNote.reasonLockedWhenUnread" : "mail.footerNote.reasonLocked",
      { ...params, workspace, person: person.displayName },
    );
  }
  return mailT(
    lang,
    whenUnread
      ? "mail.footerNote.reasonLockedRemovedWhenUnread"
      : "mail.footerNote.reasonLockedRemoved",
    { ...params, workspace },
  );
}

function choiceReasonKey(args: {
  readonly rows: readonly { readonly channel: string; readonly notificationType: string }[];
  readonly names: readonly string[];
  readonly mode: string;
  readonly entry: NotificationCatalogEntry;
  readonly channelName: string;
}): NoteReason {
  if (args.mode === "when-unread") return "mail.footerNote.reasonWhenUnread";
  const ownChoice = args.rows.some(
    (row) =>
      row.channel === args.channelName &&
      (args.names.includes(row.notificationType) ||
        row.notificationType === categoryPreferenceType(args.entry.category)),
  );
  return ownChoice ? "mail.footerNote.reasonImmediate" : "mail.footerNote.reasonDefault";
}

// The same reading of the stored choices as the send gate, so the sentence never contradicts what
// the gate just decided.
export async function mailFooterNoteFor(args: {
  readonly db: DbConnection;
  readonly systemDb: UncheckedSystemDb;
  readonly registry: Registry;
  readonly tenantId: TenantId;
  readonly userId: string;
  readonly entry: NotificationCatalogEntry;
  readonly notificationType: string;
  readonly channelName: string;
  readonly locale: string;
  readonly settingsUrl: string | undefined;
  readonly hasUnsubscribeLink: boolean;
}): Promise<MailFooterNote | undefined> {
  const { db, registry, tenantId, userId, entry, notificationType, channelName } = args;
  if (overridesOptOut(entry)) return undefined;
  const lang = resolveMailLocale(args.locale);
  const names = notificationTypeNames(registry, notificationType);
  const rows =
    (await loadPreferencesByUser(db, tenantId, [userId], preferenceTypeNamesFor(names, entry))).get(
      userId,
    ) ?? [];
  const policies = await selectNotificationPolicies(db, tenantId);
  const mode = catalogDeliveryMode({ entry, rows, policies, names, channelName });
  const topic = createDeclaredI18n(registry).t(`delivery.category.${entry.category}.label`, lang);
  const teamDefault = teamDefaultFor(entry, channelName, policies);
  const locked = teamDefault?.locked === true && teamDefault.mode === mode;
  const params = { topic, minutes: String(WHEN_UNREAD_WAIT_MINUTES) };

  const reason = locked
    ? await lockedReason({ ...args, lang, policies, params, whenUnread: mode === "when-unread" })
    : mailT(lang, choiceReasonKey({ rows, names, mode, entry, channelName }), params);
  const settingsLabel = locked
    ? "mail.footerNote.settingsLinkLocked"
    : "mail.footerNote.settingsLink";
  return {
    reason,
    ...(args.settingsUrl !== undefined && {
      settings: { label: mailT(lang, settingsLabel), url: args.settingsUrl },
    }),
    ...(!locked &&
      args.hasUnsubscribeLink && { topicLink: mailT(lang, "mail.footerNote.topicLink", params) }),
  };
}

export function withMailFooterNote(message: ChannelMessage, note: MailFooterNote): ChannelMessage {
  return { ...message, data: { ...message.data, [FOOTER_NOTE_KEY]: note } };
}
