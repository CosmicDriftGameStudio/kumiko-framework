import { type DbRunner, selectMany, type TenantDb } from "@cosmicdrift/kumiko-framework/db";
import { DeliveryStatus, deliveryAttemptsTable, EMAIL_CHANNEL_NAME } from "../delivery/index.ts";
import { inactiveTenantIds } from "./audience.ts";
import { broadcastKeyPrefix, type PersonResult, RecipientState } from "./constants.ts";
import { isEnded, isFinished } from "./rules.ts";
import { isReturnedMail, skipMeaningOf } from "./skip-reasons.ts";
import {
  type BroadcastRecipientRow,
  type BroadcastRow,
  broadcastRecipientsTable,
} from "./tables.ts";

export type { PersonResult };

export type BroadcastResults = {
  readonly perUser: ReadonlyMap<string, PersonResult>;
  readonly sums: Readonly<Record<PersonResult, number>>;
};

export type AttemptRow = {
  readonly recipientId: string | null;
  readonly status: string;
  readonly error: string | null;
};

// Which attempt tells a person's story when several rounds left several: a sent mail beats a returned
// one, a returned one beats one still on its way, and a skip or a failed try counts last. Of two alike
// the later one tells it.
function rankOf(attempt: AttemptRow): number {
  if (attempt.status === DeliveryStatus.sent) return 4;
  if (isReturnedMail(attempt.status, attempt.error)) return 3;
  return attempt.status === DeliveryStatus.queued ? 2 : 1;
}

function bestMailPerUser(attempts: readonly AttemptRow[]): Map<string, AttemptRow> {
  const mailByUser = new Map<string, AttemptRow>();
  for (const attempt of attempts) {
    if (attempt.recipientId === null) continue;
    const before = mailByUser.get(attempt.recipientId);
    if (before === undefined || rankOf(attempt) >= rankOf(before)) {
      mailByUser.set(attempt.recipientId, attempt);
    }
  }
  return mailByUser;
}

type ResultFlags = { closed: boolean; ended: boolean; finished: boolean };

// A finished broadcast does not hand over any more, so whoever still waits was not reached. Stop wins
// over a closed tenant so the sums of an ended broadcast stay as they were.
function waitingResult(flags: ResultFlags): PersonResult {
  if (flags.ended) return "stopped";
  return flags.closed || flags.finished ? "not-reached" : "waiting";
}

export function mailResultOf(
  mail: AttemptRow,
  flags: Pick<ResultFlags, "ended" | "finished">,
): PersonResult {
  if (mail.status === DeliveryStatus.sent) return "sent";
  if (mail.status === DeliveryStatus.failed) {
    return isReturnedMail(mail.status, mail.error)
      ? "bounced"
      : waitingResult({ closed: false, ...flags });
  }
  if (mail.status === DeliveryStatus.queued) return flags.ended ? "stopped" : "on-the-way";
  switch (skipMeaningOf(mail.error)) {
    case "withdrawn":
      return "stopped";
    case "expired":
      return "not-reached";
    case "still-missing":
      return waitingResult({ closed: false, ...flags });
    case "final":
      return "only-app";
  }
}

function personResult(
  person: Pick<BroadcastRecipientRow, "state" | "settledResult">,
  mail: AttemptRow | undefined,
  flags: ResultFlags,
): PersonResult {
  if (mail?.status === DeliveryStatus.sent) return "sent";
  if (mail !== undefined && isReturnedMail(mail.status, mail.error)) return "bounced";
  if (person.state === RecipientState.waiting) return waitingResult(flags);
  // Without a row in the log (pruned after its period) the copy taken before that counts.
  return mail === undefined ? (person.settledResult ?? "only-app") : mailResultOf(mail, flags);
}

// The mail attempt that tells each person's story, per message and optionally for one tenant or person.
export async function loadMailPerUser(
  db: DbRunner | TenantDb,
  broadcastId: string,
  scope: { readonly tenantId: string | string[]; readonly recipientId?: string },
): Promise<Map<string, AttemptRow>> {
  const attempts = await selectMany<AttemptRow>(
    db,
    deliveryAttemptsTable,
    {
      ...scope,
      idempotencyKey: { startsWith: broadcastKeyPrefix(broadcastId) },
      channel: EMAIL_CHANNEL_NAME,
    },
    { fields: ["recipientId", "status", "error"], orderBy: { col: "createdAt" } },
  );
  return bestMailPerUser(attempts);
}

// A person whose account is going away: what their mail came to, frozen into the row so the sums
// stay the same. Only the delivery log of their own tenant is read; whether the broadcast was
// stopped is not known here, so an open outcome is kept as "waiting" and settled by settledResult.
export async function frozenResultOf(
  db: DbRunner | TenantDb,
  person: Pick<
    BroadcastRecipientRow,
    "userId" | "tenantId" | "broadcastId" | "state" | "settledResult"
  >,
): Promise<PersonResult> {
  const mailByUser = await loadMailPerUser(db, person.broadcastId, {
    tenantId: person.tenantId,
    recipientId: person.userId,
  });
  const result = personResult(person, mailByUser.get(person.userId), {
    closed: false,
    ended: false,
    finished: false,
  });
  return result === "on-the-way" ? "waiting" : result;
}

// A frozen outcome that was still open when the account went: the mail can never go out any more.
// A stopped message says so, otherwise the person was not reached.
function settledResult(frozen: PersonResult, ended: boolean): PersonResult {
  if (frozen !== "waiting") return frozen;
  return ended ? "stopped" : "not-reached";
}

// Mail outcome per person from the delivery log: "sent" means handed to the mail provider, not
// read or arrived. A person whose mail was skipped on their own choice only has the app entry; a mail
// that only did not go out yet (limit, stopped channel, hold) is still open; a mail the stop dropped
// counts as stopped. Someone in a tenant closed after approval was not reached.
export async function loadResults(
  db: TenantDb,
  row: BroadcastRow,
  inactiveIds?: readonly string[],
): Promise<BroadcastResults> {
  const people = await selectMany<
    Pick<BroadcastRecipientRow, "userId" | "tenantId" | "state" | "result" | "settledResult">
  >(
    db,
    broadcastRecipientsTable,
    { broadcastId: row.id },
    {
      fields: ["userId", "tenantId", "state", "result", "settledResult"],
    },
  );
  const closed = new Set(inactiveIds ?? (await inactiveTenantIds(db)));
  const mailByUser = await loadMailPerUser(db, row.id, {
    tenantId: [...new Set(people.map((person) => person.tenantId))],
  });
  const ended = isEnded(row);
  const finished = isFinished(row);
  const sums: Record<PersonResult, number> = {
    sent: 0,
    bounced: 0,
    "only-app": 0,
    "on-the-way": 0,
    waiting: 0,
    stopped: 0,
    "not-reached": 0,
  };
  const perUser = new Map<string, PersonResult>();
  for (const person of people) {
    const result =
      person.result === null
        ? personResult(person, mailByUser.get(person.userId), {
            closed: closed.has(person.tenantId),
            ended,
            finished,
          })
        : settledResult(person.result, ended);
    perUser.set(person.userId, result);
    sums[result] += 1;
  }
  return { perUser, sums };
}
