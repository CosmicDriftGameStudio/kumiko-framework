import { type DbRunner, selectMany, type TenantDb } from "@cosmicdrift/kumiko-framework/db";
import { DeliveryStatus, deliveryAttemptsTable, EMAIL_CHANNEL_NAME } from "../delivery/index.ts";
import { inactiveTenantIds } from "./audience.ts";
import {
  broadcastKeyPrefix,
  type PersonResult,
  RecipientState,
  WITHDRAWN_ERROR,
} from "./constants.ts";
import { isEnded } from "./rules.ts";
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

type AttemptRow = {
  readonly recipientId: string | null;
  readonly status: string;
  readonly error: string | null;
};

// Which attempt tells a person's story when several rounds left several: a sent mail beats a failed
// one, a failed one beats one still on its way, and a skip counts last.
const STATUS_RANK: Record<string, number> = {
  [DeliveryStatus.sent]: 4,
  [DeliveryStatus.failed]: 3,
  [DeliveryStatus.queued]: 2,
  [DeliveryStatus.skipped]: 1,
};

function bestMailPerUser(attempts: readonly AttemptRow[]): Map<string, AttemptRow> {
  const mailByUser = new Map<string, AttemptRow>();
  for (const attempt of attempts) {
    if (attempt.recipientId === null) continue;
    const before = mailByUser.get(attempt.recipientId);
    if (
      before === undefined ||
      (STATUS_RANK[attempt.status] ?? 0) > (STATUS_RANK[before.status] ?? 0)
    ) {
      mailByUser.set(attempt.recipientId, attempt);
    }
  }
  return mailByUser;
}

function waitingResult(flags: { closed: boolean; ended: boolean }): PersonResult {
  if (flags.closed) return "not-reached";
  return flags.ended ? "stopped" : "waiting";
}

function personResult(
  personState: string,
  mail: AttemptRow | undefined,
  flags: { closed: boolean; ended: boolean },
): PersonResult {
  if (mail?.status === DeliveryStatus.sent) return "sent";
  if (mail?.status === DeliveryStatus.failed) return "bounced";
  if (personState === RecipientState.waiting) return waitingResult(flags);
  if (mail?.status === DeliveryStatus.queued) return flags.ended ? "stopped" : "on-the-way";
  return mail?.error === WITHDRAWN_ERROR ? "stopped" : "only-app";
}

// A person whose account is going away: what their mail came to, frozen into the row so the sums
// stay the same. Only the delivery log of their own tenant is read; whether the broadcast was
// stopped is not known here, so an open outcome is kept as "waiting" and settled by settledResult.
export async function frozenResultOf(
  db: DbRunner | TenantDb,
  person: Pick<BroadcastRecipientRow, "userId" | "tenantId" | "broadcastId" | "state">,
): Promise<PersonResult> {
  const attempts = await selectMany<AttemptRow>(
    db,
    deliveryAttemptsTable,
    {
      tenantId: person.tenantId,
      recipientId: person.userId,
      idempotencyKey: { startsWith: broadcastKeyPrefix(person.broadcastId) },
      channel: EMAIL_CHANNEL_NAME,
    },
    { fields: ["recipientId", "status", "error"] },
  );
  const result = personResult(person.state, bestMailPerUser(attempts).get(person.userId), {
    closed: false,
    ended: false,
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
// the stop dropped counts as stopped. Someone in a tenant closed after approval was not reached.
export async function loadResults(
  db: TenantDb,
  row: BroadcastRow,
  inactiveIds?: readonly string[],
): Promise<BroadcastResults> {
  const people = await selectMany<
    Pick<BroadcastRecipientRow, "userId" | "tenantId" | "state" | "result">
  >(
    db,
    broadcastRecipientsTable,
    { broadcastId: row.id },
    {
      fields: ["userId", "tenantId", "state", "result"],
    },
  );
  const closed = new Set(inactiveIds ?? (await inactiveTenantIds(db)));
  const attempts = await selectMany<AttemptRow>(
    db,
    deliveryAttemptsTable,
    {
      tenantId: { in: [...new Set(people.map((person) => person.tenantId))] },
      idempotencyKey: { startsWith: broadcastKeyPrefix(row.id) },
      channel: EMAIL_CHANNEL_NAME,
    },
    { fields: ["recipientId", "status", "error"] },
  );
  const mailByUser = bestMailPerUser(attempts);
  const ended = isEnded(row);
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
        ? personResult(person.state, mailByUser.get(person.userId), {
            closed: closed.has(person.tenantId),
            ended,
          })
        : settledResult(person.result, ended);
    perUser.set(person.userId, result);
    sums[result] += 1;
  }
  return { perUser, sums };
}
