import { access, createSystemUser, SYSTEM_TENANT_ID } from "@cosmicdrift/kumiko-framework/engine";
import * as z from "zod";
import { BroadcastState } from "../constants.ts";
import { type BroadcastContent, contentChanges } from "../rules.ts";

export const systemUser = createSystemUser(SYSTEM_TENANT_ID);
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
    rejectedByUserId: null,
    rejectedAt: null,
    approvalWithdrawnByUserId: null,
    approvalWithdrawnAt: null,
    cancelledByUserId: null,
    cancelledAt: null,
    stopReason: null,
    rejectionNote: null,
    recipientCount: null,
    excludedCount: null,
    excludedJson: null,
  };
}
