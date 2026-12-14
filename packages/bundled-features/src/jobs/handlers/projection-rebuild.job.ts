// Single-run projection-rebuild worker (`jobs:job:projection-rebuild`); manually triggered, typically via enqueueProjectionRebuild to refill an emptied projection.

import type { DbConnection } from "@cosmicdrift/kumiko-framework/db";
import type { JobHandlerFn } from "@cosmicdrift/kumiko-framework/engine";
import { InternalError } from "@cosmicdrift/kumiko-framework/errors";
import { rebuildProjectionOrMultiStream } from "@cosmicdrift/kumiko-framework/migrations";
import * as z from "zod";
import { requireSystemDb } from "../../shared/index.ts";

export const projectionRebuildPayloadSchema = z.object({
  projection: z.string().min(1),
  // Quarantine mode: skip + dead-letter poison events instead of
  // failing the whole rebuild. Operator opt-in per run.
  skipApplyErrors: z.boolean().optional(),
});

export const projectionRebuildJob: JobHandlerFn = async (rawPayload, ctx): Promise<void> => {
  const { projection, skipApplyErrors } = projectionRebuildPayloadSchema.parse(rawPayload);
  const systemDb = requireSystemDb(ctx, "jobs:projection-rebuild");
  if (!ctx.registry) {
    throw new InternalError({
      message:
        "[jobs:projection-rebuild] ctx.registry missing — job context requires the registry.",
    });
  }
  // Global rebuild by design (streams every tenant's events) — acknowledgeCrossTenant
  // documents that instead of the previous implicit ctx.db cast.
  systemDb.acknowledgeCrossTenant("global projection rebuild");
  const db = systemDb.unsafeRaw("projection rebuild spans every tenant's rows") as DbConnection; // @cast-boundary db-operator — DbRunner narrows to DbConnection, jobs never run inside a DbTx
  const result = await rebuildProjectionOrMultiStream(projection, {
    db,
    registry: ctx.registry,
    ...(ctx.obs.meter && { meter: ctx.obs.meter }),
    ...(ctx.obs.log && { log: ctx.obs.log }),
    ...(ctx.services._escapeHatchAuditSink && {
      escapeHatchAuditSink: ctx.services._escapeHatchAuditSink,
    }),
    ...(skipApplyErrors === true && { errorPolicy: { skipApplyErrors: true } }),
  });
  ctx.obs.log?.info?.(
    `[jobs:projection-rebuild] rebuilt ${projection}: ${result.eventsProcessed} events` +
      `${result.eventsSkipped > 0 ? ` (${result.eventsSkipped} quarantined)` : ""} in ${result.durationMs}ms`,
  );
};
