import type { TenantDb } from "@cosmicdrift/kumiko-framework/db";
import {
  createEntity,
  createEntityExecutor,
  createSelectField,
  createTextField,
  createTimestampField,
  type EntityId,
  type SessionUser,
} from "@cosmicdrift/kumiko-framework/engine";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import {
  CLAIM_ENTITY_NAME,
  CLAIM_HISTORY_LIMIT,
  CLAIM_LOCK_NAMESPACE,
  CLAIM_SOURCE_VALUES,
  CLAIM_STATUS_VALUES,
  type ClaimStatus,
  ClaimStatuses,
  PLACEMENT_NAME_MAX_LENGTH,
  type RejectionReasons,
  SUBJECT_MAX_LENGTH,
  TRANSACTION_UNIQUE_CONSTRAINT,
} from "./constants.ts";

const systemIdentifier = { personal: false, reason: "is_system_identifier" } as const;

export const adRewardClaimEntity = createEntity({
  name: CLAIM_ENTITY_NAME,
  description:
    "One rewarded-ad claim of a user on a placement, optionally for a subject (the target the reward is for, e.g. a season). It starts open, becomes confirmed when AdMob's signed callback for its id arrives (or at once when the app says the user needs no video) and is rejected when it expires first. Limit and cooldown of a placement are counted from these rows.",
  fields: {
    userId: createTextField({ required: true, personal: "ref" }),
    placement: createTextField({
      ...systemIdentifier,
      required: true,
      maxLength: PLACEMENT_NAME_MAX_LENGTH,
    }),
    subject: createTextField({
      personal: false,
      reason: "is_business_data",
      maxLength: SUBJECT_MAX_LENGTH,
    }),
    status: createSelectField({ options: CLAIM_STATUS_VALUES, required: true }),
    source: createSelectField({ options: CLAIM_SOURCE_VALUES }),
    startedAt: createTimestampField({ required: true }),
    resolvedAt: createTimestampField(),
    transactionId: createTextField(systemIdentifier),
    rejectionReason: createTextField({
      personal: false,
      reason: "is_business_data",
    }),
  },
  indexes: [
    {
      name: TRANSACTION_UNIQUE_CONSTRAINT,
      columns: ["tenantId", "transactionId"],
      unique: true,
    },
    {
      name: "ad_reward_claim_user_placement_started",
      columns: ["tenantId", "userId", "placement", "startedAt"],
    },
  ],
});

export const { executor: adRewardClaimExecutor } = createEntityExecutor(adRewardClaimEntity);

// Executor reads also return system-tenant rows; a claim only ever counts in its own tenant.
export const ownTenant = (db: TenantDb) =>
  ({ field: "tenantId", op: "eq", value: db.tenantId }) as const;

export async function findOwnClaim(id: EntityId, user: SessionUser, db: TenantDb) {
  const claim = await adRewardClaimExecutor.detail({ id }, user, db);
  return claim?.["tenantId"] === db.tenantId ? claim : null;
}

/** Rejects the user's claim if it is still open; undefined when it is not. */
export async function rejectOpenClaim(input: {
  readonly id: EntityId;
  readonly user: SessionUser;
  readonly db: TenantDb;
  readonly reason: (typeof RejectionReasons)[keyof typeof RejectionReasons];
  readonly resolvedAt: Temporal.Instant;
}) {
  const { id, user, db, reason, resolvedAt } = input;
  // Same lock as confirm-claim (which never takes the user:placement lock, so no cycle): a late
  // callback for this claim either finished before we re-read it or waits for us.
  await db.advisoryXactLock(CLAIM_LOCK_NAMESPACE, String(id));
  const claim = await findOwnClaim(id, user, db);
  if (claim === null || claim.userId !== user.id || claim.status !== ClaimStatuses.open) {
    return undefined;
  }
  return adRewardClaimExecutor.update(
    {
      id: claim.id,
      version: claim.version,
      changes: { status: ClaimStatuses.rejected, rejectionReason: reason, resolvedAt },
    },
    user,
    db,
  );
}

/** A user's claims of one placement in one status, started at `sinceMs` or later. */
export function listOwnClaims(input: {
  readonly db: TenantDb;
  readonly user: SessionUser;
  readonly userId: string;
  readonly placement: string;
  readonly status: ClaimStatus;
  readonly sinceMs: number;
  readonly subject?: string | undefined;
}) {
  const { db, user, userId, placement, status, sinceMs, subject } = input;
  return adRewardClaimExecutor.list(
    {
      filters: [
        ownTenant(db),
        { field: "userId", op: "eq", value: userId },
        { field: "placement", op: "eq", value: placement },
        ...(subject === undefined ? [] : [{ field: "subject", op: "eq" as const, value: subject }]),
        { field: "status", op: "eq", value: status },
        {
          field: "startedAt",
          op: "gte",
          value: Temporal.Instant.fromEpochMilliseconds(sinceMs),
        },
      ],
      limit: CLAIM_HISTORY_LIMIT,
    },
    user,
    db,
  );
}

export function claimStartsMs(
  ...pages: readonly { rows: readonly { startedAt: Temporal.Instant }[] }[]
): number[] {
  return pages.flatMap((page) => page.rows.map((claim) => claim.startedAt.epochMilliseconds));
}
