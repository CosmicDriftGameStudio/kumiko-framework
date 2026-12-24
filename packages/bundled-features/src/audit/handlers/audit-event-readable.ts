// Making one stored event readable: decrypting the fields under the tenant's own key for that
// tenant's readers, and naming the record a purged file belonged to.

import type { TenantDb } from "@cosmicdrift/kumiko-framework/db";
import {
  loadRecordLabel,
  type Registry,
  type SessionUser,
} from "@cosmicdrift/kumiko-framework/engine";
import { isPlainObject } from "@cosmicdrift/kumiko-framework/utils";
import { decryptStoredPii, visibleParentRowIds } from "../../shared/index.ts";
import { resolveUserDisplayNames } from "../../user/index.ts";

const FILE_PURGED_EVENT_TYPE = "files:event:file-purged";

export type AuditEventRow = {
  id: bigint;
  tenantId: string;
  aggregateId: string;
  aggregateType: string;
  version: number;
  type: string;
  payload: Record<string, unknown>;
  metadata: Record<string, unknown>;
  createdAt: unknown;
  createdBy: string;
};

export type EntityNounKeyResolver = (aggregateType: string) => string | null;

export type AuditReader = { readonly registry: Registry; readonly tenantId: string };
export type AuditDetailReader = AuditReader & { readonly user: SessionUser };

export async function withOwnTenantFields(
  row: AuditEventRow,
  reader: AuditReader,
): Promise<AuditEventRow> {
  if (row.tenantId !== reader.tenantId) return row;
  const stance = reader.registry.getEvent(row.type)?.piiFields;
  if (stance === undefined || stance === "none") return row;
  const payload = { ...row.payload };
  for (const [field, spec] of Object.entries(stance)) {
    const value = payload[field];
    if (spec.personal !== "tenant" || typeof value !== "string") continue;
    payload[field] = await decryptStoredPii(value, field, "audit:read");
  }
  return { ...row, payload };
}

/** Which record the file was at and why it went. The record's name is read now, never stored. */
export async function purgedFileFields(
  db: TenantDb,
  event: {
    readonly tenantId: string;
    readonly type: string;
    readonly payload: unknown;
  },
  nounKeyOf: EntityNounKeyResolver,
  { registry, tenantId, user }: AuditDetailReader,
) {
  if (event.type !== FILE_PURGED_EVENT_TYPE || !isPlainObject(event.payload)) return {};
  const { entityType, entityId, reason } = event.payload;
  if (typeof entityType !== "string" || typeof entityId !== "string") return { reason };
  const mayRead =
    event.tenantId === tenantId &&
    (await visibleParentRowIds(registry, entityType, [entityId], user, db)).has(entityId);
  return {
    reason,
    purgedFile: await purgedFileOf(db, event.payload),
    recordEntityType: entityType,
    recordNounKey: nounKeyOf(entityType),
    recordTitle: mayRead
      ? ((await loadRecordLabel(registry, db, user, entityType, entityId)) ?? null)
      : null,
  };
}

// Names are read now, like the record's title; the event stores ids only.
async function purgedFileOf(db: TenantDb, payload: Readonly<Record<string, unknown>>) {
  const { size, uploadedAt, uploadedBy, removedAt, removedBy } = payload;
  const ids = [uploadedBy, removedBy].filter((id): id is string => typeof id === "string");
  const names = await resolveUserDisplayNames(db, [...new Set(ids)]);
  const nameOf = (id: unknown) => (typeof id === "string" ? (names.get(id) ?? null) : null);
  return {
    size,
    insertedAt: uploadedAt,
    insertedByName: nameOf(uploadedBy),
    deletedAt: removedAt,
    deletedByName: nameOf(removedBy),
  };
}
