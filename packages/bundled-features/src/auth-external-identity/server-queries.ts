import type { HandlerContext, TenantId, WriteResult } from "@cosmicdrift/kumiko-framework/engine";
import { NotFoundError, writeFailure } from "@cosmicdrift/kumiko-framework/errors";
import { decryptStoredPii } from "../shared/index.ts";
import { tenantMembershipsTable } from "../tenant/index.ts";
import type { ExternalIdentityProvider } from "./constants.ts";
import { identityDb, lockIdentitiesOfUser } from "./identities.ts";
import { externalIdentityTable } from "./schema/external-identity.ts";
import { forgetIdentitiesOfUser } from "./user-data.ts";

// Identity rows are global. These server helpers answer only for members of the given tenant
// (pass the calling handler's `event.user.tenantId`); none of them is a route. The reads work from
// any handler: no `systemScope` and no identity switch.
// A systemScope handler has no ctx.db, any other one has no ctx.systemDb.
const readDb = (ctx: HandlerContext) => (ctx.systemDb ? identityDb(ctx) : ctx.db);

async function isMember(ctx: HandlerContext, userId: string, tenantId: TenantId): Promise<boolean> {
  const memberships = await readDb(ctx).selectMany<{ tenantId: string }>(tenantMembershipsTable, {
    userId,
    tenantId,
  });
  // A tenant-scoped db answers a foreign tenantId with its own rows.
  return memberships.some((membership) => membership.tenantId === tenantId);
}

export type ExternalIdentityRecord = {
  readonly userId: string;
  readonly provider: string;
  readonly subject: string;
  readonly linkedAt: string;
};

export async function identitiesOfUsers(
  ctx: HandlerContext,
  input: { readonly tenantId: TenantId; readonly userIds: readonly string[] },
): Promise<readonly ExternalIdentityRecord[]> {
  const memberships = await readDb(ctx).selectMany<{ userId: string; tenantId: string }>(
    tenantMembershipsTable,
    { userId: [...new Set(input.userIds)], tenantId: input.tenantId },
  );
  // A tenant-scoped db answers a foreign tenantId with its own rows.
  const members = memberships
    .filter((membership) => membership.tenantId === input.tenantId)
    .map((membership) => membership.userId);
  if (members.length === 0) return [];
  const rows = await readDb(ctx)
    .global(externalIdentityTable)
    .selectMany<{ userId: string; provider: string; subject: string; insertedAt: unknown }>({
      userId: members,
    });
  return Promise.all(
    rows.map(async (row) => ({
      userId: row.userId,
      provider: row.provider,
      subject: await decryptStoredPii(row.subject, "subject", "external-identity:server-query"),
      linkedAt: String(row.insertedAt ?? ""),
    })),
  );
}

/**
 * The member of `tenantId` who signs in with this provider account. Pass a subject your server has
 * verified (`verifyProviderCredential`), and never answer a client with the result alone.
 */
export async function userOfIdentity(
  ctx: HandlerContext,
  input: {
    readonly tenantId: TenantId;
    readonly provider: ExternalIdentityProvider;
    readonly subject: string;
  },
): Promise<string | undefined> {
  const row = await readDb(ctx)
    .global(externalIdentityTable)
    .fetchOne<{ userId: string }>({ provider: input.provider, subject: input.subject });
  if (!row || !(await isMember(ctx, row.userId, input.tenantId))) return undefined;
  return row.userId;
}

export async function isIdentityOfUser(
  ctx: HandlerContext,
  input: {
    readonly tenantId: TenantId;
    readonly userId: string;
    readonly provider: ExternalIdentityProvider;
    readonly subject: string;
  },
): Promise<boolean> {
  return (await userOfIdentity(ctx, input)) === input.userId;
}

/** Call before the user's membership is removed. A non-member fails instead of deleting nothing. */
export async function deleteIdentitiesOfUser(
  ctx: HandlerContext,
  input: { readonly tenantId: TenantId; readonly userId: string },
): Promise<WriteResult<{ readonly deleted: number }>> {
  if (!(await isMember(ctx, input.userId, input.tenantId))) {
    return writeFailure(new NotFoundError("user", input.userId));
  }
  const db = identityDb(ctx);
  await lockIdentitiesOfUser(db, input.userId);
  return {
    isSuccess: true,
    data: { deleted: await forgetIdentitiesOfUser(db, input.userId) },
  };
}
