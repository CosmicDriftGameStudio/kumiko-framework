import type { DbConnection, UncheckedSystemDb } from "@cosmicdrift/kumiko-framework/db";
import type {
  NotificationCatalogEntry,
  Registry,
  TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { createDeclaredI18n, mailT, resolveMailLocale } from "@cosmicdrift/kumiko-framework/i18n";
import {
  isInstantCategory,
  WHEN_UNREAD_WAIT_MINUTES,
} from "@cosmicdrift/kumiko-types/notification-settings";
import { isPlainObject } from "@cosmicdrift/kumiko-types/type-guards";
import type { MAIL_FOOTER_NOTE_VARIABLE, MailFooterNote } from "../renderer-foundation/index.ts";
import { activeMemberTenantIds } from "../tenant/index.ts";
import { collectedMailHoursOf } from "./collected-mail-hours.ts";
import { type NotificationPolicyRow, selectPoliciesOfMember } from "./db/queries/policies.ts";
import { appHasInbox } from "./delivery-channels.ts";
import {
  catalogDeliveryMode,
  categoryPreferenceType,
  isSettingsEntryFor,
  overridesOptOut,
  preferenceTypeNamesFor,
  teamDefaultFor,
} from "./notification-catalog.ts";
import { loadPreferencesByUser } from "./notification-preference-gate.ts";
import { catalogCategories, categoryTeamDefault } from "./notification-settings-view.ts";
import { notificationTypeNames } from "./notification-type-aliases.ts";
import { loadTenantNames } from "./tenant-names.ts";
import type { ChannelMessage } from "./types.ts";
import type { UNSUBSCRIBE_PAGE_EN } from "./unsubscribe-page-strings.ts";
import "./unsubscribe-page-strings.ts";

// Data key the app's settings address travels under; set at queueing from the link config.
export const MAIL_SETTINGS_URL_DATA_KEY = "mailSettingsUrl";

// Substitute copies: the spoken prefix for the subject ("substitute for Anna") and the bare names for
// the footer sentence, both said in the substitute's language when the copy is queued.
export const SUBSTITUTE_SUBJECT_PREFIX_DATA_KEY = "substituteSubjectPrefix";
export const SUBSTITUTE_NAMES_DATA_KEY = "substituteNames";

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
  const {
    [MAIL_SETTINGS_URL_DATA_KEY]: _settingsUrl,
    [FOOTER_NOTE_KEY]: _note,
    [SUBSTITUTE_SUBJECT_PREFIX_DATA_KEY]: _prefix,
    [SUBSTITUTE_NAMES_DATA_KEY]: _names,
    ...rest
  } = data;
  return rest;
}

function choiceReasonKey(args: {
  readonly rows: readonly { readonly channel: string; readonly notificationType: string }[];
  readonly names: readonly string[];
  readonly mode: string;
  readonly entry: NotificationCatalogEntry;
  readonly channelName: string;
  readonly isPlainSwitch: boolean;
}): NoteReason {
  if (args.mode === "when-unread") return "mail.footerNote.reasonWhenUnread";
  // Only a critical mail reaches this branch in collected mode: it is the one that skips the wait.
  if (args.mode === "collected") return "mail.footerNote.reasonUrgentDespiteCollected";
  // The settings page offers a plain switch here, no "right away" to point to.
  if (args.isPlainSwitch) return "mail.footerNote.reasonDefault";
  const ownChoice = args.rows.some(
    (row) =>
      row.channel === args.channelName &&
      (args.names.includes(row.notificationType) ||
        row.notificationType === categoryPreferenceType(args.entry.category)),
  );
  return ownChoice ? "mail.footerNote.reasonImmediate" : "mail.footerNote.reasonDefault";
}

// Names the administration only for a person who belongs to several, where the mail alone does not
// say which one it is for. One read for the memberships; the name is read only when it is needed.
async function workspaceSentenceFor(args: {
  readonly db: DbConnection;
  readonly tenantId: TenantId;
  readonly userId: string;
  readonly lang: ReturnType<typeof resolveMailLocale>;
}): Promise<string | undefined> {
  const memberOf = await activeMemberTenantIds(args.db, args.userId);
  if (memberOf.size < 2) return undefined;
  const workspace = (await loadTenantNames(args.db, [args.tenantId])).get(args.tenantId);
  return workspace === undefined
    ? undefined
    : mailT(args.lang, "mail.footerNote.workspace", { workspace });
}

function withWorkspaceSentence(reason: string, sentence: string | undefined): string {
  return sentence === undefined ? reason : `${reason} ${sentence}`;
}

