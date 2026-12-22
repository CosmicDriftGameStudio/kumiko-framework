import type { TenantDb } from "@cosmicdrift/kumiko-framework/db";
import { access } from "@cosmicdrift/kumiko-framework/engine";
import * as z from "zod";
import { BroadcastErrors, BroadcastState } from "../constants.ts";
import { type BroadcastContent, contentChanges, failBroadcast } from "../rules.ts";
import { loadBroadcast } from "../store.ts";
import type { BroadcastRow } from "../tables.ts";

export const operator = { roles: access.systemAdmin };
export const hidden = { expose: false, risk: "high" } as const;
export const idSchema = z.object({ id: z.string().uuid() });
export const seen = z.object({ id: z.string().uuid(), version: z.number().int() });

export function blankBroadcast(id: string, userId: string, content: BroadcastContent) {
  return {
    id,
    ...contentChanges(content),
    state: BroadcastState.draft,
    round: 1,
    writtenByUserId: userId,
    lastChangedByUserId: userId,
    submittedByUserId: null,
    submittedAt: null,
    approvedByUserId: null,
    approvedAt: null,
    stoppedByUserId: null,
    stoppedAt: null,
    resumedAt: null,
    resumedByUserId: null,
    rejectedByUserId: null,
    rejectedAt: null,
    approvalWithdrawnByUserId: null,
    approvalWithdrawnAt: null,
    cancelledByUserId: null,
    cancelledAt: null,
    stopReason: null,
    rejectionNote: null,
    recipientCount: null,
    excludedJson: null,
  };
}

// The broadcast a write acts on, or why it must not: gone, in a state that forbids it, changed since seen.
export async function openBroadcast(
  db: TenantDb,
  id: string,
  expected: { allows?: (row: BroadcastRow) => boolean; version?: number } = {},
): Promise<BroadcastRow | ReturnType<typeof failBroadcast>> {
  const row = await loadBroadcast(db, id);
  if (row === undefined) return failBroadcast(BroadcastErrors.notFound);
  if (expected.allows && !expected.allows(row)) return failBroadcast(BroadcastErrors.wrongState);
  if (expected.version !== undefined && row.version !== expected.version) {
    return failBroadcast(BroadcastErrors.versionChanged);
  }
  return row;
}
