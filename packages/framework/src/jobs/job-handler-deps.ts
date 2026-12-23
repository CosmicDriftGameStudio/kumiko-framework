import type { ConfigAccessor } from "@cosmicdrift/kumiko-types/config";
import { errorMessageOf } from "@cosmicdrift/kumiko-types/type-guards";
import type { TzContext } from "@cosmicdrift/kumiko-types/tz-context";
import type { ConnectionTenantDb } from "../db/tenant-db.ts";
import type { AppContext } from "../engine/types/index.ts";
import { InternalError } from "../errors/index.ts";
import { scrubLogText } from "../logging/index.ts";
import type { Logger } from "../logging/types.ts";
import { TENANT_TIMEZONE_CONFIG_KEY } from "../pipeline/tenant-timezone-config-key.ts";
import { createTzContext, isValidIanaTimeZone } from "../time/index.ts";

// A job that never reads ctx.tz must not fail because the tenant config read did.
async function readTenantTimezoneOrUndefined(
  config: ConfigAccessor | undefined,
  logger: Pick<Logger, "warn">,
): Promise<unknown> {
  if (!config) return undefined;
  try {
    return await config(TENANT_TIMEZONE_CONFIG_KEY);
  } catch (err) {
    logger.warn("tenant timezone config read failed, falling back to UTC", {
      error: scrubLogText(errorMessageOf(err)),
    });
    return undefined;
  }
}

export async function resolveJobTz(
  config: ConfigAccessor | undefined,
  context: Pick<AppContext, "geoTzProvider" | "clock">,
  logger: Pick<Logger, "warn">,
): Promise<TzContext> {
  const tenantTz = await readTenantTimezoneOrUndefined(config, logger);
  return createTzContext({
    ...(context.geoTzProvider !== undefined && { geoTz: context.geoTzProvider }),
    ...(context.clock !== undefined && { clock: context.clock }),
    tenant: typeof tenantTz === "string" && isValidIanaTimeZone(tenantTz) ? tenantTz : "UTC",
  });
}

// Jobs that never touch ctx.db run fine on a runner built without one; a job
// that does gets a named error instead of a bare TypeError on undefined.
export function missingDbProxy(jobName: string): ConnectionTenantDb {
  // @cast-boundary db-operator — every access throws, so no TenantDb member is ever returned
  return new Proxy({} as ConnectionTenantDb, {
    // guard:dup-ok a throw-only proxy trap; the message is its whole content
    get() {
      throw new InternalError({
        message: `[jobs] job runner constructed without a db connection — ctx.db is unavailable for "${jobName}"`,
      });
    },
  });
}
