import type { DbConnection, TenantDb } from "@cosmicdrift/kumiko-framework/db";
import type { Registry, TenantId } from "@cosmicdrift/kumiko-framework/engine";
import { isValidIanaTimeZone } from "@cosmicdrift/kumiko-framework/time";
import type { TzContext } from "@cosmicdrift/kumiko-types/tz-context";
import { readStoredTextOfFormerKey } from "../config/index.ts";
import { nextCollectionTime } from "./collected-mail.ts";

// Same qualified key the job's ctx.tz reads; the tenant feature owns it.
const TENANT_TIMEZONE_KEY = "tenant:config:timezone";

// A tenant's zone as its own jobs see it: stored value, else the registered default, else UTC.
async function zoneOfTenant(
  db: DbConnection | TenantDb,
  registry: Registry,
  tenantId: TenantId,
  userId: string,
): Promise<string> {
  const stored = await readStoredTextOfFormerKey(db, TENANT_TIMEZONE_KEY, tenantId, userId);
  const zone = stored ?? registry.getConfigKey(TENANT_TIMEZONE_KEY)?.default;
  return typeof zone === "string" && isValidIanaTimeZone(zone) ? zone : "UTC";
}

// The next collection time and the zone it is counted in, for each tenant of the person.
export async function collectedMailByTenant(args: {
  readonly db: DbConnection | TenantDb;
  readonly registry: Registry;
  readonly tz: TzContext;
  readonly currentTenantId: TenantId;
  readonly userId: string;
  readonly tenantIds: readonly TenantId[];
  readonly hours: readonly number[];
}) {
  const { db, registry, tz, currentTenantId, userId, tenantIds, hours } = args;
  const now = tz.now();
  const zones = await Promise.all(
    tenantIds.map(
      async (tenantId) =>
        [
          tenantId,
          tenantId === currentTenantId
            ? tz.tenant
            : await zoneOfTenant(db, registry, tenantId, userId),
        ] as const,
    ),
  );
  return {
    hours,
    nextAtByTenant: Object.fromEntries(
      zones.map(([tenantId, zone]) => [
        tenantId,
        nextCollectionTime(now.toZonedDateTimeISO(zone), hours).toString(),
      ]),
    ),
    timeZoneByTenant: Object.fromEntries(zones),
  };
}

export function collectedMailOfCurrentTenant(tz: TzContext, hours: readonly number[]) {
  return {
    hours,
    nextAt: nextCollectionTime(tz.nowIn(tz.tenant), hours).toString(),
    timeZone: tz.tenant,
  };
}
