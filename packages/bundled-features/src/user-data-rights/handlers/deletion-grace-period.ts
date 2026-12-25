import {
  addDurationSpec,
  type DurationSpec,
  type EffectiveComplianceProfile,
} from "@cosmicdrift/kumiko-framework/compliance";
import { type DbRunner, selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  createSystemUser,
  declareEscapeHatch,
  type HandlerContext,
} from "@cosmicdrift/kumiko-framework/engine";
import { UnprocessableError } from "@cosmicdrift/kumiko-framework/errors";
import { createFallbackLogger } from "@cosmicdrift/kumiko-framework/logging";
import { getTemporal } from "@cosmicdrift/kumiko-framework/time";
import { decryptStoredPii, resolveHandlerMailLocale } from "../../shared/index.ts";
import { tenantMembershipsTable } from "../../tenant/index.ts";
import { USER_STATUS, userTable } from "../../user/index.ts";
import { MIN_DELETION_GRACE_DAYS, signDeletionCancelToken } from "../deletion-token.ts";
import {
  type GdprMailDefaults,
  isGdprMailDeliveryAvailable,
  makeDefaultDeletionRequestedEmail,
} from "../lib/default-mailers.ts";
import { updateUserLifecycle } from "../lib/update-user-lifecycle.ts";
import type { SendDeletionRequestedEmailFn } from "./request-deletion.write.ts";
import { buildDeletionVerifyUrl } from "./request-deletion-by-email.write.ts";

const log = createFallbackLogger("user-data-rights");

type Instant = InstanceType<ReturnType<typeof getTemporal>["Instant"]>;

// Single trust-boundary cast for the compliance-profile lookup: the query
// handler's declared return type is EffectiveComplianceProfile, but queryAs
// only hands back unknown. Needs the calling handler's escapeHatch (system
// queryAs).
export async function resolveGracePeriod(
  ctx: HandlerContext,
  tenantId: string,
): Promise<DurationSpec> {
  declareEscapeHatch({
    grants: ["systemIdentity"],
    reason:
      "reads the tenant compliance profile via queryAs(SYSTEM, ...) to compute the grace period end; the calling user's own identity has no read access to that tenant-config projection",
  });
  const profile = (await ctx.dispatch.queryAs(
    createSystemUser(tenantId),
    "compliance-profiles:query:for-tenant",
    {},
  )) as EffectiveComplianceProfile; // @cast-boundary engine-payload
  return profile.profile.userRights.gracePeriod;
}

// Deletion hits the global user row, so no single tenant's profile may shorten the window:
// a TenantAdmin can set its own gracePeriod to 0 days via compliance-profiles set-profile.
export const MIN_DELETION_GRACE_PERIOD: DurationSpec = { days: MIN_DELETION_GRACE_DAYS };

// Symmetric ceiling: one tenant's profile must not postpone a global deletion indefinitely.
export const MAX_DELETION_GRACE_PERIOD: DurationSpec = { days: 90 };

function durationSpecMs(spec: DurationSpec): number {
  return "days" in spec ? spec.days * 24 * 60 * 60 * 1000 : spec.hours * 60 * 60 * 1000;
}

function clampToDeletionBounds(spec: DurationSpec): DurationSpec {
  if (durationSpecMs(spec) < durationSpecMs(MIN_DELETION_GRACE_PERIOD)) {
    return MIN_DELETION_GRACE_PERIOD;
  }
  if (durationSpecMs(spec) > durationSpecMs(MAX_DELETION_GRACE_PERIOD)) {
    return MAX_DELETION_GRACE_PERIOD;
  }
  return spec;
}

// Longest grace period over every tenant the user belongs to, clamped to [floor, ceiling].
// Falls back to the calling tenant for a user without memberships.
export async function resolveDeletionGracePeriod(
  ctx: HandlerContext,
  userId: string,
  callerTenantId: string,
  runner: DbRunner,
): Promise<DurationSpec> {
  const memberships = await selectMany<{ tenantId: string }>(runner, tenantMembershipsTable, {
    userId,
  });
  const tenantIds = [...new Set(memberships.map((m) => m.tenantId))];
  if (tenantIds.length === 0) tenantIds.push(callerTenantId);

  const specs = await Promise.all(tenantIds.map((tenantId) => resolveGracePeriod(ctx, tenantId)));
  return specs
    .map(clampToDeletionBounds)
    .reduce(
      (longest, spec) => (durationSpecMs(spec) > durationSpecMs(longest) ? spec : longest),
      MIN_DELETION_GRACE_PERIOD,
    );
}

