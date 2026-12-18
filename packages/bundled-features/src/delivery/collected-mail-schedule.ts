import type { DbConnection, TenantDb } from "@cosmicdrift/kumiko-framework/db";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import type { Registry, TenantId } from "@cosmicdrift/kumiko-framework/engine";
import { isValidIanaTimeZone } from "@cosmicdrift/kumiko-framework/time";
import type { ConfigResolver } from "@cosmicdrift/kumiko-types/config";
import type { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import type { TzContext } from "@cosmicdrift/kumiko-types/tz-context";
import { nextCollectionTime } from "./collected-mail.ts";
import { COLLECTED_MAIL_NOTIFICATION } from "./constants.ts";
import { deliveryAttemptsTable } from "./tables.ts";

// Same qualified key the job's ctx.tz reads; the tenant feature owns it.
const TENANT_TIMEZONE_KEY = "tenant:config:timezone";

// A tenant's zone as its own jobs see it: the config cascade of that tenant, else UTC.
async function zoneOfTenant(
  db: DbConnection | TenantDb,
  registry: Registry,
  configResolver: ConfigResolver | undefined,
  tenantId: TenantId,
  userId: string,
): Promise<string> {
  const keyDef = registry.getConfigKey(TENANT_TIMEZONE_KEY);
  if (configResolver === undefined || keyDef === undefined) return "UTC";
  const zone = await configResolver.get(TENANT_TIMEZONE_KEY, keyDef, tenantId, userId, db);
  return typeof zone === "string" && isValidIanaTimeZone(zone) ? zone : "UTC";
}

// The newest collected mail that went out to the person in any of their tenants, as an ISO instant.
async function lastCollectedMailAt(
  db: DbConnection | TenantDb,
  userId: string,
  tenantIds: readonly TenantId[],
): Promise<string | null> {
  const [newest] = await selectMany<{ createdAt: Temporal.Instant }>(
    db,
    deliveryAttemptsTable,
    {
      recipientId: userId,
      tenantId: [...tenantIds],
      notificationType: COLLECTED_MAIL_NOTIFICATION,
      status: "sent",
    },
    { fields: ["createdAt"], orderBy: { col: "createdAt", direction: "desc" }, limit: 1 },
  );
  return newest === undefined ? null : newest.createdAt.toString();
}

// The next collection time and the zone it is counted in, for each tenant of the person.
export async function collectedMailByTenant(args: {
  readonly db: DbConnection | TenantDb;
  readonly registry: Registry;
  readonly configResolver: ConfigResolver | undefined;
  readonly tz: TzContext;
  readonly currentTenantId: TenantId;
  readonly userId: string;
  readonly tenantIds: readonly TenantId[];
  readonly hours: readonly number[];
}) {
  const { db, registry, configResolver, tz, currentTenantId, userId, tenantIds, hours } = args;
  const now = tz.now();
  const zones = await Promise.all(
    tenantIds.map(
      async (tenantId) =>
        [
          tenantId,
          tenantId === currentTenantId
            ? tz.tenant
            : await zoneOfTenant(db, registry, configResolver, tenantId, userId),
        ] as const,
    ),
  );
  return {
    hours,
    lastAt: await lastCollectedMailAt(db, userId, tenantIds),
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
