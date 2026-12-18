import type { TenantDb } from "@cosmicdrift/kumiko-framework/db";
import { generateId } from "@cosmicdrift/kumiko-framework/utils";
import { RecipientState } from "./constants.ts";
import { frozenResultOf } from "./results.ts";
import { type BroadcastRecipientRow, broadcastRecipientsTable } from "./tables.ts";

// Account deletion: the row stays so the sums of a sent broadcast never change, but it no longer
// points at anyone. The outcome is frozen first (the delivery log still names the person), then the
// userId becomes a random value and the state "handed over" keeps the send job away from the row.
export async function detachDeletedPerson(db: TenantDb, userId: string): Promise<void> {
  const rows = await db.selectMany<
    Pick<BroadcastRecipientRow, "id" | "tenantId" | "broadcastId" | "userId" | "state" | "result">
  >(broadcastRecipientsTable, { userId });
  for (const row of rows) {
    const result = row.result ?? (await frozenResultOf(db, row));
    await db.updateMany(
      broadcastRecipientsTable,
      { userId: generateId(), result, state: RecipientState.handedOver, mailOnly: false },
      { id: row.id },
    );
  }
}