export type StartGracePeriodResult =
  | {
      readonly ok: true;
      readonly gracePeriodEnd: Instant;
      readonly userEmail: string;
      readonly userLocale: string | null;
      readonly userTimeZone: string | null;
    }
  | { readonly ok: false; readonly error: UnprocessableError };

// Flips an active user to DeletionRequested and sets gracePeriodEnd from the
// caller-supplied grace period. Shared between the authenticated
// request-deletion path (event.user) and the anonymous confirm-by-token path
// (userId from a verified token) — one source for the grace-period logic.
//
// The user row is tenant-agnostic (account-wide deletion), so it is read via
// ctx.db.global(userTable); only the grace period duration is tenant-configured.
// That read only supplies email/locale for the caller's notification — it is
// NOT the transition's guard. The guard is `expect: { status: Active }` on
// the lifecycle write itself: the executor re-checks it against a
// fresh row right before writing, so a concurrent caller that already moved
// the user off Active is rejected even though this read saw Active.
//
// `additionalExpect` lets a caller fold its own precondition into the SAME
// atomic write — the confirm-by-token path uses it to spend a row-bound
// grant's anchor (pendingDeletionRequestId) in the same statement that flips
// status, per shared/row-bound-grant.ts's "write in the same statement that
// spends the anchor" contract. The write also always clears
// pendingDeletionRequestId: a request-by-email token is meant for one
// confirm only, and leaving the id in place would let it re-arm later if
// something ever moves the user back to Active without going through
// cancel-deletion's explicit null (restrict/lift-restriction can't today,
// since status is a single field and Restricted/DeletionRequested are
// mutually exclusive — but nulling it here doesn't depend on that staying
// true). No-op for the authenticated request-deletion path, which never set
// a pendingDeletionRequestId to begin with.
//
// `resolveGracePeriodSpec` and `lifecycleRunner` are supplied by the caller:
// both require an escalation (reading the tenant compliance profile,
// appending to the SYSTEM_TENANT_ID user stream) that only the declaring
// handler's escapeHatch covers. The grace period is a lazy provider so the
// privileged compliance-profile query only runs for a user that is still
// Active, not for replayed tokens or already-requested deletions.
export async function startDeletionGracePeriod(
  ctx: HandlerContext,
  userId: string,
  resolveGracePeriodSpec: () => Promise<DurationSpec>,
  lifecycleRunner: DbRunner,
  additionalExpect?: Readonly<Record<string, string | number | boolean | null>>,
): Promise<StartGracePeriodResult> {
  const userRow = await ctx.db.global(userTable).fetchOne<{
    status: string;
    email: string;
    locale: string | null;
    timezone: string | null;
  }>({ id: userId });
  if (!userRow) {
    return {
      ok: false,
      error: new UnprocessableError("user_not_found", {
        details: { userId },
      }),
    };
  }

  if (userRow["status"] !== USER_STATUS.Active) {
    return {
      ok: false,
      error: new UnprocessableError("user_not_in_active_state", {
        details: { currentStatus: userRow["status"] },
      }),
    };
  }

  const T = getTemporal();
  const gracePeriodEnd = addDurationSpec(T.Now.instant(), await resolveGracePeriodSpec());

  const { applied } = await updateUserLifecycle(
    lifecycleRunner,
    userId,
    { status: USER_STATUS.DeletionRequested, gracePeriodEnd, pendingDeletionRequestId: null },
    { expect: { status: USER_STATUS.Active, ...additionalExpect } },
  );
  if (!applied) {
    // userRow predates the write, so its status is stale for the concurrent loser.
    const currentRow = await ctx.db.global(userTable).fetchOne<{ status: string }>({ id: userId });
    return {
      ok: false,
      error: new UnprocessableError("user_not_in_active_state", {
        details: { currentStatus: currentRow?.["status"] ?? userRow["status"] },
      }),
    };
  }

  return {
    ok: true,
    gracePeriodEnd,
    userEmail: userRow["email"]
      ? await decryptStoredPii(userRow["email"], "email", "user-data-rights:grace-period")
      : "",
    userLocale: userRow["locale"] ?? null,
    userTimeZone: userRow["timezone"] ?? null,
  };
}

