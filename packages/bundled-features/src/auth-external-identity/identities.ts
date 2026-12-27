import {
  createEventStoreExecutor,
  requireSystemDb,
  type TenantDb,
} from "@cosmicdrift/kumiko-framework/db";
import {
  createSystemUser,
  type HandlerContext,
  SYSTEM_TENANT_ID,
} from "@cosmicdrift/kumiko-framework/engine";
import { InternalError } from "@cosmicdrift/kumiko-framework/errors";
import type { AppleGrant } from "./apple-client.ts";
import {
  EXTERNAL_IDENTITY_GLOBAL_ROWS_REASON,
  type ExternalIdentityProvider,
} from "./constants.ts";
import { externalIdentityEntity, externalIdentityTable } from "./schema/external-identity.ts";

export const externalIdentityExecutor = createEventStoreExecutor(
  externalIdentityTable,
  externalIdentityEntity,
  { entityName: "external-identity" },
);

const IDENTITY_LOCK_NAMESPACE = 0x65786964;

// The calling handler must be `systemScope: true`: identities are global rows.
export function identityDb(ctx: HandlerContext): TenantDb {
  return requireSystemDb(ctx, "auth-external-identity").acknowledgeCrossTenant(
    EXTERNAL_IDENTITY_GLOBAL_ROWS_REASON,
  );
}

// Held until the handler's transaction ends, so parallel calls for one key run one after another.
export function lockIdentityKey(db: TenantDb, key: string): Promise<void> {
  return db.advisoryXactLockByKey(IDENTITY_LOCK_NAMESPACE, key);
}

// Unlink holds this while it removes a row, so a sign-in re-reads under it.
export function lockIdentitiesOfUser(db: TenantDb, userId: string): Promise<void> {
  return lockIdentityKey(db, `user:${userId}`);
}

export async function lockAndFindIdentity(
  db: TenantDb,
  provider: ExternalIdentityProvider,
  subject: string,
): Promise<{ readonly id: string; readonly userId: string } | undefined> {
  await lockIdentityKey(db, `${provider}:${subject}`);
  return db
    .global(externalIdentityTable)
    .fetchOne<{ id: string; userId: string }>({ provider, subject });
}

export function createIdentity(
  db: TenantDb,
  row: {
    readonly userId: string;
    readonly provider: ExternalIdentityProvider;
    readonly subject: string;
    readonly linkedWithoutFreshSignIn?: boolean;
  },
  appleGrant?: AppleGrant,
) {
  return externalIdentityExecutor.create(
    { ...row, ...appleColumns(appleGrant) },
    createSystemUser(SYSTEM_TENANT_ID),
    db,
  );
}

const appleColumns = (grant: AppleGrant | undefined) =>
  grant && { appleRefreshToken: grant.refreshToken, appleClientId: grant.clientId };

/** Replaces the stored token with the one of the latest sign-in. */
export async function keepAppleGrant(
  db: TenantDb,
  id: string,
  grant: AppleGrant | undefined,
): Promise<void> {
  if (!grant) return;
  const row = await db.global(externalIdentityTable).fetchOne<{ version: number }>({ id });
  if (!row) return;
  const result = await externalIdentityExecutor.update(
    { id, version: row.version, changes: appleColumns(grant) ?? {} },
    createSystemUser(SYSTEM_TENANT_ID),
    db,
  );
  if (!result.isSuccess) {
    throw new InternalError({
      message: `[auth-external-identity] could not keep the Apple token: ${result.error.code}`,
    });
  }
}
