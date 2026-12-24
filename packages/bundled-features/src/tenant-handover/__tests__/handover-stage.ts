// Shared stage of the claim tests: every handover has a source tenant and a claimant of its own.

import { buildEntityTable, selectMany } from "@cosmicdrift/kumiko-framework/db";
import type {
  EntityDefinition,
  FeatureDefinition,
  SessionUser,
} from "@cosmicdrift/kumiko-framework/engine";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { fileRefEntity, fileRefsTable } from "@cosmicdrift/kumiko-framework/files";
import {
  outcomeOf,
  seedRowViaEventStore,
  setupTestStackForSuite,
  updateRowViaEventStore,
  userOfNewTenant,
} from "@cosmicdrift/kumiko-testing/helpers";
import type { TestStackOptions } from "@cosmicdrift/kumiko-testing/stack";
import { signTenantHandoverGrant } from "../grant.ts";
import { createTenantHandoverFeature } from "../index.ts";

const CLAIM = "tenant-handover:write:claim";
const SECRET = "tenant-handover-integration-secret";

type Row = { readonly entity: string; readonly id: string };
type Target = {
  readonly entity: EntityDefinition;
  readonly table: Parameters<typeof seedRowViaEventStore>[1];
};
type ClaimResult = { id: string; movedEntities: Record<string, number> };

export function handoverStage(
  entities: readonly EntityDefinition[],
  features: readonly FeatureDefinition[],
  options: Partial<TestStackOptions> = {},
) {
  const stack = setupTestStackForSuite(() => ({
    features: [createTenantHandoverFeature({ grantSecret: SECRET }), ...features],
    ...options,
  }));
  const targets = new Map<string, Target>(
    entities.map((entity) => [entity.name, { entity, table: buildEntityTable(entity) }]),
  );
  targets.set("fileRef", { entity: fileRefEntity, table: fileRefsTable });
  function targetOf(entityName: string) {
    const target = targets.get(entityName);
    if (!target) throw new Error(`no fixture entity ${entityName}`);
    return { entityName, ...target };
  }

  async function rowOf({ entity, id }: Row): Promise<Record<string, unknown> | undefined> {
    const [row] = await selectMany<Record<string, unknown>>(stack.db, targetOf(entity).table, {
      id,
    });
    return row;
  }

  return {
    stack,
    rowOf,
    change: ({ entity, id }: Row, changes: object, tenantId: string) =>
      updateRowViaEventStore(stack.db, targetOf(entity), { id }, { ...changes }, { tenantId }),

    /** Every tenant that holds one of the rows or an event of its history. */
    async homesOf(...rows: readonly Row[]): Promise<unknown[]> {
      const homes = new Set<unknown>();
      for (const row of rows) {
        const events = await selectMany<{ type: string; tenantId: string }>(
          stack.db,
          eventsTable,
          { aggregateId: row.id },
          { orderBy: { col: "id", direction: "asc" } },
        );
        if (events[0]?.type !== `${row.entity}.created`) throw new Error("history is incomplete");
        homes.add((await rowOf(row))?.["tenantId"]);
        for (const { tenantId } of events) homes.add(tenantId);
      }
      return [...homes];
    },

    newHandover() {
      const source = userOfNewTenant().tenantId;
      const claimant = userOfNewTenant(["User"]);
      const claimPayload = ({ entity: entityType, id: rowId }: Row) => {
        const grant = { entityType, rowId, sourceTenantId: source, ttlMinutes: 30, secret: SECRET };
        return { token: signTenantHandoverGrant(grant).token, entityType };
      };

      async function seed(entity: string, values: object): Promise<Row> {
        const id = crypto.randomUUID();
        const { table } = targetOf(entity);
        await seedRowViaEventStore(stack.db, table, { ...values, id, tenantId: source });
        return { entity, id };
      }
      return {
        source,
        claimant,
        destination: claimant.tenantId,
        claimPayload,
        seed,
        seedFile: (host: Row, storageKey = `${source}/${host.entity}/${host.id}/photo/x.jpg`) =>
          seed("fileRef", {
            storageKey,
            fileName: "photo.jpg",
            mimeType: "image/jpeg",
            size: 42,
            entityType: host.entity,
            entityId: host.id,
            fieldName: "photo",
          }),
        claim: (root: Row) => stack.http.writeOk<ClaimResult>(CLAIM, claimPayload(root), claimant),
        claimOutcome: async (payload: object, user: SessionUser = claimant) =>
          outcomeOf(await stack.http.write(CLAIM, payload, user)),
      };
    },
  };
}
