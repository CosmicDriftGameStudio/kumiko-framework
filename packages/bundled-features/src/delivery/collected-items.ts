import { type DbConnection, insertOnConflictDoNothing } from "@cosmicdrift/kumiko-framework/db";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { deliveryCollectedItemsTable } from "./tables.ts";

export type CollectedItemInput = {
  readonly tenantId: string;
  readonly recipientId: string;
  readonly deliveryAttemptId: string;
  readonly notificationType: string;
  readonly priority: "critical" | "normal" | "low";
  readonly notifyCallId: string | undefined;
  readonly subjectKey: string | undefined;
  readonly queuedAtEpochMs: number;
  readonly sealedContent: string;
};

// The unique attempt id makes a retried send job a no-op instead of a second waiting item.
export async function queueCollectedItem(
  db: DbConnection,
  item: CollectedItemInput,
): Promise<void> {
  await insertOnConflictDoNothing(
    db,
    deliveryCollectedItemsTable,
    {
      tenantId: item.tenantId,
      recipientId: item.recipientId,
      deliveryAttemptId: item.deliveryAttemptId,
      notificationType: item.notificationType,
      priority: item.priority,
      notifyCallId: item.notifyCallId ?? null,
      subjectKey: item.subjectKey ?? null,
      queuedAt: Temporal.Instant.fromEpochMilliseconds(item.queuedAtEpochMs),
      content: item.sealedContent,
    },
    { conflictKeys: ["deliveryAttemptId"] },
  );
}
