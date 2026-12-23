import type { EntityId } from "@cosmicdrift/kumiko-types/identifiers";
import { isPlainObject, propertyOf } from "@cosmicdrift/kumiko-types/type-guards";
import { AGGREGATE_TRANSFERRED_EVENT_TYPE } from "../crypto/system-event-pii.ts";
import type { AppContext, Registry, TenantId } from "../engine/types/index.ts";
import { InternalError } from "../errors/index.ts";
import type { StoredEvent } from "../event-store/index.ts";
import type { SearchDocument } from "../search/types.ts";
import {
  type ConsumedEntity,
  consumerTenantDb,
  readLiveProjectionRow,
} from "./live-projection-row.ts";
import {
  buildSearchDocument,
  decryptSearchableSubjectFields,
  hasErasedSearchableSubjectField,
  isSearchableEntity,
} from "./search-document.ts";

export type SearchOperation =
  | { readonly kind: "index"; readonly tenantId: TenantId; readonly doc: SearchDocument }
  | {
      readonly kind: "remove";
      readonly tenantId: TenantId;
      readonly entityType: string;
      readonly entityId: EntityId;
    };

/** What one event means for the search index; empty when it does not concern it. */
export async function searchOperationsOf(
  event: StoredEvent,
  ctx: AppContext,
  registry: Registry,
): Promise<readonly SearchOperation[]> {
  if (event.type === AGGREGATE_TRANSFERRED_EVENT_TYPE) return transfer(event, ctx, registry);
  const entity: ConsumedEntity = {
    ctx,
    registry,
    tenantId: event.tenantId,
    entityName: event.aggregateType,
    entityId: event.aggregateId,
  };
  switch (event.type.split(".").pop()) {
    case "created":
      return indexState(entity, event.payload);
    case "restored": {
      const deletedRow = propertyOf(event.payload, "previous");
      return indexState(entity, isPlainObject(deletedRow) ? deletedRow : {});
    }
    case "deleted":
    case "forgotten":
      return [removalOf(entity)];
    default:
      return changesSearchDocument(entity, propertyOf(event.payload, "changes"))
        ? indexLiveRow(entity)
        : [];
  }
}

function removalOf({ tenantId, entityName, entityId }: ConsumedEntity): SearchOperation {
  return { kind: "remove", tenantId, entityType: entityName, entityId };
}

async function indexState(
  entity: ConsumedEntity,
  storedState: Record<string, unknown>,
): Promise<readonly SearchOperation[]> {
  const { registry, tenantId, entityName, entityId } = entity;
  const state = await decryptSearchableSubjectFields(entityName, storedState, registry);
  // Rebuilding the index must not bring the data of an erased person back.
  if (hasErasedSearchableSubjectField(entityName, state, registry)) return [removalOf(entity)];
  const db = consumerTenantDb(entity);
  const doc = await buildSearchDocument({ registry, db, entityName, entityId, state });
  return doc ? [{ kind: "index", tenantId, doc }] : [];
}

/** For events that carry only a part of the entity. */
async function indexLiveRow(entity: ConsumedEntity): Promise<readonly SearchOperation[]> {
  const { registry, entityName } = entity;
  if (!registry.getEntity(entityName) || !isSearchableEntity(registry, entityName)) return [];
  const row = await readLiveProjectionRow(entity);
  return row ? indexState(entity, row) : [removalOf(entity)];
}

// Extensions may use any field, so with them every change counts. An embedded field is declared as
// `parent_sub`, hence the comparison in both directions.
function changesSearchDocument(
  { registry, entityName }: ConsumedEntity,
  changes: unknown,
): boolean {
  if (!isPlainObject(changes)) return true;
  if (registry.getSearchPayloadExtensions(entityName).length > 0) return true;
  const searchable = registry.getSearchableFields(entityName);
  return Object.keys(changes).some((key) =>
    searchable.some(
      (field) => field === key || field.startsWith(`${key}_`) || key.startsWith(`${field}_`),
    ),
  );
}

type TransferPayload = {
  readonly aggregateType: string;
  readonly aggregateId: string;
  readonly sourceTenantId: TenantId;
  readonly destinationTenantId: TenantId;
};

function isTransferPayload(payload: unknown): payload is TransferPayload {
  const names = ["aggregateType", "aggregateId", "sourceTenantId", "destinationTenantId"];
  return names.every((name) => typeof propertyOf(payload, name) === "string");
}

/** The entity moved to another tenant: its document leaves the old one and appears in the new one. */
async function transfer(
  event: StoredEvent,
  ctx: AppContext,
  registry: Registry,
): Promise<readonly SearchOperation[]> {
  const { payload } = event;
  if (!isTransferPayload(payload)) {
    throw new InternalError({
      message: `search consumer: malformed ${AGGREGATE_TRANSFERRED_EVENT_TYPE} payload on event ${event.id}`,
    });
  }
  // Only the receiving tenant writes this event. In any other it is forged and must not remove
  // documents of the tenant it names.
  if (event.tenantId !== payload.destinationTenantId) return [];
  const moved = {
    ctx,
    registry,
    entityName: payload.aggregateType,
    entityId: payload.aggregateId,
  };
  const arrival = await indexLiveRow({ ...moved, tenantId: payload.destinationTenantId });
  if (arrival.length === 0) return [];
  return [removalOf({ ...moved, tenantId: payload.sourceTenantId }), ...arrival];
}
