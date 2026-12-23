import { expect, test } from "bun:test";
import { generateId } from "@cosmicdrift/kumiko-framework/utils";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { cleanupJob } from "../handlers/cleanup.job.ts";
import { type SessionRow, sessionsSuite } from "./test-helpers.ts";

const { stack, seedSessions, sessionsOf } = sessionsSuite();

const jobContext = { lifecycle: {}, obs: {} } as unknown as Parameters<typeof cleanupJob>[1];
const daysAgo = (days: number) => Temporal.Now.instant().subtract({ hours: 24 * days });
const expired = (days: number) => ({ createdAt: daysAgo(days + 1), expiresAt: daysAgo(days) });
const revoked = (days: number) => ({ createdAt: daysAgo(days + 1), revokedAt: daysAgo(days) });
const live = { createdAt: daysAgo(2) };
const backlog = Array.from({ length: 7 }, () => expired(60));

// The schedule is pinned in session-store-registration.test.ts.
test.each<
  [what: string, payload: Record<string, unknown>, stays: number, goes: Partial<SessionRow>[]]
>([
  ["a session expired longer than 30 days", {}, 0, [expired(45)]],
  ["a session revoked longer than 30 days", {}, 0, [revoked(60)]],
  ["nothing revoked 10 days ago", {}, 1, []],
  ["what is older than a shorter window", { olderThanDays: 3 }, 0, [revoked(5)]],
  ["a backlog in batches", { olderThanDays: 30, batchSize: 2 }, 0, backlog],
])("the cleanup deletes %s and keeps live sessions", async (_what, payload, stays, goes) => {
  const userId = generateId();
  const kept = [live, ...Array.from({ length: stays }, () => revoked(10))].map((row) => ({
    ...row,
    id: generateId(),
  }));
  await seedSessions([...kept, ...goes].map((row) => ({ ...row, userId })));
  expect(await sessionsOf(userId)).toHaveLength(kept.length + goes.length);

  await cleanupJob(payload, jobContext, stack.db);

  const left = (await sessionsOf(userId)).map((row) => row.id).toSorted();
  expect(left).toEqual(kept.map((row) => row.id).toSorted());
});