export function substituteFooterNote(
  lang: ReturnType<typeof resolveMailLocale>,
  names: string,
  settingsUrl: string | undefined,
  workspaceSentence?: string | undefined,
): MailFooterNote {
  const reason =
    names === ""
      ? mailT(lang, "mail.footerNote.reasonSubstituteNoName")
      : mailT(lang, "mail.footerNote.reasonSubstitute", { name: names });
  return {
    reason: withWorkspaceSentence(reason, workspaceSentence),
    ...(settingsUrl !== undefined && {
      settings: { label: mailT(lang, "mail.footerNote.settingsLink"), url: settingsUrl },
    }),
  };
}

// The topic link acts on the whole category, and its page refuses where the team holds it on.
function isTopicHeldOnByTeam(
  registry: Registry,
  category: string,
  channelName: string,
  policies: readonly NotificationPolicyRow[],
): boolean {
  const info = catalogCategories(registry).find((candidate) => candidate.category === category);
  if (info === undefined) return false;
  const teamDefault = categoryTeamDefault(info, channelName, policies);
  return teamDefault?.locked === true && teamDefault.mode !== "never";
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
  // Names of the absent people when the mail is a substitute copy ("" if unknown).
  readonly substituteFor?: string | undefined;
}): Promise<MailFooterNote | undefined> {
  const { db, registry, tenantId, userId, entry, notificationType, channelName } = args;
  const lang = resolveMailLocale(args.locale);
  // The substitute's own settings do not explain this mail, and a topic link would switch off her
  // own notifications of this kind.
  if (args.substituteFor !== undefined) {
    return substituteFooterNote(
      lang,
      args.substituteFor,
      args.settingsUrl,
      overridesOptOut(entry) ? undefined : await workspaceSentenceFor({ ...args, lang }),
    );
  }
  if (overridesOptOut(entry)) return undefined;
  const names = notificationTypeNames(registry, notificationType);
  const rows =
    (await loadPreferencesByUser(db, tenantId, [userId], preferenceTypeNamesFor(names, entry))).get(
      userId,
    ) ?? [];
  const policies = await selectPoliciesOfMember(db, tenantId, userId);
  const mode = catalogDeliveryMode({
    entry,
    rows,
    policies,
    names,
    channelName,
    collectedHours: collectedMailHoursOf(registry),
    hasInbox: appHasInbox(registry),
  });
  const topic = createDeclaredI18n(registry).t(`delivery.category.${entry.category}.label`, lang);
  const teamDefault = teamDefaultFor(entry, channelName, policies);
  const locked = teamDefault?.locked === true && teamDefault.mode === mode;
  // The category as the recipient's settings page builds it, without entries only the operator sees.
  const info = catalogCategories(registry, (candidate) =>
    isSettingsEntryFor(candidate, entry.audience === "operator"),
  ).find((candidate) => candidate.category === entry.category);
  const params = { topic, minutes: String(WHEN_UNREAD_WAIT_MINUTES) };

  // A locked "collected" default reaches a mail only when it is urgent: say why it came at once.
  const reasonKey: NoteReason =
    locked && mode !== "collected"
      ? mode === "when-unread"
        ? "mail.footerNote.reasonLockedWhenUnread"
        : "mail.footerNote.reasonLocked"
      : choiceReasonKey({
          rows,
          names,
          mode,
          entry,
          channelName,
          isPlainSwitch: info !== undefined && !isInstantCategory(info),
        });
  const reason = withWorkspaceSentence(
    mailT(lang, reasonKey, params),
    await workspaceSentenceFor({ ...args, lang }),
  );
  const settingsLabel = locked
    ? "mail.footerNote.settingsLinkLocked"
    : "mail.footerNote.settingsLink";
  return {
    reason,
    ...(args.settingsUrl !== undefined && {
      settings: { label: mailT(lang, settingsLabel), url: args.settingsUrl },
    }),
    ...(args.hasUnsubscribeLink &&
      !isTopicHeldOnByTeam(registry, entry.category, channelName, policies) && {
        topicLink: mailT(lang, "mail.footerNote.topicLink", params),
      }),
  };
}

export function withMailFooterNote(message: ChannelMessage, note: MailFooterNote): ChannelMessage {
  return { ...message, data: { ...message.data, [FOOTER_NOTE_KEY]: note } };
}

function isMailFooterNote(value: unknown): value is MailFooterNote {
  return isPlainObject(value) && typeof value["reason"] === "string";
}

// Only a message that already carries a note gets the button: a mail without one (a security mail)
// stays without. The note is built here from stored facts, so no caller data reaches it.
export function withOpenInApp(
  message: ChannelMessage,
  openInApp: NonNullable<MailFooterNote["openInApp"]>,
): ChannelMessage {
  const note = message.data?.[FOOTER_NOTE_KEY];
  return isMailFooterNote(note) ? withMailFooterNote(message, { ...note, openInApp }) : message;
}
