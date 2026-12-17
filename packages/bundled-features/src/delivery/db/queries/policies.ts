import { type DbConnection, selectMany, type TenantDb } from "@cosmicdrift/kumiko-framework/db";
import type { TenantId } from "@cosmicdrift/kumiko-framework/engine";
import { type DeliveryMode, isDeliveryMode } from "@cosmicdrift/kumiko-types/notification-settings";
import { notificationPoliciesTable } from "../../tables.ts";

export type NotificationPolicyRow = {
  readonly category: string;
  readonly channel: string;
  readonly mode: DeliveryMode;
  readonly locked: boolean;
  readonly setByUserId: string | null;
};

type StoredPolicyRow = Omit<NotificationPolicyRow, "mode"> & { readonly mode: string | null };

// A cleared default (null mode) says nothing and is left out.
export async function selectNotificationPolicies(
  db: DbConnection | TenantDb,
  tenantId: TenantId,
): Promise<readonly NotificationPolicyRow[]> {
  const rows = await selectMany<StoredPolicyRow>(db, notificationPoliciesTable, { tenantId });
  return rows.flatMap((row) =>
    isDeliveryMode(row.mode)
      ? [
          {
            category: row.category,
            channel: row.channel,
            mode: row.mode,
            locked: row.locked,
            setByUserId: row.setByUserId,
          },
        ]
      : [],
  );
}