export type DeletionRequestedMailOptions = {
  readonly sendDeletionRequestedEmail?: SendDeletionRequestedEmailFn;
  readonly mailDefaults?: GdprMailDefaults;
  /** Base URL of the screen that cancels via token; the mail links there. */
  readonly deletionCancelUrl?: string;
  readonly deletionTokenSecret?: string;
};

// Best-effort: a send failure must not undo the status flip, the user's action
// is complete once the row is updated. The app callback wins; otherwise the
// default mail goes through ctx.notify, and without delivery there is no mail.
export async function sendDeletionRequestedNotification(
  ctx: HandlerContext,
  opts: DeletionRequestedMailOptions,
  args: {
    readonly userId: string;
    readonly userEmail: string;
    readonly userLocale: string | null;
    readonly userTimeZone?: string | null;
    readonly tenantId: string;
    readonly gracePeriodEnd: Instant;
  },
  logLabel: string,
): Promise<void> {
  const send =
    opts.sendDeletionRequestedEmail ??
    (ctx.notify !== undefined && opts.mailDefaults && isGdprMailDeliveryAvailable(ctx.registry)
      ? makeDefaultDeletionRequestedEmail(ctx.notify, {
          ...opts.mailDefaults,
          locale: resolveHandlerMailLocale(ctx, opts.mailDefaults.locale),
        })
      : undefined);
  if (!send || args.userEmail.length === 0) return;

  // A deletionRequested account cannot sign in, so the mail carries the way back.
  const cancelUrl =
    opts.deletionCancelUrl !== undefined && opts.deletionTokenSecret
      ? buildDeletionVerifyUrl(
          opts.deletionCancelUrl,
          signDeletionCancelToken(args.userId, args.gracePeriodEnd, opts.deletionTokenSecret).token,
        )
      : undefined;

  try {
    await send({
      userId: args.userId,
      userEmail: args.userEmail,
      userLocale: args.userLocale,
      userTimeZone: args.userTimeZone ?? ctx.tz.tenant,
      tenantId: args.tenantId,
      gracePeriodEnd: args.gracePeriodEnd.toString(),
      ...(cancelUrl !== undefined && { cancelUrl }),
    });
  } catch (err) {
    log.warn("sendDeletionRequestedEmail failed", {
      handler: logLabel,
      userId: args.userId,
      tenantId: args.tenantId,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

export type ArmDeletionResult =
  | { readonly ok: true; readonly gracePeriodEnd: Instant }
  | { readonly ok: false; readonly error: UnprocessableError };

// Self-service and admin-for-user deletion share this: arm the grace period for `userId`, then
// mail that user (never the actor) the confirmation with the cancel link. `tenantId` is the
// acting session's tenant; it only seeds the grace-period lookup for a user without memberships
// and the mail's tenant context. The calling handler must declare the systemIdentity and
// unsafeRaw escapeHatch.
export async function armDeletion(
  ctx: HandlerContext,
  args: { readonly userId: string; readonly tenantId: string },
): Promise<StartGracePeriodResult> {
  const runner = ctx.db.unsafeRawAllTenants();
  return startDeletionGracePeriod(
    ctx,
    args.userId,
    () => resolveDeletionGracePeriod(ctx, args.userId, args.tenantId, runner),
    runner,
  );
}

export async function notifyDeletionArmed(
  ctx: HandlerContext,
  opts: DeletionRequestedMailOptions,
  args: { readonly userId: string; readonly tenantId: string; readonly logLabel: string },
  armed: Extract<StartGracePeriodResult, { ok: true }>,
): Promise<void> {
  await sendDeletionRequestedNotification(
    ctx,
    opts,
    {
      userId: args.userId,
      userEmail: armed.userEmail,
      userLocale: armed.userLocale,
      userTimeZone: armed.userTimeZone,
      tenantId: args.tenantId,
      gracePeriodEnd: armed.gracePeriodEnd,
    },
    args.logLabel,
  );
}

export async function armDeletionAndNotify(
  ctx: HandlerContext,
  opts: DeletionRequestedMailOptions,
  args: { readonly userId: string; readonly tenantId: string; readonly logLabel: string },
): Promise<ArmDeletionResult> {
  const res = await armDeletion(ctx, args);
  if (!res.ok) return res;
  await notifyDeletionArmed(ctx, opts, args, res);
  return { ok: true, gracePeriodEnd: res.gracePeriodEnd };
}
