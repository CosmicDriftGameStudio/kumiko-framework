// POST /api/user/request-export — GDPR Art. 15 and 20 trigger.
//
// The user triggers an export job, persisted through createEventStoreExecutor
// (event-sourced pattern; ES has no CRUD). Idempotency and the cross-tenant
// semantics live in lib/queue-export-job.ts.

import { defineWriteHandler } from "@cosmicdrift/kumiko-framework/engine";
import * as z from "zod";
import { queueExportJob, REQUEST_EXPORT_REASON } from "../lib/queue-export-job.ts";

export const requestExportWrite = defineWriteHandler({
  name: "request-export",
  schema: z.object({}),
  access: {
    openToAll: {
      reason:
        "each signed-in user queues only their own data export; the active-job " +
        "check and the created job are both keyed by the caller's own userId",
    },
  },
  description:
    "Queues a GDPR Art. 15 and 20 data export for the calling user and returns its job id, handing back the running job with isExisting true instead of a second one when an export is already pending.",
  escapeHatch: {
    grants: ["unsafeRaw"],
    reason: REQUEST_EXPORT_REASON,
  },
  handler: (event, ctx) => queueExportJob(ctx, event.user, event.user.id),
});
