import { MAX_LIST_LIMIT } from "@cosmicdrift/kumiko-framework/engine";
import { canonicalizeLocaleTag, isValidLocaleTag } from "@cosmicdrift/kumiko-framework/i18n";
import * as z from "zod";
import {
  HELPDESK_ADMIN_KINDS,
  HELPDESK_FIELD_LIMITS,
  HELPDESK_MAX_FILES,
  HELPDESK_WEBSITE_KINDS,
} from "./web/constants.ts";

// Submitted text lands in mail subjects; CR/LF there would allow header injection.
const NO_CONTROL_CHARS = /^\P{Cc}*$/u;
const NO_CONTROL_CHARS_EXCEPT_WHITESPACE = /^(?:[^\p{Cc}]|[\n\r\t])*$/u;
const noControlChars = (value: string) => NO_CONTROL_CHARS.test(value);
const CONTROL_CHARS_MESSAGE = "control characters not allowed";

const multiLine = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((value) => NO_CONTROL_CHARS_EXCEPT_WHITESPACE.test(value), CONTROL_CHARS_MESSAGE);

// An empty field of a form counts as absent.
const optionalSingleLine = (max: number) =>
  z.string().trim().max(max).refine(noControlChars, CONTROL_CHARS_MESSAGE).optional();

const phone = optionalSingleLine(HELPDESK_FIELD_LIMITS.phone);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Sign-in, reset and invite links carry their key as a path segment: a JWT, a long hex string or
// a long mix of upper case, lower case and digits. Record ids (UUIDs) and slugs stay.
function isLinkKey(segment: string): boolean {
  if (segment.length < 20 || UUID.test(segment)) return false;
  if (/^[\w-]+\.[\w-]+\.[\w-]+$/.test(segment) && segment.startsWith("ey")) return true;
  if (/^[0-9a-f]{32,}$/i.test(segment)) return true;
  return /\d/.test(segment) && /[a-z]/.test(segment) && /[A-Z]/.test(segment);
}

const withoutLinkKeys = (path: string): string =>
  path
    .split("/")
    .map((segment) => (isLinkKey(segment) ? "…" : segment))
    .join("/");

const pagePath = z
  .string()
  .trim()
  .max(HELPDESK_FIELD_LIMITS.page)
  .refine(noControlChars, CONTROL_CHARS_MESSAGE)
  // Query strings and fragments carry tokens and ids (reset links, session hints) that must not
  // end up in an inbox that is kept for a year.
  .transform((value) => withoutLinkKeys(value.split(/[?#]/, 1)[0] ?? ""))
  .optional();

const locale = z
  .string()
  .max(HELPDESK_FIELD_LIMITS.locale)
  .refine(isValidLocaleTag, "invalid locale tag")
  .transform(canonicalizeLocaleTag);

export const HelpdeskSubmitSchema = z
  .object({
    kind: z.enum(HELPDESK_WEBSITE_KINDS),
    name: optionalSingleLine(HELPDESK_FIELD_LIMITS.name),
    email: z.email().max(HELPDESK_FIELD_LIMITS.email),
    phone,
    message: multiLine(HELPDESK_FIELD_LIMITS.message),
    locale,
    // Honeypot: bots fill it, humans leave it empty.
    website: z.string().max(HELPDESK_FIELD_LIMITS.honeypot).optional(),
    challenge: z.string().max(HELPDESK_FIELD_LIMITS.challenge),
    nonce: z.string().max(HELPDESK_FIELD_LIMITS.nonce),
    page: pagePath,
  })
  .strict();
export type HelpdeskSubmitInput = z.infer<typeof HelpdeskSubmitSchema>;

export const HelpdeskReportSchema = z
  .object({
    kind: z.enum(HELPDESK_ADMIN_KINDS),
    subject: optionalSingleLine(HELPDESK_FIELD_LIMITS.subject),
    message: multiLine(HELPDESK_FIELD_LIMITS.message),
    phone,
    page: pagePath,
    fileIds: z.array(z.uuid()).max(HELPDESK_MAX_FILES).optional(),
  })
  .strict();
export type HelpdeskReportInput = z.infer<typeof HelpdeskReportSchema>;

export const HelpdeskIdSchema = z.object({ id: z.uuid() }).strict();

export const HelpdeskReplySchema = z
  .object({
    requestId: z.uuid(),
    message: multiLine(HELPDESK_FIELD_LIMITS.message),
    fileIds: z.array(z.uuid()).max(HELPDESK_MAX_FILES).optional(),
    markDone: z.boolean().default(false),
  })
  .strict();

export const HelpdeskWriteBackSchema = z
  .object({
    requestId: z.uuid(),
    message: multiLine(HELPDESK_FIELD_LIMITS.message),
    fileIds: z.array(z.uuid()).max(HELPDESK_MAX_FILES).optional(),
  })
  .strict();

export const HelpdeskMarkDoneSchema = HelpdeskIdSchema;

export const HelpdeskForwardRequestSchema = z
  .object({ requestId: z.uuid(), replyId: z.uuid().optional() })
  .strict();

export const HelpdeskSendReplyMailSchema = z.object({ replyId: z.uuid() }).strict();

export const HelpdeskNotifyReporterInAppSchema = z
  .object({
    replyId: z.uuid(),
    requestId: z.uuid(),
    userId: z.uuid(),
    authorName: z.string().max(HELPDESK_FIELD_LIMITS.name),
    locale: z.string().max(HELPDESK_FIELD_LIMITS.locale).optional(),
  })
  .strict();

export const HelpdeskEmptySchema = z.object({}).strict();

// The list payload a projectionList screen sends (limit, cursor, sort, sortDirection); still strict so a
// payload naming a user or tenant is rejected.
export const HelpdeskMyRequestsSchema = z
  .object({
    limit: z.number().int().positive().max(MAX_LIST_LIMIT).optional(),
    cursor: z.string().optional(),
    sort: z.string().optional(),
    sortDirection: z.enum(["asc", "desc"]).optional(),
  })
  .strict();
