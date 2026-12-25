export const FEATURE_NAME = "service-desk";

export const TICKET_CLOSE_QN = `${FEATURE_NAME}:write:ticket:close`;
export const TICKET_PURGE_QN = `${FEATURE_NAME}:write:ticket:purge`;
export const TICKET_REPLY_QN = `${FEATURE_NAME}:write:ticket:reply`;
export const TICKET_REPLY_MAIL_TYPE = `${FEATURE_NAME}:notify:ticket-reply`;

export type TicketStatus = "open" | "closed" | "purged";

export const writeAccess = { roles: ["Admin", "TenantAdmin"] } as const;
