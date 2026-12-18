import { UnprocessableError, writeFailure } from "@cosmicdrift/kumiko-framework/errors";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import * as z from "zod";
import {
  BroadcastReach,
  BroadcastScope,
  BroadcastState,
  type BroadcastStateValue,
} from "./constants.ts";
import type { BroadcastRow } from "./tables.ts";

export function fail(
  reason: string,
  i18nKey: string,
  i18nParams?: Record<string, string | number>,
) {
  return writeFailure(
    new UnprocessableError(
      reason,
      i18nParams === undefined ? { i18nKey } : { i18nKey, i18nParams },
    ),
  );
}

const httpsUrl = z
  .string()
  .trim()
  .max(500)
  .refine((value) => {
    try {
      return new URL(value).protocol === "https:";
    } catch {
      return false;
    }
  });

// A cleared form field arrives as an empty string and means "nothing". optional() keeps the key
// optional in the inferred type.
function blankAsNothing<T extends z.ZodType>(schema: T) {
  return z
    .preprocess(
      (value) => (typeof value === "string" && value.trim() === "" ? null : value),
      schema.nullish(),
    )
    .optional();
}

// What the author types; the same fields on create and change. An empty sendAt means "right after approval".
export const contentSchema = z.object({
  subject: z.string().trim().min(3).max(150),
  text: z.string().trim().min(1).max(5000),
  linkUrl: blankAsNothing(httpsUrl),
  linkLabel: blankAsNothing(z.string().trim().min(1).max(80)),
  scope: z.enum([BroadcastScope.all, BroadcastScope.chosen]),
  chosenTenantIds: z.array(z.string().min(1)).max(2000).nullish(),
  reach: z.enum([BroadcastReach.leaders, BroadcastReach.allMembers]),
  sendAt: blankAsNothing(
    z.string().refine((value) => {
      try {
        Temporal.Instant.from(value);
        return true;
      } catch {
        return false;
      }
    }),
  ),
});
export type BroadcastContent = z.infer<typeof contentSchema>;

// A link needs its words and the other way round; a lone label or a bare URL reads wrong in a mail.
export function linkIsComplete(content: Pick<BroadcastContent, "linkUrl" | "linkLabel">): boolean {
  return (content.linkUrl ?? null) === null
    ? (content.linkLabel ?? null) === null
    : (content.linkLabel ?? null) !== null;
}

export function contentChanges(content: BroadcastContent) {
  return {
    subject: content.subject,
    text: content.text,
    linkUrl: content.linkUrl ?? null,
    linkLabel: content.linkLabel ?? null,
    scope: content.scope,
    chosenTenantIds:
      content.scope === BroadcastScope.chosen
        ? JSON.stringify(content.chosenTenantIds ?? [])
        : null,
    reach: content.reach,
    sendAt: content.sendAt == null ? null : Temporal.Instant.from(content.sendAt),
  };
}

// Taking back the approval: whatever was frozen or said is void, the text is a draft again.
const DRAFT_RESET = {
  state: BroadcastState.draft,
  submittedByUserId: null,
  submittedAt: null,
  approvedByUserId: null,
  approvedAt: null,
  recipientCount: null,
  excludedJson: null,
} as const;

// Taking back an approved text leaves a trace: who did it and when, until the next approval.
export function backToDraft(row: Pick<BroadcastRow, "state">, userId: string) {
  if (row.state !== BroadcastState.approved) return DRAFT_RESET;
  return {
    ...DRAFT_RESET,
    approvalWithdrawnByUserId: userId,
    approvalWithdrawnAt: Temporal.Now.instant(),
  };
}

const STATES_BEFORE_SEND: readonly BroadcastStateValue[] = [
  BroadcastState.draft,
  BroadcastState.inReview,
  BroadcastState.approved,
];
export function isEditable(row: Pick<BroadcastRow, "state">): boolean {
  return STATES_BEFORE_SEND.includes(row.state);
}

export function isRunning(row: Pick<BroadcastRow, "state">): boolean {
  return row.state === BroadcastState.approved || row.state === BroadcastState.sending;
}

export function isEnded(row: Pick<BroadcastRow, "state">): boolean {
  return row.state === BroadcastState.stopped || row.state === BroadcastState.cancelled;
}

// The second-person rule: whoever wrote, last changed or submitted the text cannot approve it.
export function isOwnText(
  row: Pick<BroadcastRow, "writtenByUserId" | "lastChangedByUserId" | "submittedByUserId">,
  userId: string,
): boolean {
  return (
    row.writtenByUserId === userId ||
    row.lastChangedByUserId === userId ||
    row.submittedByUserId === userId
  );
}

// Error texts live under one key per reason; the reason doubles as the machine code.
export function failBroadcast(reason: string, params?: Record<string, string | number>) {
  return fail(reason, `broadcasts.errors.${reason}`, params);
}
