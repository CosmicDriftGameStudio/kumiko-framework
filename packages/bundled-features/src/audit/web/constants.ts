// Qualified handler names + screen ids — shared by server feature and web client.
export const AUDIT_FEATURE = "audit" as const;

/** Literal `createdBy` written by hand-built system actors (secrets/jobs/…). */
export const SYSTEM_ACTOR_ID = "system" as const;

/** Literal `createdBy` for anonymous / unauthenticated actors. Duplicated from `/engine` on purpose: a value import would pull the engine into the client bundle; constants.test.ts guards against drift. */
export const ANONYMOUS_USER_ID = "anonymous" as const;

/** All `createdBy` values that mean "system" in the audit UI (nil-UUID from createSystemUser + literal). */
export const SYSTEM_ACTOR_IDS: ReadonlySet<string> = new Set([
  SYSTEM_ACTOR_ID,
  "00000000-0000-0000-0000-000000000000",
]);

/** Column-renderer names shared by screens.ts and `auditClient()`. */
export const AUDIT_EVENT_CELL_COMPONENT = "audit-event-cell" as const;
export const AUDIT_OBJECT_CELL_COMPONENT = "audit-object-cell" as const;
export const AUDIT_RECORD_CELL_COMPONENT = "audit-record-cell" as const;
export const AUDIT_PURGED_FILE_CELL_COMPONENT = "audit-purged-file-cell" as const;

/** Action suffix of entity events (`<entity>.<action>`); other event types have none. */
export const AUDIT_EVENT_ACTIONS = ["created", "updated", "deleted", "restored"] as const;
export type AuditEventAction = (typeof AUDIT_EVENT_ACTIONS)[number];

/** Value of the facet that brings technical entries (escape-hatch use) back into the log. */
export const INCLUDE_TECHNICAL_FILTER = "include-technical" as const;

export const AuditQueries = {
  list: "audit:query:list",
  export: "audit:query:export",
  details: "audit:query:details",
  listAllTenants: "audit:query:list-all-tenants",
  detailsAllTenants: "audit:query:details-all-tenants",
  accessLog: "audit:query:access-log",
  tokenAccess: "audit:query:token-access",
} as const;

/** Read scope of the audit queries: the caller's own tenant (default) or the system tenant (SystemAdmin only). */
export const AuditScopes = { tenant: "tenant", system: "system" } as const;
export type AuditScope = (typeof AuditScopes)[keyof typeof AuditScopes];
export const AUDIT_SCOPE_VALUES = [AuditScopes.tenant, AuditScopes.system] as const;

/** Tenant-admin audit log screen. Nav: `audit:screen:audit-log`. */
export const AUDIT_LOG_SCREEN_ID = "audit-log" as const;

/** Single-event detail screen, breadcrumb-linked to the audit-log list. */
export const AUDIT_LOG_DETAIL_SCREEN_ID = "audit-log-detail" as const;

/** SystemAdmin audit log across every tenant. Nav: `audit:nav:audit-log-all-tenants`. */
export const AUDIT_LOG_ALL_TENANTS_SCREEN_ID = "audit-log-all-tenants" as const;

/** Single-event detail screen of the all-tenants log. */
export const AUDIT_LOG_ALL_TENANTS_DETAIL_SCREEN_ID = "audit-log-all-tenants-detail" as const;

/** Nav entry of the all-tenants log (short id; QN `audit:nav:audit-log-all-tenants`). */
export const AUDIT_LOG_ALL_TENANTS_NAV_ID = "audit-log-all-tenants" as const;

/**
 * Config key (system scope) for how long `escapeHatchUse` audit events are kept. Only a fallback
 * for apps without compliance-profiles; with it mounted, the tenant profile's `auditLog.retention`
 * applies (a tenant override can only lengthen it).
 */
export const ESCAPE_HATCH_RETENTION_DAYS_KEY = "audit:config:escape-hatch-retention-days" as const;

export const DEFAULT_ESCAPE_HATCH_RETENTION_DAYS = 90;

/** subjectType of access-log rows written for personal access token calls and rejections. */
export const TOKEN_SUBJECT_TYPE = "api-token" as const;
/** action of an access-log row that records a refused token call; the reason sits in details. */
export const TOKEN_REJECTED_ACTION = "rejected" as const;
/** subjectType of the marker row that queues an admin alert for a token; kept apart so the token log and the row budget never see it. */
export const TOKEN_ALERT_SUBJECT_TYPE = "api-token-alert" as const;
export const TOKEN_ALERT_ACTION = "queued" as const;
/** action of the row that says the admins were told about a token's incident hour. */
export const TOKEN_ALERT_REPORTED_ACTION = "reported" as const;

export const MCP_ROW_BUDGET_PER_DAY_KEY = "audit:config:mcp-row-budget-per-day" as const;
export const DEFAULT_MCP_ROW_BUDGET_PER_DAY = 10_000;

/** Rejections per token and hour above which the tenant admins are notified. */
export const TOKEN_REJECTION_ALERT_THRESHOLD = 20;

export const TOKEN_ACCESS_SCREEN_ID = "token-access" as const;

export const TOKEN_REJECTION_REASONS = [
  "scope",
  "rate_limit",
  "feature_disabled",
  "budget",
  "origin",
  "revoked",
  "expired",
  "wrong_route",
  "wrong_kind",
  "kind_not_allowed",
] as const;
export type TokenRejectionReason = (typeof TOKEN_REJECTION_REASONS)[number];
