import type { EntityDefinition, FieldDefinition } from "@cosmicdrift/kumiko-types/fields";
import { AGGREGATE_TRANSFERRED_EVENT_TYPE } from "../../crypto/system-event-pii.ts";
import { buildEntityTable } from "../../db/table-builder.ts";
import { tableNameOf } from "../ownership.ts";
import { parseRefTargetEntityName } from "../parse-ref-target.ts";
import {
  findOverDeepTransferChain,
  MAX_TRANSFER_DEPTH,
  resolveTransferAdjacency,
} from "../transfer-adjacency.ts";
import type { FeatureDefinition } from "../types/index.ts";
import { bootRuleError } from "./boot-rule.ts";
import { ENTITY_DECLARATION_RULES } from "./entity-declaration-rules.ts";

// --- Transfer-graph boot validation ---
//
// tenant-handover walks an entity graph across the tenant boundary along two
// declared edge kinds: `parentRef` and plain `reference` fields. Four shapes
// cannot be moved whole (a multiple reference, a chain beyond the depth limit,
// and a side projection or a table-backed multi-stream projection that does not move with its source), and all have to
// fail loudly here rather than silently leaving rows behind in the source
// tenant — the partial move is exactly what this validation exists to end.
//
// Scoped to entities declaring `transferable: true`, so a consumer that has
// one of these shapes but never hands that entity over is unaffected.

export { MAX_TRANSFER_DEPTH };

type EntityEntry = { readonly name: string; readonly entity: EntityDefinition };

function allEntities(featureMap: ReadonlyMap<string, FeatureDefinition>): readonly EntityEntry[] {
  return [...featureMap.values()].flatMap((feature) =>
    Object.entries(feature.entities ?? {}).map(([name, entity]) => ({ name, entity })),
  );
}

// A `multiple` reference stores a jsonb array of ids, which the handover's
// `= ANY($ids)` column match cannot address. Declaring one towards a transferable
// entity would mean its rows never move with their host. A target outside the
// graph (e.g. a plain lookup) is never a host, so it cannot strand anything.
function validateNoMultipleReferenceEdge(
  entry: EntityEntry,
  featureName: string,
  transferable: ReadonlySet<string>,
): void {
  // skip: the entity never travels, so the shape that would strand its rows
  // during a handover cannot arise — rejecting it would break consumers that
  // legitimately declare a multiple reference on a non-transferable entity.
  if (entry.entity.transferable !== true) return;
  for (const [fieldName, field] of Object.entries(entry.entity.fields)) {
    if (field.type !== "reference" || field.multiple !== true) continue;
    if (field.handover === "stay") continue;
    if (!transferable.has(parseRefTargetEntityName(field.entity))) continue;
    throw bootRuleError(ENTITY_DECLARATION_RULES.transferMultipleReference, {
      message:
        `[Kumiko TransferGraph] entity "${entry.name}" declares transferable: true and a ` +
        `multiple reference field "${fieldName}" -> "${field.entity}" (feature: "${featureName}"). ` +
        `A multiple reference stores a jsonb array, which the tenant-handover transfer graph ` +
        `cannot match rows on — those rows would stay behind in the source tenant. ` +
        `Fix: model the link as a single reference on the owning side, or drop transferable ` +
        `from "${entry.name}".`,
    });
  }
}

function isTenantKeyedField(field: FieldDefinition): boolean {
  if ("tenantOwned" in field && field.tenantOwned === true) return true;
  if ("userOwned" in field && field.userOwned?.whenAbsent === "tenant") return true;
  return "personal" in field && field.personal === "tenant";
}

// Handover moves the event rows unchanged (event content stays immutable), so ciphertext under
// tenant:<source> stays tied to the source key: destroying the source tenant makes the moved data
// unreadable, and destroying the target tenant does not reach it.
function validateNoTenantBoundPii(entry: EntityEntry, featureName: string): void {
  if (entry.entity.transferable !== true) return;
  for (const [fieldName, field] of Object.entries(entry.entity.fields)) {
    if (!isTenantKeyedField(field)) continue;
    throw bootRuleError(ENTITY_DECLARATION_RULES.transferTenantBoundPii, {
      message:
        `[Kumiko TransferGraph] entity "${entry.name}" declares transferable: true and the field ` +
        `"${fieldName}" is encrypted under the tenant key (feature: "${featureName}"). The handover ` +
        `moves events unchanged, so the value would stay tied to the source tenant's key: destroying ` +
        `the source tenant would make it unreadable for the target, destroying the target would not ` +
        `reach it. Fix: use personal: "self" or { of: "<ownerField>" }, or drop transferable from ` +
        `"${entry.name}".`,
    });
  }
}

function transferableEntityTables(
  featureMap: ReadonlyMap<string, FeatureDefinition>,
): ReadonlyMap<string, string> {
  const tables = [...featureMap.values()].flatMap((feature) =>
    Object.entries(feature.entities ?? {})
      .filter(([, entity]) => entity.transferable === true)
      .map(([name, entity]) => {
        const table = feature.entityTables?.[name] ?? buildEntityTable({ ...entity, name: name });
        return [name, tableNameOf(table)] as const;
      }),
  );
  return new Map(tables);
}

