import {
  configuredPiiSubjectKms,
  distinctSubjects,
  KeyErasedError,
  KeyNotFoundError,
  type LocalKeyKmsAdapter,
  ownKeyFields,
  type SubjectId,
} from "@cosmicdrift/kumiko-framework/crypto";
import { entityEventName, selectMany } from "@cosmicdrift/kumiko-framework/db";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { deleteSnapshotsOfRow, type OwnKeyScope } from "./own-subject-keys.ts";

const PAGE_SIZE = 200;

export type ErasureEvent = {
  readonly id: bigint;
  readonly aggregateId: string;
  readonly payload: Readonly<Record<string, unknown>>;
};

async function hasUsableKey(
  kms: LocalKeyKmsAdapter,
  subject: SubjectId,
  requestId: string,
): Promise<boolean> {
  try {
    await kms.getKey(subject, { requestId });
    return true;
  } catch (error) {
    if (error instanceof KeyErasedError || error instanceof KeyNotFoundError) return false;
    throw error;
  }
}

// Destroys the own keys of anonymized rows whose erasure is committed but left the key usable (forgotten
// rows: forgotten-keys consumer). The proof is the committed event, never the key store: an erasure that
// was rolled back can have destroyed a record key while its row lives on. Safe to repeat.
export async function eraseLeftoverOwnKeys(
  scope: OwnKeyScope,
  erasedRowIdsOf: (events: readonly ErasureEvent[]) => Promise<readonly string[]>,
): Promise<number> {
  const kms = configuredPiiSubjectKms();
  if (!kms) return 0;
  let erasedKeys = 0;
  let cursor: bigint | undefined;
  for (;;) {
    const events: readonly ErasureEvent[] = await selectMany<ErasureEvent>(
      scope.db,
      eventsTable,
      {
        // Explicit: tenant-mode reads also return the rows of the system tenant.
        tenantId: scope.tenantId,
        aggregateType: scope.entityName,
        type: entityEventName(scope.entityName, "updated"),
        ...(cursor !== undefined && { id: { gt: cursor } }),
      },
      {
        fields: ["id", "aggregateId", "payload"],
        orderBy: { col: "id", direction: "asc" },
        limit: PAGE_SIZE,
      },
    );
    for (const id of new Set(await erasedRowIdsOf(events))) {
      const fields = ownKeyFields(scope.entity, scope.entityName, scope.tenantId, { id });
      for (const subject of distinctSubjects(fields.map((field) => field.subject))) {
        if (!(await hasUsableKey(kms, subject, scope.eraseReason))) continue;
        await deleteSnapshotsOfRow(scope, id);
        await kms.eraseKey(subject, {
          requestId: scope.eraseReason,
          eraseReason: scope.eraseReason,
        });
        erasedKeys += 1;
      }
    }
    if (events.length < PAGE_SIZE) return erasedKeys;
    cursor = events.at(-1)?.id;
  }
}
