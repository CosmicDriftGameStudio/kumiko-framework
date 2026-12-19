// Contract between the channel-in-app feature (server) and the notification bell in the
// renderer shell. The renderer must not import bundled-features, so both sides share this file.

export const IN_APP_NOTIFICATION_FEATURE = "channel-in-app" as const;

export const IN_APP_NOTIFICATION_QUERIES = {
  inbox: "channel-in-app:query:inbox",
  unreadCount: "channel-in-app:query:unread-count",
  readStateByKeys: "channel-in-app:query:read-state-by-keys",
} as const;

export const IN_APP_NOTIFICATION_WRITES = {
  markRead: "channel-in-app:write:mark-read",
  markAllRead: "channel-in-app:write:mark-all-read",
} as const;

export const IN_APP_NOTIFICATION_DELIVERED_EVENT = "channel-in-app:event:delivered" as const;

/** A message of the list was resolved by a withdrawal: open lists reload to show it as resolved. */
export const IN_APP_NOTIFICATION_RESOLVED_EVENT = "channel-in-app:event:resolved" as const;

/** Query parameter of a mail's link into the app: the administration the page belongs to. The web
 *  session asks before it switches there and removes the parameter from the address. */
export const NOTIFICATION_TENANT_PARAM = "notificationTenant" as const;

/** Initial list filter on the target screen: a facet or `param` facet of that screen and the value to select. The user can remove it. */
export type InAppNotificationFilter = {
  readonly field: string;
  readonly value: string;
  /** Text the filter chip shows instead of the raw value (a name instead of an id). */
  readonly label?: string;
};

export type InAppNotificationTarget = {
  readonly screenId: string;
  readonly entityId?: string;
  readonly filter?: InAppNotificationFilter;
};

export type InAppInboxRow = {
  readonly id: number;
  readonly notificationType: string;
  readonly title: string;
  readonly body: string | null;
  readonly isRead: boolean;
  readonly createdAt: string;
  /** Set when the occasion of the message fell away; the message then counts as read. */
  readonly resolvedAt: string | null;
  readonly target: InAppNotificationTarget | null;
  /** Only in a list that spans all administrations of the person. */
  readonly tenantId?: string;
  readonly tenantName?: string | null;
};

export type InAppInboxResult = {
  readonly rows: readonly InAppInboxRow[];
  readonly nextCursor: string | null;
  readonly total: number;
};
