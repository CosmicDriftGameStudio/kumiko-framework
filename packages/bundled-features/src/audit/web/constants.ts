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
