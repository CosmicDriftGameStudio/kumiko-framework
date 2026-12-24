import type { DbRunner } from "../db/connection.ts";
import type { TenantId } from "./types/identifiers.ts";
import type { Registry } from "./types/index.ts";

/** `referenceField` null means the entity's retention cannot date any row: all of its rows stay. */
export type BlockDeleteWindow = {
  readonly referenceField: string | null;
  readonly cutoff: Temporal.Instant;
};

export type RetentionHoldPlugin = {
  /** Per blockDelete entity of the tenant: only rows with referenceField < cutoff may go. */
  readonly blockDeleteWindowsOfTenant: (args: {
    readonly db: DbRunner;
    readonly registry: Registry;
    readonly tenantId: TenantId;
    readonly now: Temporal.Instant;
  }) => Promise<ReadonlyMap<string, BlockDeleteWindow>>;
};

export function isRetentionHoldPlugin(value: unknown): value is RetentionHoldPlugin {
  return (
    typeof value === "object" &&
    value !== null &&
    "blockDeleteWindowsOfTenant" in value &&
    typeof value.blockDeleteWindowsOfTenant === "function"
  );
}
