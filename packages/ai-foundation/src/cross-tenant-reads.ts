import { InternalError } from "@cosmicdrift/kumiko-framework/errors";
import type { CrossTenantReads } from "@cosmicdrift/kumiko-types/tenant-db-types";

export function requireCrossTenantReads(ctx: {
  readonly crossTenantReads?: CrossTenantReads | undefined;
}): CrossTenantReads {
  if (!ctx.crossTenantReads) {
    throw new InternalError({
      message: "ctx.crossTenantReads is not available in this handler context",
    });
  }
  return ctx.crossTenantReads;
}
