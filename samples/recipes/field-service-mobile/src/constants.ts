export const FEATURE_NAME = "field-service";

export const WORK_ORDER_STATUSES = [
  "scheduled",
  "in-progress",
  "waiting-for-parts",
  "done",
] as const;
export type WorkOrderStatus = (typeof WORK_ORDER_STATUSES)[number];

export const WORK_ORDER_PRIORITIES = ["low", "normal", "high"] as const;
export type WorkOrderPriority = (typeof WORK_ORDER_PRIORITIES)[number];

export const NOTE_MAX_LENGTH = 4000;

export const NOTE_SOURCES = ["write", "voice", "photo"] as const;
export type NoteSource = (typeof NOTE_SOURCES)[number];

export const WORK_ORDER_FILTERS = ["open", "overdue", "today", "waiting"] as const;
export type WorkOrderFilter = (typeof WORK_ORDER_FILTERS)[number];

export const Qn = {
  workOrderBoard: `${FEATURE_NAME}:query:work-order:board`,
  workOrderFile: `${FEATURE_NAME}:query:work-order:file`,
  workOrderNow: `${FEATURE_NAME}:query:work-order:now`,
  workOrderBriefing: `${FEATURE_NAME}:query:work-order:briefing`,
  workOrderStart: `${FEATURE_NAME}:write:work-order:start`,
  workOrderComplete: `${FEATURE_NAME}:write:work-order:complete`,
  fieldNoteCreate: `${FEATURE_NAME}:write:field-note:create`,
  fieldNoteList: `${FEATURE_NAME}:query:field-note:list`,
  partOrderCreate: `${FEATURE_NAME}:write:part-order:create`,
  partOrderList: `${FEATURE_NAME}:query:part-order:list`,
  customerNoticeCreate: `${FEATURE_NAME}:write:customer-notice:create`,
  customerNoticeList: `${FEATURE_NAME}:query:customer-notice:list`,
  todayScreen: `${FEATURE_NAME}:screen:today`,
  workOrdersScreen: `${FEATURE_NAME}:screen:work-orders`,
  workOrderFileScreen: `${FEATURE_NAME}:screen:work-order-file`,
} as const;

export const ACCESS_ROLES = ["User", "Member", "Admin", "TenantAdmin"] as const;
