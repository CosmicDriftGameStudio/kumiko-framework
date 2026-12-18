// Race-safe upsert for notification-preferences. Pre-ES this was a single
// `onConflictDoUpdate` statement on the preferences table; post-ES we go
// through the event-store executor, which doesn't offer a built-in upsert.
// Splitting into lookup + create|update re-opens the race window for
// concurrent requests — typical case: a user clicks the same "unsubscribe"
// email link three times in a second.
//
// The fix: the aggregate id is deterministic (tenant+user+type+channel), so
// concurrent first-time clicks collide at the event-store append itself
// (expectedVersion 0, confined to a savepoint) instead of racing past two
// independent creates and leaving an orphaned `created` event behind. The
// loser's create() comes back as a `version_conflict` failure; re-lookup and
// fall through to update, or no-op if the winner already set the target
// `enabled` state.

import {
  createEventStoreExecutor,
  fetchOne,
  type TenantDb,
} from "@cosmicdrift/kumiko-framework/db";
import type { SessionUser, TenantId, WriteResult } from "@cosmicdrift/kumiko-framework/engine";
import { VERSION_CONFLICT_CODE } from "@cosmicdrift/kumiko-framework/errors";
import { generateDeterministicId } from "@cosmicdrift/kumiko-framework/utils";
import { notificationPreferenceEntity, notificationPreferencesTable } from "./tables.ts";

const executor = createEventStoreExecutor(
  notificationPreferencesTable,
  notificationPreferenceEntity,
  { entityName: "notification-preference" },
);

// Concrete lookup result shape containing only the fields needed by the upsert update path. Avoids
// `row["x"] as T` index-access casts; the generic parameter on fetchOne centralizes the cast in the
// helper (`db-row-boundary`) instead of repeating it at each call site.
type PreferenceLookupRow = {
  readonly id: string;
  readonly version: number;
  readonly enabled: boolean;
  readonly onlyUnread: boolean;
  readonly collected: boolean;
  readonly followsDefault: boolean;
};

async function lookup(
  db: TenantDb,
  tenantId: TenantId,
  userId: string,
  notificationType: string,
  channel: string,
): Promise<PreferenceLookupRow | undefined> {
  return fetchOne<PreferenceLookupRow>(db, notificationPreferencesTable, {
    tenantId,
    userId,
    notificationType,
    channel,
  });
}

export type PreferenceKey = {
  readonly tenantId: TenantId;
  readonly userId: string;
  readonly notificationType: string;
  readonly channel: string;
};

export type UpsertPreferenceInput = PreferenceKey & {
  readonly enabled: boolean;
  // Only meaningful together with enabled; absent means false.
  readonly onlyUnread?: boolean;
  // Mail only in the collected mail; absent means false.
  readonly collected?: boolean;
};

// One row per (tenant, user, type, channel): folding the tuple into the
// aggregate id means two concurrent first-time clicks collide on the same
// stream at append instead of racing two independent creates.
function preferenceAggregateId(
  tenantId: TenantId,
  userId: string,
  notificationType: string,
  channel: string,
): string {
  return generateDeterministicId(
    "delivery:notification-preference",
    `${tenantId}|${userId}|${notificationType}|${channel}`,
  );
}

function changesOf(input: UpsertPreferenceInput) {
  return {
    enabled: input.enabled,
    onlyUnread: input.onlyUnread ?? false,
    collected: input.collected ?? false,
    followsDefault: false,
  };
}

function isUnchanged(existing: PreferenceLookupRow, input: UpsertPreferenceInput): boolean {
  return (
    !existing.followsDefault &&
    existing.enabled === input.enabled &&
    existing.onlyUnread === (input.onlyUnread ?? false) &&
    existing.collected === (input.collected ?? false)
  );
}

/**
 * Idempotent "set-this-preference-to-enabled-state" against the preferences
 * aggregate stream. Emits either `.created` (first time) or `.updated`
 * (subsequent) and converges a concurrent create-race onto the winner's row.
 */
export async function upsertPreference(
  db: TenantDb,
  actor: SessionUser,
  input: UpsertPreferenceInput,
): Promise<WriteResult<UpsertPreferenceInput>> {
  const existing = await lookup(
    db,
    input.tenantId,
    input.userId,
    input.notificationType,
    input.channel,
  );

  if (existing) {
    if (isUnchanged(existing, input)) return { isSuccess: true, data: input };
    const result = await executor.update(
      {
        id: existing.id,
        version: existing.version,
        changes: changesOf(input),
      },
      actor,
      db,
    );
    if (!result.isSuccess) return result;
    return { isSuccess: true, data: input };
  }

  const id = preferenceAggregateId(
    input.tenantId,
    input.userId,
    input.notificationType,
    input.channel,
  );
  const created = await executor.create(
    {
      id,
      userId: input.userId,
      notificationType: input.notificationType,
      channel: input.channel,
      enabled: input.enabled,
      onlyUnread: input.onlyUnread ?? false,
      collected: input.collected ?? false,
    },
    actor,
    db,
  );
  if (created.isSuccess) return { isSuccess: true, data: input };
  if (created.error.code !== VERSION_CONFLICT_CODE) return created;

  // Race-fallback: another request's create already won this deterministic
  // id between our lookup and this create. Re-lookup and converge onto its
  // row — no-op if it already set the target `enabled`, since relooking the
  // same version and updating would version_conflict all but one loser.
  const afterRace = await lookup(
    db,
    input.tenantId,
    input.userId,
    input.notificationType,
    input.channel,
  );
  if (!afterRace) return created;
  if (isUnchanged(afterRace, input)) return { isSuccess: true, data: input };
  const result = await executor.update(
    {
      id: afterRace.id,
      version: afterRace.version,
      changes: changesOf(input),
    },
    actor,
    db,
  );
  if (!result.isSuccess) return result;
  return { isSuccess: true, data: input };
}

/** Takes a person's own choice back, so the team default and the catalog decide again. */
export async function clearPreference(
  db: TenantDb,
  actor: SessionUser,
  key: PreferenceKey,
): Promise<WriteResult<PreferenceKey>> {
  const existing = await lookup(db, key.tenantId, key.userId, key.notificationType, key.channel);
  if (!existing || existing.followsDefault) return { isSuccess: true, data: key };
  const result = await executor.update(
    { id: existing.id, version: existing.version, changes: { followsDefault: true } },
    actor,
    db,
  );
  if (!result.isSuccess) return result;
  return { isSuccess: true, data: key };
}
