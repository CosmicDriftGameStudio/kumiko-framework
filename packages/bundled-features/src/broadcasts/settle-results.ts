import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import type { JobContext } from "@cosmicdrift/kumiko-framework/engine";
import { BroadcastState, type PersonResult, RecipientState } from "./constants.ts";
import { loadMailPerUser, mailResultOf } from "./results.ts";
import { isEnded, isFinished } from "./rules.ts";
import { broadcastDb } from "./store.ts";
import {
  type BroadcastRecipientRow,
  type BroadcastRow,
  broadcastRecipientsTable,
  broadcastsTable,
} from "./tables.ts";

// A mail that comes back does so within days; after this the outcome no longer moves.
const SETTLE_DAYS = 30;
const UPDATE_CHUNK_SIZE = 1000;

// The delivery log keeps these mails as long as their proof, the result page has no end:
// each day the mail outcome of every person is copied into the recipient row, so it outlives the log.
export async function settleBroadcastResults(ctx: JobContext): Promise<void> {
  // skip: no system db in this run, nothing to read across
  if (!ctx.systemDb) return;
  const db = broadcastDb({ systemDb: ctx.systemDb });
  const recent = await selectMany<BroadcastRow>(db, broadcastsTable, {
    state: { notIn: [BroadcastState.draft, BroadcastState.inReview] },
    modifiedAt: { gte: ctx.tz.now().subtract({ hours: SETTLE_DAYS * 24 }) },
  });
  for (const broadcast of recent) {
    const people = await selectMany<
      Pick<BroadcastRecipientRow, "userId" | "tenantId" | "settledResult">
    >(
      db,
      broadcastRecipientsTable,
      { broadcastId: broadcast.id, state: RecipientState.handedOver, result: null },
      { fields: ["userId", "tenantId", "settledResult"] },
    );
    const mailByUser = await loadMailPerUser(db, broadcast.id, {
      tenantId: [...new Set(people.map((person) => person.tenantId))],
    });
    const changed = new Map<PersonResult, string[]>();
    for (const person of people) {
      const mail = mailByUser.get(person.userId);
      // skip: no mail on record, the row keeps what an earlier run settled
      if (mail === undefined) continue;
      const result = mailResultOf(mail, {
        ended: isEnded(broadcast),
        finished: isFinished(broadcast),
      });
      // skip: still in the queue or open, or already stored
      if (result === "on-the-way" || result === "waiting" || result === person.settledResult) {
        continue;
      }
      const userIds = changed.get(result);
      if (userIds === undefined) changed.set(result, [person.userId]);
      else userIds.push(person.userId);
    }
    for (const [settledResult, userIds] of changed) {
      for (let start = 0; start < userIds.length; start += UPDATE_CHUNK_SIZE) {
        await db.updateMany(
          broadcastRecipientsTable,
          { settledResult },
          {
            broadcastId: broadcast.id,
            userId: { in: userIds.slice(start, start + UPDATE_CHUNK_SIZE) },
          },
        );
      }
    }
  }
}
