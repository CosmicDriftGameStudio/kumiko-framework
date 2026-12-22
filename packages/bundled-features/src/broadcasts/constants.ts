import { QnTypes, qn } from "@cosmicdrift/kumiko-framework/engine";
import { BROADCAST_SUBJECT_PREFIX } from "../delivery/index.ts";

export const BROADCASTS_FEATURE = "broadcasts" as const;

export const BroadcastState = {
  draft: "draft",
  inReview: "in-review",
  approved: "approved",
  sending: "sending",
  stopped: "stopped",
  done: "done",
  cancelled: "cancelled",
} as const;
export type BroadcastStateValue = (typeof BroadcastState)[keyof typeof BroadcastState];

export const BroadcastReach = { leaders: "leaders", allMembers: "all-members" } as const;
export type BroadcastReachValue = (typeof BroadcastReach)[keyof typeof BroadcastReach];

export const BroadcastScope = { all: "all", chosen: "chosen" } as const;
export type BroadcastScopeValue = (typeof BroadcastScope)[keyof typeof BroadcastScope];

export const RecipientState = { waiting: "waiting", handedOver: "handed-over" } as const;
export type RecipientStateValue = (typeof RecipientState)[keyof typeof RecipientState];

// What the recipient table freezes for a person who deleted their account: the numbers of a
// finished broadcast must not change when someone leaves.
export type PersonResult =
  "sent" | "bounced" | "only-app" | "on-the-way" | "waiting" | "stopped" | "not-reached";

export const BroadcastHandlers = {
  create: "broadcasts:write:create",
  change: "broadcasts:write:change",
  copy: "broadcasts:write:copy",
  remove: "broadcasts:write:remove",
  probe: "broadcasts:write:probe",
  submit: "broadcasts:write:submit",
  approve: "broadcasts:write:approve",
  reject: "broadcasts:write:reject",
  recall: "broadcasts:write:recall",
  stop: "broadcasts:write:stop",
  resume: "broadcasts:write:resume",
  cancel: "broadcasts:write:cancel",
  notifyOperators: "broadcasts:write:notify-operators",
  notifyTenantOperators: "broadcasts:write:notify-tenant-operators",
} as const;

export const BroadcastQueries = {
  list: "broadcasts:query:list",
  detail: "broadcasts:query:detail",
  recipients: "broadcasts:query:recipients",
  tenantOptions: "broadcasts:query:tenant-options",
} as const;

export const BroadcastScreens = {
  list: "broadcast-list",
  form: "broadcast-form",
  editForm: "broadcast-edit",
  recipients: "broadcast-recipients",
  detail: "broadcast-detail",
  rejectForm: "broadcast-reject",
  stopForm: "broadcast-stop",
} as const;

// The name the job runner dispatches by: a demo seed hands a message over without waiting for the minute tick.
export const BROADCAST_SEND_JOB = qn(BROADCASTS_FEATURE, QnTypes.job, "send");
// Jobs without a priority run first and delivery.send uses 1 to 3: fanning a broadcast out must not
// keep a sign-in code waiting.
export const BROADCAST_JOB_PRIORITY = 10;
// The delivery counts its limit per hour from the first mail, so an hour after a hit the window is over.
export const HOURLY_LIMIT_WAIT_MINUTES = 60;
export const BROADCAST_HAND_OVER_JOB = qn(BROADCASTS_FEATURE, QnTypes.job, "hand-over");

export const BroadcastNotifications = {
  message: qn(BROADCASTS_FEATURE, QnTypes.notify, "message"),
  approvalRequested: qn(BROADCASTS_FEATURE, QnTypes.notify, "approval-requested"),
  rejected: qn(BROADCASTS_FEATURE, QnTypes.notify, "rejected"),
  probe: qn(BROADCASTS_FEATURE, QnTypes.notify, "probe"),
} as const;

export const BroadcastErrors = {
  notFound: "broadcast_not_found",
  wrongState: "broadcast_wrong_state",
  sameAuthor: "broadcast_same_author",
  countChanged: "broadcast_count_changed",
  versionChanged: "broadcast_version_changed",
  needsSecondAdmin: "broadcast_needs_second_admin",
  noRecipients: "broadcast_no_recipients",
  incomplete: "broadcast_incomplete",
  probeLimit: "broadcast_probe_limit",
  noAddress: "broadcast_no_address",
} as const;

// Input limits of the forms and their handlers.
export const BroadcastLimits = {
  subjectMin: 3,
  subjectMax: 150,
  textMax: 5000,
  linkUrlMax: 500,
  linkLabelMax: 80,
  reasonMin: 3,
  reasonMax: 300,
} as const;

export const LIST_PAGE_SIZE = 25;
export const RECIPIENT_PAGE_SIZE = 50;

// Probe sends per person and hour.
export const PROBE_LIMIT_PER_HOUR = 10;
// Probes use their own key space: the real prefix `broadcast:` belongs to the real send and its sums.
export const PROBE_SUBJECT_KEY_PREFIX = "broadcast-probe:";

// Recipients handed to the delivery per run of one tenant.
export const SEND_BATCH_SIZE = 500;

export const BROADCAST_OPERATOR_NEWS_CATEGORY = "operator-news" as const;
export const BROADCAST_TTL_MINUTES = 14 * 24 * 60;

// Prefix of every subject key and idempotency key of one broadcast, for reading its delivery log.
export function broadcastKeyPrefix(broadcastId: string): string {
  return `${BROADCAST_SUBJECT_PREFIX}${broadcastId}:`;
}

// One key per round: the stop withdraws exactly this key, so a stopped round stays stopped whatever
// time the job queued its mail, and a resume starts a fresh key.
export function broadcastSubjectKey(broadcastId: string, round: number): string {
  return `${broadcastKeyPrefix(broadcastId)}${round}`;
}

// The key of a hand-over that only owes the mail differs from the first one: the first one stays
// claimed once the app entry went out, so reusing it would drop the mail as a duplicate. The same
// holds for a mail that was queued and then dropped, hence the number of mails skipped so far; a
// mail that is queued or sent does not count, so a repeated hand-over stays a duplicate.
export function broadcastIdempotencyKey(
  broadcastId: string,
  userId: string,
  round: number,
  skippedMails: number | undefined,
): string {
  const key = `${BROADCAST_SUBJECT_PREFIX}${broadcastId}:${userId}:${round}`;
  return skippedMails === undefined ? key : `${key}:mail:${skippedMails}`;
}

export function broadcastScreenQn(screenId: string): string {
  return `${BROADCASTS_FEATURE}:screen:${screenId}`;
}
