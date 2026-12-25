import { createConfigAccessor } from "@cosmicdrift/kumiko-bundled-features/config";
import {
  createSystemUser,
  type JobContext,
  type ProbeContext,
} from "@cosmicdrift/kumiko-framework/engine";
import type { OperatorConfigCtx } from "../connections/standard-model-lock.ts";

// A probe has no handler context; the connection reads need only these members, so they are
// assembled from what the probe runner hands over. Without a config resolver `config` stays absent
// and the settings reads report the missing config-feature themselves.
export function connectionCtxOf(ctx: ProbeContext): OperatorConfigCtx {
  const { configResolver } = ctx.services;
  const systemUser = createSystemUser(ctx.tenantId);
  return {
    db: ctx.db,
    registry: ctx.registry,
    services: ctx.services,
    obs: ctx.obs,
    systemUser,
    ...(configResolver && {
      config: createConfigAccessor(
        ctx.registry,
        configResolver,
        ctx.tenantId,
        systemUser.id,
        ctx.db,
        ctx.services.secrets,
      ),
    }),
  };
}

function notInProbe(): never {
  throw new Error("ai-foundation: probes read and call providers only; this job member is absent");
}

// The provider factory takes a job context; members its path never touches throw instead of faking.
// No systemDb, so metering stays pinned to ctx.db's tenant and books under its system user.
export function providerCtxOf(ctx: ProbeContext): JobContext {
  const { config } = connectionCtxOf(ctx);
  return {
    db: ctx.db,
    registry: ctx.registry,
    services: ctx.services,
    obs: ctx.obs,
    tz: ctx.tz,
    systemUser: createSystemUser(ctx.tenantId),
    ...(config !== undefined && { config }),
    triggeredBy: { id: ctx.triggeredByUserId, tenantId: ctx.tenantId },
    attempt: 1,
    finalAttempt: true,
    canDefer: false,
    defer: notInProbe,
    events: { append: notInProbe, load: notInProbe },
    dispatch: {
      query: notInProbe,
      write: notInProbe,
      writeAs: notInProbe,
      queryAs: notInProbe,
      queryAsMember: notInProbe,
    },
    lifecycle: {},
  };
}
