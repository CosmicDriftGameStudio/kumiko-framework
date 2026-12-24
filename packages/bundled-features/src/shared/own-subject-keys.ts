import {
  configuredPiiSubjectKms,
  distinctSubjects,
  ownKeyFields,
} from "@cosmicdrift/kumiko-framework/crypto";
import type { TenantDb } from "@cosmicdrift/kumiko-framework/db";
import type { EntityDefinition, TenantId } from "@cosmicdrift/kumiko-framework/engine";
import { deleteSnapshotsOfAggregate } from "@cosmicdrift/kumiko-framework/event-store";

export type OwnKeyScope = {
  readonly db: TenantDb;
  readonly entity: EntityDefinition;
  readonly entityName: string;
  readonly tenantId: TenantId;
  readonly eraseReason: string;
};

// Snapshots can hold the row in plaintext and would outlive its keys.
export function deleteSnapshotsOfRow(scope: OwnKeyScope, id: string): Promise<void> {
  return deleteSnapshotsOfAggregate(scope.db, {
    tenantId: scope.tenantId,
    aggregateType: scope.entityName,
    aggregateId: id,
  });
}

// Call it only after every forget of the run succeeded: a rollback cannot bring a destroyed key back.
export async function eraseOwnKeysOfRows(
  scope: OwnKeyScope & { readonly erasedBy: string },
  rowIds: readonly string[],
): Promise<void> {
  const kms = configuredPiiSubjectKms();
  // skip: no KMS adapter mounted, so the fields are stored as plaintext and there is no key
  if (!kms) return;
  for (const id of rowIds) {
    await deleteSnapshotsOfRow(scope, id);
    const fields = ownKeyFields(scope.entity, scope.entityName, scope.tenantId, { id });
    for (const subject of distinctSubjects(fields.map((field) => field.subject))) {
      await kms.eraseKey(subject, {
        requestId: scope.eraseReason,
        userId: scope.erasedBy,
        eraseReason: scope.eraseReason,
      });
    }
  }
}
