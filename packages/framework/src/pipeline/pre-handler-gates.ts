import type { WriteHandlerDef } from "@cosmicdrift/kumiko-types/handlers";
import type { DbRow } from "../db/connection.ts";
import { hasAccess } from "../engine/access.ts";
import { tenantOverrideDenied } from "../engine/cross-tenant.ts";
import { checkWriteFieldRoles } from "../engine/field-access.ts";
import type { SessionUser } from "../engine/types/index.ts";

import { runValidation } from "../engine/validation.ts";
import {
  AccessDeniedError,
  FrameworkReasons,
  InternalError,
  isKumikoError,
  ValidationError,
  validationErrorFromZod,
  type WriteFailure,
  writeFailure,
} from "../errors/index.ts";
import type { DispatchContext } from "./dispatch-context.ts";
import { checkFeatureEnabled } from "./feature-gate.ts";
import { handlerAccessError } from "./handler-access-error.ts";
import { enforcePayloadRateLimits, enforceRateLimit } from "./handler-rate-limits.ts";

// "charge" is the first pass of a command and bills rate-limit buckets. "recheck" repeats the same
// gates inside the transaction against the state the handler will see, without billing again.
export type PreHandlerGateMode = "charge" | "recheck";

export type PreHandlerGateResult =
  { readonly isSuccess: true; readonly payload: unknown } | WriteFailure;

// The command under check; travels through every gate unchanged.
type GatedCommand = {
  readonly ctx: DispatchContext;
  readonly handler: WriteHandlerDef;
  readonly type: string;
  readonly user: SessionUser;
  readonly mode: PreHandlerGateMode;
};

async function rejectDisabledFeature({
  ctx,
  handler,
  type,
  user,
}: GatedCommand): Promise<WriteFailure | undefined> {
  // skip: a revocation only removes access, so a switched-off feature must not block it
  if (handler.runsWhenFeatureOff) return undefined;
  const disabledErr = await checkFeatureEnabled(ctx, type, user.tenantId);
  return disabledErr ? writeFailure(disabledErr) : undefined;
}

async function asWriteFailure(enforce: () => Promise<void>): Promise<WriteFailure | undefined> {
  try {
    await enforce();
  } catch (e) {
    if (isKumikoError(e)) return writeFailure(e);
    throw e;
  }
  return undefined;
}

function rejectRateLimited(
  { ctx, handler, type, user }: GatedCommand,
  resolveCostOverride?: () => number,
): Promise<WriteFailure | undefined> {
  return asWriteFailure(() =>
    enforceRateLimit(ctx, {
      handlerName: type,
      user,
      rateLimit: handler.rateLimit,
      isSystemScope: ctx.registry.isHandlerSystemScoped(type),
      cost: resolveCostOverride?.(),
    }),
  );
}

function normalizeRateLimitCost(handlerName: string, cost: number): number {
  if (!Number.isFinite(cost)) {
    throw new InternalError({
      message: `Handler "${handlerName}" rateLimitCost returned ${cost}; expected a finite number.`,
    });
  }
  return Math.max(1, Math.ceil(cost));
}

function rejectPayloadRateLimited(
  { ctx, handler, type, user }: GatedCommand,
  payload: unknown,
): Promise<WriteFailure | undefined> {
  return asWriteFailure(() =>
    enforcePayloadRateLimits(ctx, {
      handlerName: type,
      user,
      limits: handler.additionalRateLimits,
      payload,
    }),
  );
}

function rejectInvalidByHooks(
  ctx: DispatchContext,
  type: string,
  payload: unknown,
): WriteFailure | undefined {
  const hookErrors = runValidation(ctx.registry, type, payload as DbRow); // @cast-boundary engine-payload
  if (!hookErrors) return undefined;
  return writeFailure(
    new ValidationError({
      fields: hookErrors.map((e) => ({
        path: e.field,
        code: e.error,
        i18nKey: `errors.validation.${e.error}`,
      })),
    }),
  );
}

// Role-only gate; ownership-level row matching runs later in the executor where oldRow is loaded,
// so updates with partial changes still pass here and get their full evaluation at save time.
function rejectDeniedFieldRoles(
  { ctx, type, user }: GatedCommand,
  payload: unknown,
): WriteFailure | undefined {
  const { registry } = ctx;
  const entityName = registry.getHandlerEntity(type);
  const entity = entityName ? registry.getEntity(entityName) : undefined;
  if (!entity) return undefined;
  const fieldsToCheck = (payload as DbRow)["changes"] as Record<string, unknown> | undefined; // @cast-boundary engine-payload
  const writePayload = fieldsToCheck ?? (payload as DbRow); // @cast-boundary engine-payload
  const deniedField = checkWriteFieldRoles(entity, writePayload, user);
  if (!deniedField) return undefined;
  return writeFailure(
    new AccessDeniedError({
      message: `field access denied: ${deniedField}`,
      i18nKey: "errors.access.fieldDenied",
      details: {
        reason: FrameworkReasons.fieldAccessDenied,
        field: deniedField,
        handler: type,
      },
    }),
  );
}

async function rejectBeforeParse(command: GatedCommand): Promise<WriteFailure | undefined> {
  const { handler, type, user, mode } = command;
  const disabled = await rejectDisabledFeature(command);
  if (disabled) return disabled;
  if (mode === "charge" && !handler.rateLimitCost) {
    const rateLimited = await rejectRateLimited(command);
    if (rateLimited) return rateLimited;
  }
  // Default-deny: boot validation refuses handlers without an access rule, so this only guards
  // against a handler injected at runtime.
  if (!hasAccess(user, handler.access)) return writeFailure(handlerAccessError(user, type));
  return undefined;
}

async function rejectOverRateLimits(
  command: GatedCommand,
  payload: unknown,
): Promise<WriteFailure | undefined> {
  const { type } = command;
  const { rateLimitCost } = command.handler;
  if (rateLimitCost) {
    // Cost comes from the validated payload, so this bucket is billed after the parse instead of before it.
    const rateLimited = await rejectRateLimited(command, () =>
      normalizeRateLimitCost(type, rateLimitCost(payload)),
    );
    if (rateLimited) return rateLimited;
  }
  return rejectPayloadRateLimited(command, payload);
}

async function rejectAfterParse(
  command: GatedCommand,
  payload: unknown,
): Promise<WriteFailure | undefined> {
  const { ctx, type, user, mode } = command;
  const overrideDenied = tenantOverrideDenied(user, payload);
  if (overrideDenied) return writeFailure(overrideDenied);
  if (mode === "charge") {
    const rateLimited = await rejectOverRateLimits(command, payload);
    if (rateLimited) return rateLimited;
  }
  return rejectInvalidByHooks(ctx, type, payload) ?? rejectDeniedFieldRoles(command, payload);
}

// Every check that runs before a write handler may do work, in dispatch order. A handler that
// reserves capacity must only reserve for callers who passed all of them.
export async function runPreHandlerGates(
  ctx: DispatchContext,
  handler: WriteHandlerDef,
  type: string,
  rawPayload: unknown,
  user: SessionUser,
  mode: PreHandlerGateMode,
): Promise<PreHandlerGateResult> {
  const command: GatedCommand = { ctx, handler, type, user, mode };
  const beforeParse = await rejectBeforeParse(command);
  if (beforeParse) return beforeParse;
  const parsed = handler.schema.safeParse(rawPayload);
  if (!parsed.success) return writeFailure(validationErrorFromZod(parsed.error));
  const afterParse = await rejectAfterParse(command, parsed.data);
  if (afterParse) return afterParse;
  return { isSuccess: true, payload: parsed.data };
}