// tenant-handover moves the rows of a transferable entity's own table. A projection that
// copies its events into another table keeps those rows in the source tenant, splitting one
// record across two tenants. Multi-stream projections are checked below.
function validateNoSideProjection(
  feature: FeatureDefinition,
  transferableTables: ReadonlyMap<string, string>,
): void {
  for (const projection of Object.values(feature.projections)) {
    if (projection.isImplicit === true) continue;
    const sources = [
      ...(typeof projection.source === "string" ? [projection.source] : projection.source),
      ...(projection.extraSources ?? []),
    ];
    const projectionTable = tableNameOf(projection.table);
    for (const source of sources) {
      const entityName = parseRefTargetEntityName(source);
      const entityTable = transferableTables.get(entityName);
      if (entityTable === undefined || entityTable === projectionTable) continue;
      throw bootRuleError(ENTITY_DECLARATION_RULES.transferCustomProjection, {
        message:
          `[Kumiko TransferGraph] projection "${projection.name}" (feature: "${feature.name}") is fed by ` +
          `the transferable entity "${entityName}" but writes into "${projectionTable}", not into the ` +
          `entity table "${entityTable}". tenant-handover moves only the entity table rows, so the ` +
          `projection rows would stay in the source tenant. Fix: move the projected columns into ` +
          `"${entityName}", or drop transferable from "${entityName}".`,
      });
    }
  }
}

// A multi-stream projection with a table that folds a transferable entity's events keeps its rows in the
// source tenant. Without a table (workflow triggers, custom fields, notifications) there is nothing to
// move. A projection with crossTenant keeps all rows in its one target tenant and is exempt when it applies
// system:aggregate.transferred, since a handover then only reassigns an aggregate between source tenants. Apply keys are matched by the `<entity>.` prefix of lifecycle and entity-named domain events.
function validateNoMultiStreamProjectionTable(
  feature: FeatureDefinition,
  transferableTables: ReadonlyMap<string, string>,
): void {
  for (const projection of Object.values(feature.multiStreamProjections)) {
    if (projection.table === undefined) continue;
    const applyKeys = Object.keys(projection.apply);
    const projectionTable = tableNameOf(projection.table);
    for (const [entityName, entityTable] of transferableTables) {
      if (entityTable === projectionTable) continue;
      if (!applyKeys.some((key) => key.startsWith(`${entityName}.`))) continue;
      if (projection.crossTenant !== undefined) {
        if (applyKeys.includes(AGGREGATE_TRANSFERRED_EVENT_TYPE)) continue;
        throw bootRuleError(ENTITY_DECLARATION_RULES.transferMultiStreamProjection, {
          message:
            `[Kumiko TransferGraph] multi-stream projection "${projection.name}" (feature: "${feature.name}") ` +
            `declares crossTenant and applies events of the transferable entity "${entityName}", but has no apply ` +
            `for "${AGGREGATE_TRANSFERRED_EVENT_TYPE}". A tenant-handover would leave the figures of the source ` +
            `tenant unchanged. Fix: add an apply for "${AGGREGATE_TRANSFERRED_EVENT_TYPE}" that reassigns the aggregate ` +
            `from payload.sourceTenantId to payload.destinationTenantId, or drop transferable from "${entityName}".`,
        });
      }
      throw bootRuleError(ENTITY_DECLARATION_RULES.transferMultiStreamProjection, {
        message:
          `[Kumiko TransferGraph] multi-stream projection "${projection.name}" (feature: "${feature.name}") ` +
          `applies events of the transferable entity "${entityName}" and writes into "${projectionTable}", ` +
          `not into the entity table "${entityTable}". tenant-handover moves only the entity table rows, so ` +
          `the projection rows would stay in the source tenant. Fix: move the projected columns into ` +
          `"${entityName}", drop the projection's table, or drop transferable from "${entityName}".`,
      });
    }
  }
}

function validateTransferDepth(feature: FeatureDefinition, entities: readonly EntityEntry[]): void {
  const adjacency = resolveTransferAdjacency(
    new Map(entities.map(({ name, entity }) => [name, entity])),
  );
  for (const [name, entity] of Object.entries(feature.entities ?? {})) {
    if (entity.transferable !== true) continue;
    const tooDeep = findOverDeepTransferChain(adjacency, [name]);
    if (tooDeep === undefined) continue;
    throw bootRuleError(ENTITY_DECLARATION_RULES.transferGraphTooDeep, {
      message:
        `[Kumiko TransferGraph] the transfer graph rooted at entity "${name}" is deeper than ` +
        `the ${MAX_TRANSFER_DEPTH}-level limit (feature: "${feature.name}"): ` +
        `${tooDeep.join(" -> ")}. Beyond that depth tenant-handover would move fewer rows ` +
        `than the declaration implies. Fix: flatten the chain, or mark a reference field on ` +
        `an entity in it that should not move with its host \`handover: "stay"\`.`,
    });
  }
}

export function validateTransferGraph(
  feature: FeatureDefinition,
  featureMap: ReadonlyMap<string, FeatureDefinition>,
): void {
  const entities = allEntities(featureMap);
  const transferable = new Set(
    entities.filter((e) => e.entity.transferable === true).map((e) => e.name),
  );
  for (const [name, entity] of Object.entries(feature.entities ?? {})) {
    validateNoMultipleReferenceEdge({ name, entity }, feature.name, transferable);
    validateNoTenantBoundPii({ name, entity }, feature.name);
  }

  validateTransferDepth(feature, entities);

  const transferableTables = transferableEntityTables(featureMap);
  validateNoSideProjection(feature, transferableTables);
  validateNoMultiStreamProjectionTable(feature, transferableTables);
}
