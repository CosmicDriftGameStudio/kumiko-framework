import type {
  NotifyDispatched,
  NotifyFn,
  NotifyOptions,
  NotifyResult,
} from "@cosmicdrift/kumiko-types/handlers";
import { assertNotificationVariables } from "../engine/template-variables.ts";
import type { TenantId } from "../engine/types/identifiers.ts";
import type { Registry } from "../engine/types/index.ts";

import { AccessDeniedError, FrameworkReasons } from "../errors/index.ts";
import { parseJsonOrThrow } from "../utils/safe-json.ts";
import type { AfterCommitHook } from "./dispatcher-utils.ts";

type TenantBroadcastTarget = Extract<
  NonNullable<NotifyOptions["to"]>,
  { readonly tenant: TenantId }
>;

function isTenantBroadcast(to: NotifyOptions["to"]): to is TenantBroadcastTarget {
  return typeof to === "object" && to !== null && !Array.isArray(to) && "tenant" in to;
}

export function assertNotifyTargetsOwnTenant(options: NotifyOptions, tenantId: TenantId): void {
  const { to } = options;
  if (isTenantBroadcast(to) && to.tenant !== tenantId) {
    throw new AccessDeniedError({
      message: "ctx.notify can only broadcast to the caller's own tenant",
      details: { reason: FrameworkReasons.notifyForeignTenantBroadcast },
    });
  }
}

// Fail the write now: deferred, an empty role list would only fail in the after-commit log and reach nobody.
function assertTenantBroadcastRolesNotEmpty(options: NotifyOptions): void {
  const { to } = options;
  if (isTenantBroadcast(to) && to.roles !== undefined && to.roles.length === 0) {
    throw new Error(
      "Tenant broadcast (to: { tenant, roles }) needs at least one role; omit roles to reach every member",
    );
  }
}

// Temporal values, functions and class instances in `data` are not structured-cloneable; the
// job pipeline serializes them to JSON on enqueue anyway, so the JSON form is the faithful snapshot.
function snapshotNotifyOptions(options: NotifyOptions): NotifyOptions {
  try {
    return structuredClone(options);
  } catch {
    return parseJsonOrThrow<NotifyOptions>(JSON.stringify(options), "notify options snapshot");
  }
}

type DeferringNotifyDeps = {
  readonly registry: Pick<Registry, "getAllNotifications"> | undefined;
  readonly tenantId: TenantId;
  readonly notifyAfterCommit: NotifyFn;
  readonly notifyNow: NotifyFn;
  readonly scheduleAfterCommit: (hook: AfterCommitHook) => void;
};

// Without `immediate`, a notify inside a write transaction waits for the commit so a
// rolled-back write leaves no notification behind.
export function createDeferringNotify(deps: DeferringNotifyDeps): NotifyFn {
  const { registry, tenantId, notifyAfterCommit, notifyNow, scheduleAfterCommit } = deps;
  async function notifyDeferringUntilCommit(
    notificationType: string,
    options: NotifyOptions & { readonly immediate: true },
  ): Promise<NotifyDispatched>;
  async function notifyDeferringUntilCommit(
    notificationType: string,
    options: NotifyOptions,
  ): Promise<NotifyResult>;
  async function notifyDeferringUntilCommit(
    notificationType: string,
    options: NotifyOptions,
  ): Promise<NotifyResult> {
    assertNotifyTargetsOwnTenant(options, tenantId);
    assertTenantBroadcastRolesNotEmpty(options);
    // Fail the write now: after the commit the problem would only surface in the render job.
    if (registry) assertNotificationVariables(registry, notificationType, options.data);
    if (options.immediate === true) return notifyNow(notificationType, options);
    // The hook runs after the handler returned; a caller reusing `data` meanwhile must not change what is sent.
    const optionsAtCallTime = snapshotNotifyOptions(options);
    scheduleAfterCommit(async () => {
      await notifyAfterCommit(notificationType, optionsAtCallTime);
    });
    return { kind: "deferred" };
  }
  return notifyDeferringUntilCommit;
}
