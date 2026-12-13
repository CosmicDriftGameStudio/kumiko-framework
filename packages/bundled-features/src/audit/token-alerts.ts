import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { access, type JobContext } from "@cosmicdrift/kumiko-framework/engine";
import { accessLogTable } from "./access-log.ts";
import { TOKEN_ALERT_ACTION, TOKEN_ALERT_SUBJECT_TYPE } from "./web/constants.ts";

const HOUR_MS = 60 * 60 * 1000;
// The job runs every 10 minutes; the window is wider so a missed run does not lose an alert, and
// the idempotency key (token + the hour of the marker row) keeps the overlap from sending twice and
// gives each incident hour exactly one message, whichever hour the job happens to run in.
const ALERT_WINDOW_MS = 2 * HOUR_MS;
export const TOKEN_ALERT_NOTIFICATION = "audit:notify:token-alert";

// The rejection path writes a marker row (subjectType api-token-alert) once a token's hourly
// refusals pass the threshold or its daily row budget is hit; this job tells the tenant admins.
// The queue is the access log itself, so it works across pods and needs no Redis in the job.
export async function notifyAdminsOfTokenAbuse(
  ctx: Pick<JobContext, "notify" | "systemUser" | "tz" | "db">,
): Promise<number> {
  // skip: a deployment without the delivery feature has nobody to notify
  if (!ctx.notify) return 0;
  const tenantId = ctx.systemUser.tenantId;
  const now = ctx.tz.now();
  const rows = await selectMany<{ subjectId: string; occurredAt: Temporal.Instant }>(
    ctx.db,
    accessLogTable,
    {
      tenantId,
      subjectType: TOKEN_ALERT_SUBJECT_TYPE,
      action: TOKEN_ALERT_ACTION,
      occurredAt: { gte: now.subtract({ milliseconds: ALERT_WINDOW_MS }) },
    },
  );
  const incidents = new Map<string, { tokenId: string; hour: number }>();
  for (const row of rows) {
    const hour = Math.floor(row.occurredAt.epochMilliseconds / HOUR_MS);
    incidents.set(`${row.subjectId}:${hour}`, { tokenId: row.subjectId, hour });
  }
  for (const { tokenId, hour } of incidents.values()) {
    await ctx.notify(TOKEN_ALERT_NOTIFICATION, {
      to: { tenant: tenantId, roles: [...access.admin] },
      channels: ["inApp"],
      idempotencyKey: `token-alert:${tokenId}:${hour}`,
      data: {
        title: "An access token was refused many times",
        body: `Token ${tokenId} was refused more than 20 times in the last hour or reached its daily row limit. Open the token access log to see what it did; revoke the token if you do not recognise the use.`,
      },
    });
  }
  return incidents.size;
}
