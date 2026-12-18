import { defineWriteHandler, SYSTEM_TENANT_ID } from "@cosmicdrift/kumiko-framework/engine";
import { VERSION_CONFLICT_CODE } from "@cosmicdrift/kumiko-framework/errors";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import * as z from "zod";
import { recordWithdrawal } from "../../delivery/index.ts";
import { BroadcastErrors, BroadcastState, broadcastSubjectKey } from "../constants.ts";
import { failBroadcast, isRunning } from "../rules.ts";
import { broadcastDb, broadcastExecutor, loadBroadcast } from "../store.ts";

import { hidden, operator, systemUser } from "./shared.ts";

// A concurrent change by the send job (first activity, done) moves the version under the stop.
const STOP_ATTEMPTS = 5;

export const stopBroadcastWrite = defineWriteHandler({
  name: "stop",
  schema: z.object({ id: z.string().uuid(), reason: z.string().trim().min(3).max(300) }),
  access: operator,
  agent: hidden,
  description:
    "Stops a broadcast at once, in every tenant: what is already queued for it is dropped before sending and nothing more is handed over. App entries that already exist stay.",
  systemScope: true,
  handler: async (event, ctx) => {
    const db = broadcastDb(ctx);
    const first = await loadBroadcast(db, event.payload.id);
    if (first === undefined) return failBroadcast(BroadcastErrors.notFound);
    if (!isRunning(first)) return failBroadcast(BroadcastErrors.wrongState);
    // Withdrawal first: from here on no mail of this round goes out, whatever the job reads next.
    // Only this feature writes a broadcast withdrawal, and only on the platform tenant: the
    // delivery checks it for every tenant. The channel's own withdraw is left out so the in-app entries stay.
    const withdrawn = await recordWithdrawal(
      db,
      SYSTEM_TENANT_ID,
      broadcastSubjectKey(first.id, first.round),
    );
    if (!withdrawn.isSuccess) return withdrawn;
    for (let attempt = 0; attempt < STOP_ATTEMPTS; attempt++) {
      const row = await loadBroadcast(db, event.payload.id);
      if (row === undefined) return failBroadcast(BroadcastErrors.notFound);
      if (!isRunning(row)) return failBroadcast(BroadcastErrors.wrongState);
      const stopped = await broadcastExecutor.update(
        {
          id: row.id,
          version: row.version,
          changes: {
            state: BroadcastState.stopped,
            stoppedByUserId: event.user.id,
            stoppedAt: Temporal.Now.instant(),
            stopReason: event.payload.reason,
          },
        },
        systemUser,
        db,
      );
      if (stopped.isSuccess) return { isSuccess: true, data: { id: row.id } };
      if (stopped.error.code !== VERSION_CONFLICT_CODE) return stopped;
    }
    return failBroadcast(BroadcastErrors.versionChanged);
  },
});
