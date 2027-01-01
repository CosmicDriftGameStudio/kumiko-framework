import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  access,
  isUuid,
  type JobContext,
  type NotificationTemplateFn,
} from "@cosmicdrift/kumiko-framework/engine";
import { createFallbackLogger } from "@cosmicdrift/kumiko-framework/logging";
import { inAppTarget } from "../channel-in-app/index.ts";
import { type AccessLogDetails, accessLogTable, appendAccessLogRow } from "./access-log.ts";
import {
  TOKEN_ACCESS_SCREEN_ID,
  TOKEN_ALERT_ACTION,
  TOKEN_ALERT_REPORTED_ACTION,
  TOKEN_ALERT_SUBJECT_TYPE,
  TOKEN_REJECTED_ACTION,
  TOKEN_SUBJECT_TYPE,
} from "./web/constants.ts";

const log = createFallbackLogger("token-alerts");
const HOUR_MS = 60 * 60 * 1000;
// Two days: a sleeping app is woken once a day for maintenance, and that wake can be late.
const ALERT_WINDOW_MS = 48 * HOUR_MS;
export const TOKEN_ALERT_NOTIFICATION = "audit:notify:token-alert";

// The patAdminList query of personal-access-tokens, called by name: audit must not import that feature.
const PAT_ADMIN_LIST_QUERY = "personal-access-tokens:query:admin-list";
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

// Title and body are rendered per recipient language from the incident facts the job sends.
export const tokenAlertTemplate: NotificationTemplateFn = (data, { t }) => {
  const rows = typeof data["rows"] === "number" ? data["rows"] : 0;
  const unknown = data["unknown"] === true;
  const prefix = String(data["prefix"] ?? "");
  const params = {
    name: unknown ? t("audit.token.alert.unknown", { prefix }) : String(data["name"] ?? ""),
    prefix,
    owner: unknown ? t("audit.token.alert.owner.unknown") : String(data["owner"] ?? ""),
    count: Number(data["count"] ?? 0),
    rows,
  };
  return {
    title: t("audit.token.alert.title", params),
    body: t(rows === 0 ? "audit.token.alert.body.none" : "audit.token.alert.body", params),
    // The inbox link is read from the rendered data, so the template passes it on.
    target: data["target"],
  };
};

type TokenFacts = { readonly name: string; readonly prefix: string; readonly owner: string };

// Name, prefix and owner of one token, revoked ones included, by point lookup so a token beyond
// the list cap or one that is gone still resolves to "not found" instead of failing the run.
async function readTokenFacts(
  ctx: Pick<JobContext, "dispatch">,
  tokenId: string,
): Promise<TokenFacts | undefined> {
  // skip: a marker subject that is no uuid cannot be a token row
  if (!isUuid(tokenId)) return undefined;
  const result = await ctx.dispatch.query(PAT_ADMIN_LIST_QUERY, { id: tokenId });
  const rows = isRecord(result) ? result["rows"] : undefined;
  if (!Array.isArray(rows)) throw new Error(`${PAT_ADMIN_LIST_QUERY} returned no rows`);
  const row: unknown = rows[0];
  if (!isRecord(row)) return undefined;
  const { name, prefix, ownerName } = row;
  if (typeof name !== "string" || typeof prefix !== "string" || typeof ownerName !== "string") {
    return undefined;
  }
  return { name, prefix, owner: ownerName };
}

type TokenLogRow = { readonly action: string; readonly details: AccessLogDetails };

// A refusal row stands for itself and the refusals since the previous row (`repeats`), so the
// count is the sum of what the log shows.
function summarizeLog(rows: readonly TokenLogRow[]): { refusals: number; rowsRead: number } {
  let refusals = 0;
  let rowsRead = 0;
  for (const row of rows) {
    if (row.action === TOKEN_REJECTED_ACTION) {
      const repeats = row.details["repeats"];
      refusals += typeof repeats === "number" ? repeats : 1;
    } else {
      const read = row.details["rowCount"];
      if (typeof read === "number") rowsRead += read;
    }
  }
  return { refusals, rowsRead };
}

