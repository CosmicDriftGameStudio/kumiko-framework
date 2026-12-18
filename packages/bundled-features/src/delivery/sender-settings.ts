import { SYSTEM_TENANT_ID } from "@cosmicdrift/kumiko-framework/engine";
import * as z from "zod";
import { COLLECTED_MAIL_NOTIFICATION, SENDER_TEST_NOTIFICATION } from "./constants.ts";
import { catalogEntryOf } from "./notification-catalog.ts";
import { isPlatformNotification } from "./notification-sender.ts";
import { currentNotificationType } from "./notification-type-aliases.ts";
import type { ChannelContext } from "./types.ts";

export const SENDER_SETTINGS_SCREEN_ID = "sender-settings";

// The two settings of a Verwaltung. They change only the name before the sender address and where
// replies go; the address itself always stays the app's.
export const SenderConfigKeys = {
  senderName: "delivery:config:sender-name",
  replyTo: "delivery:config:reply-to",
} as const;

// Same limits as the mail template meta (senderName 80, replyTo 254), plus: a name holding an
// address ("@") would show a different sender than the real one.
const hasControlCharacter = (value: string): boolean =>
  [...value].some((char) => {
    const code = char.charCodeAt(0);
    return code < 0x20 || code === 0x7f;
  });

const senderNameSchema = z
  .string()
  .max(80)
  .refine((value) => !hasControlCharacter(value), "must be one line without control characters")
  .refine((value) => !value.includes("@"), "must not contain an address");

const replyToSchema = z
  .string()
  .max(254)
  .refine((value) => !hasControlCharacter(value), "must be one line without control characters")
  .pipe(z.email());

export type SenderField = keyof typeof SenderConfigKeys;

export type SenderIssue = "tooLong" | "controlCharacter" | "containsAddress" | "invalidAddress";

// Empty means "not set" and is always fine.
export function senderIssue(field: SenderField, value: string): SenderIssue | null {
  if (value.trim() === "") return null;
  if (value.length > (field === "senderName" ? 80 : 254)) return "tooLong";
  if (hasControlCharacter(value)) return "controlCharacter";
  if (field === "senderName") {
    return senderNameSchema.safeParse(value.trim()).success ? null : "containsAddress";
  }
  return replyToSchema.safeParse(value.trim()).success ? null : "invalidAddress";
}

export function savedReplyTo(raw: unknown): string | undefined {
  return cleanValue("replyTo", raw);
}

export type TenantSender = { readonly fromName?: string; readonly replyTo?: string };

function cleanValue(field: SenderField, raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const value = raw.trim();
  return value === "" || senderIssue(field, value) !== null ? undefined : value;
}

// The sender a Verwaltung sets for its own mails. Security mails, mails without a catalog entry
// (login, codes) and platform mails keep the app sender.
export async function tenantSenderFor(
  ctx: ChannelContext,
  notificationType: string,
): Promise<TenantSender> {
  if (ctx.config === undefined || ctx.tenantId === SYSTEM_TENANT_ID) return {};
  // A mail in the operator's look must not name a Verwaltung as its sender or collect the replies there.
  if (isPlatformNotification(ctx.registry, notificationType)) return {};
  const current = currentNotificationType(ctx.registry, notificationType);
  const entry = catalogEntryOf(ctx.registry, current);
  // Both have no catalog entry on purpose: the test mail must show the sender it tests, and the
  // collected mail comes from exactly one Verwaltung. Login, codes and other uncataloged mails stay
  // on the app sender.
  const usesTenantSender =
    current === SENDER_TEST_NOTIFICATION ||
    current === COLLECTED_MAIL_NOTIFICATION ||
    (entry !== undefined && entry.kind !== "security");
  if (!usesTenantSender) return {};
  const fromName = cleanValue("senderName", await ctx.config(SenderConfigKeys.senderName));
  const replyTo = cleanValue("replyTo", await ctx.config(SenderConfigKeys.replyTo));
  return {
    ...(fromName !== undefined && { fromName }),
    ...(replyTo !== undefined && { replyTo }),
  };
}

// Order: what the mail itself names, then the Verwaltung, then the app sender (left out here).
export function mergeSender(mail: TenantSender, tenant: TenantSender): TenantSender {
  return {
    ...tenant,
    ...(mail.fromName !== undefined && mail.fromName !== "" && { fromName: mail.fromName }),
    ...(mail.replyTo !== undefined && mail.replyTo !== "" && { replyTo: mail.replyTo }),
  };
}
