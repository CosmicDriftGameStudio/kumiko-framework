import {
  type DbRunner,
  selectMany,
  type TenantDb,
  updateMany,
} from "@cosmicdrift/kumiko-framework/db";
import { generateId } from "@cosmicdrift/kumiko-framework/utils";
import { RecipientState } from "./constants.ts";
import { frozenResultOf } from "./results.ts";
import { type BroadcastRecipientRow, broadcastRecipientsTable } from "./tables.ts";

export type DetachableRecipient = Pick<
  BroadcastRecipientRow,
  "id" | "tenantId" | "broadcastId" | "userId" | "state" | "result" | "settledResult"
>;

// The row stays so the sums of a sent broadcast never change, but it no longer points at anyone:
// the outcome is frozen first (the delivery log still names the person), then the userId is random.
export async function detachRecipientRows(
  db: DbRunner | TenantDb,
  rows: readonly DetachableRecipient[],
): Promise<void> {
  for (const row of rows) {
    const result = row.result ?? (await frozenResultOf(db, row));
    await updateMany(
      db,
      broadcastRecipientsTable,
      {
        userId: generateId(),
        result,
        state: RecipientState.handedOver,
        mailOnly: false,
      },
      { id: row.id },
    );
  }
}

export async function detachDeletedPerson(db: TenantDb, userId: string): Promise<void> {
  const rows = await selectMany<DetachableRecipient>(db, broadcastRecipientsTable, { userId });
  await detachRecipientRows(db, rows);
}
