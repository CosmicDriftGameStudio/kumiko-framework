import type { TenantDb } from "@cosmicdrift/kumiko-framework/db";
import {
  createSystemUser,
  SYSTEM_TENANT_ID,
  type UserDataDeleteHook,
  type UserDataExportHook,
} from "@cosmicdrift/kumiko-framework/engine";
import { InternalError } from "@cosmicdrift/kumiko-framework/errors";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import type { AccountClaimCleanup } from "../auth-foundation/index.ts";
import { collectErasureFailure, decryptStoredPii, throwIfErasureFailed } from "../shared/index.ts";
import { queueAppleRevocations } from "./apple-revocation.ts";
import { externalIdentityExecutor, lockIdentitiesOfUser } from "./identities.ts";
import { externalIdentityTable } from "./schema/external-identity.ts";

type StoredIdentity = {
  readonly id: string;
  readonly appleRefreshToken: string | null;
  readonly appleClientId: string | null;
};

export const externalIdentityExportHook: UserDataExportHook = async (ctx) => {
  const rows = await ctx.db
    .global(externalIdentityTable)
    .selectMany<{ provider: string; subject: string; insertedAt: unknown }>({ userId: ctx.userId });
  if (rows.length === 0) return null;
  return {
    entity: "external-identity",
    rows: await Promise.all(
      rows.map(async (row) => ({
        provider: row.provider,
        subject: await decryptStoredPii(row.subject, "subject", "external-identity:export"),
        linkedAt: String(row.insertedAt ?? ""),
      })),
    ),
  };
};

export async function forgetIdentitiesOfUser(db: TenantDb, userId: string): Promise<number> {
  await lockIdentitiesOfUser(db, userId);
  const rows = await db.global(externalIdentityTable).selectMany<StoredIdentity>({ userId });
  await queueAppleRevocations(db, rows);
  const failures: string[] = [];
  for (const row of rows) {
    collectErasureFailure(
      await externalIdentityExecutor.forget({ id: row.id }, createSystemUser(SYSTEM_TENANT_ID), db),
      "external-identity",
      row.id,
      failures,
    );
  }
  throwIfErasureFailed(failures);
  return rows.length;
}

export const externalIdentityDeleteHook: UserDataDeleteHook = async (ctx) => {
  await forgetIdentitiesOfUser(ctx.db, ctx.userId);
};

async function removeIdentitiesOfUser(db: TenantDb, userId: string): Promise<number> {
  await lockIdentitiesOfUser(db, userId);
  const rows = await db.global(externalIdentityTable).selectMany<StoredIdentity>({ userId });
  await queueAppleRevocations(db, rows);
  for (const row of rows) {
    const result = await externalIdentityExecutor.delete(
      { id: row.id },
      createSystemUser(SYSTEM_TENANT_ID),
      db,
    );
    if (!result.isSuccess) {
      throw new InternalError({
        message: `[auth-external-identity] could not remove identity ${row.id} on e-mail ownership claim: ${result.error.code}`,
      });
    }
  }
  return rows.length;
}

// A code login that claims an unconfirmed account drops what the previous holder attached to it.
export const externalIdentityAccountClaimCleanup: AccountClaimCleanup = {
  removeFactorsOfUser: (runner, userId) =>
    removeIdentitiesOfUser(
      createTenantDb({
        db: runner,
        tenantId: SYSTEM_TENANT_ID,
        mode: "system",
        reason: "an e-mail ownership claim removes the user's global external identity rows",
      }),
      userId,
    ),
};
