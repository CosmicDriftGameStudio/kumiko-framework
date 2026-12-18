import { selectMany, type TenantDb } from "@cosmicdrift/kumiko-framework/db";
import { DeliveryStatus, deliveryAttemptsTable, EMAIL_CHANNEL_NAME } from "../delivery/index.ts";
import { inactiveTenantIds } from "./audience.ts";
import {
  BroadcastState,
  broadcastKeyPrefix,
  RecipientState,
  WITHDRAWN_ERROR,
} from "./constants.ts";
import {
  type BroadcastRecipientRow,
  type BroadcastRow,
  broadcastRecipientsTable,
} from "./tables.ts";

export type PersonResult =
  "sent" | "bounced" | "only-app" | "on-the-way" | "waiting" | "stopped" | "not-reached";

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

// Mail outcome per person from the delivery log: "sent" means handed to the mail provider, not
// read or arrived. A person whose mail was skipped on their own choice only has the app entry; a mail
// the stop dropped counts as stopped. Someone in a tenant closed after approval was not reached.
export async function loadResults(db: TenantDb, row: BroadcastRow): Promise<BroadcastResults> {
  const people = await selectMany<Pick<BroadcastRecipientRow, "userId" | "tenantId" | "state">>(
    db,
    broadcastRecipientsTable,
    { broadcastId: row.id },
    { fields: ["userId", "tenantId", "state"] },
  );
  const closed = new Set(await inactiveTenantIds(db));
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
  const ended = row.state === BroadcastState.stopped || row.state === BroadcastState.cancelled;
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
    const _mail = mailByUser.get(person.userId);
    const result = personResult(person.state, mailByUser.get(person.userId), {
      closed: closed.has(person.tenantId),
      ended,
    });
    perUser.set(person.userId, result);
    sums[result] += 1;
  }
  return { perUser, sums };
}