// The rejection path writes a marker row (subjectType api-token-alert) once a token's hourly
// refusals pass the threshold or its daily row budget is hit; this job tells the tenant admins.
// The queue is the access log itself, so it works across pods and needs no Redis in the job.
// A "reported" row ends an incident; the idempotency key only covers parallel runs and a lost row.
export async function notifyAdminsOfTokenAbuse(
  ctx: Pick<JobContext, "notify" | "systemUser" | "tz" | "db" | "dispatch">,
): Promise<number> {
  // skip: a deployment without the delivery feature has nobody to notify
  if (!ctx.notify) return 0;
  const tenantId = ctx.systemUser.tenantId;
  const now = ctx.tz.now();
  const windowStart = now.subtract({ milliseconds: ALERT_WINDOW_MS });
  const rows = await selectMany<{
    subjectId: string;
    occurredAt: Temporal.Instant;
    action: string;
    details: AccessLogDetails;
  }>(ctx.db, accessLogTable, {
    tenantId,
    subjectType: TOKEN_ALERT_SUBJECT_TYPE,
    action: { in: [TOKEN_ALERT_ACTION, TOKEN_ALERT_REPORTED_ACTION] },
    // An incident can be reported before the last marker of its hour is written.
    occurredAt: { gte: windowStart.subtract({ milliseconds: HOUR_MS }) },
  });
  const reported = new Set(
    rows
      .filter((row) => row.action === TOKEN_ALERT_REPORTED_ACTION)
      .map((row) => `${row.subjectId}:${row.details["hour"]}`),
  );
  const incidents = new Map<
    string,
    { tokenId: string; hour: number; markedAt: Temporal.Instant }
  >();
  for (const row of rows) {
    if (row.action !== TOKEN_ALERT_ACTION) continue;
    if (row.occurredAt.epochMilliseconds < windowStart.epochMilliseconds) continue;
    const hour = Math.floor(row.occurredAt.epochMilliseconds / HOUR_MS);
    const key = `${row.subjectId}:${hour}`;
    if (reported.has(key)) continue;
    incidents.set(key, { tokenId: row.subjectId, hour, markedAt: row.occurredAt });
  }
  for (const { tokenId, hour, markedAt } of incidents.values()) {
    const logRows = await selectMany<TokenLogRow>(ctx.db, accessLogTable, {
      tenantId,
      subjectType: TOKEN_SUBJECT_TYPE,
      subjectId: tokenId,
      occurredAt: {
        gte: markedAt.subtract({ milliseconds: HOUR_MS }),
        lte: markedAt.add({ milliseconds: HOUR_MS }),
      },
    });
    const { refusals, rowsRead } = summarizeLog(logRows);
    // One token whose facts cannot be read (admin-list disabled for the tenant, a query error) must
    // not stop the warnings of the others.
    const token = await readTokenFacts(ctx, tokenId).catch((error: unknown) => {
      log.error("token facts for an alert could not be read", { tokenId, error: String(error) });
      return undefined;
    });
    // The warning must go out even when the token cannot be named; the template says "unknown token".
    if (token === undefined) log.error("token alert for a token that is not found", { tokenId });
    const result = await ctx.notify(TOKEN_ALERT_NOTIFICATION, {
      to: { tenant: tenantId, roles: [...access.admin] },
      channels: ["inApp"],
      idempotencyKey: `token-alert:${tokenId}:${hour}`,
      data: {
        unknown: token === undefined,
        name: token?.name ?? "",
        prefix: token?.prefix ?? tokenId.slice(0, 8),
        owner: token?.owner ?? "",
        count: refusals,
        rows: rowsRead,
        target: inAppTarget(`audit:screen:${TOKEN_ACCESS_SCREEN_ID}`, undefined, {
          field: "tokenId",
          value: tokenId,
          label: token?.name ?? tokenId.slice(0, 8),
        }),
      },
    });
    // A channel error comes back as "failed" instead of throwing; the next run tries again.
    const statuses =
      result.kind === "dispatched" ? result.deliveries.map(({ status }) => status) : [];
    if (statuses.includes("failed") && !statuses.some((s) => s === "sent" || s === "queued")) {
      continue;
    }
    await appendAccessLogRow(
      ctx.db,
      { tenantId, actorId: ctx.systemUser.id, occurredAt: now },
      {
        subjectType: TOKEN_ALERT_SUBJECT_TYPE,
        subjectId: tokenId,
        action: TOKEN_ALERT_REPORTED_ACTION,
        details: { hour },
      },
    );
  }
  return incidents.size;
}
